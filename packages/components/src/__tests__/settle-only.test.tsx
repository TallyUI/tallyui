import type { ComponentProps, ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor, type ServerCapabilities, type StoreSettings } from '@tallyui/core';
import {
  createOrderBuilder, createPaymentDriverRegistry, createTaxContext, finalizeOrder, orderDraftSchema, posOrderCollection, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK,
  TaxProvider, taxProviderProps, useSale, uuidv7, writeOrderDraft, type Order, type OrderBuilder, type Payment, type PaymentDriver,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { setCompleteArm } from '../sale/complete-arm';
import { Tender } from '../sale/tender';

vi.mock('react-native', async (importOriginal) => ({ ...(await importOriginal<object>()), useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }) }));

const settings = (pricesIncludeTax: boolean): StoreSettings => ({ currency: 'EUR', pricesIncludeTax, taxRatesPpm: { default: 190_000 } });
const THEN = settings(false), TODAY = settings(true), at = '2026-12-23T10:00:00.000Z', timing = { timeout: 20_000 };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const cash = { method: 'cash', status: 'captured', amountMinor: 500, takenAt: at } as const;
const pending = { method: 'external', status: 'pending', amountMinor: 1500, takenAt: at } as const;
const reader = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1', amountMinor: 3570 } as const;
const card: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'card', title: 'Card reader', capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const methods = [paymentMethodOf('cash'), paymentMethodOf('external'), card];
const settle = vi.fn<NonNullable<PaymentDriver['settle']>>(), complete = vi.fn(async () => {});
const drivers = createPaymentDriverRegistry();
drivers.register({ provider: 'stripe_terminal', captureModes: ['server'], capabilities: { discovery: 'harness', cancel: 'app', refund: false },
  availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} }, collect: vi.fn(), settle });

let db: RxDatabase;
let sale: ReturnType<typeof useSale>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `settle${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  settle.mockReset(); complete.mockClear();
});
afterEach(async () => { cleanup(); await db.remove(); });

type Pane = Omit<ComponentProps<typeof Tender>, 'sale'>;
type Setup = { store?: StoreSettings; capabilities?: ServerCapabilities; change?: (builder: OrderBuilder) => void; pane?: Pane; cart?: Omit<ComponentProps<typeof Cart>, 'sale'>; spied?: boolean; earlier?: { error: string | null } };
function build(legs: readonly Omit<Payment, 'id'>[], change?: Setup['change']): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(THEN)) });
  builder.addLine({ productId: 'shirt', name: 'Shirt', quantity: 2, unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  change?.(builder);
  for (const leg of legs) builder.addPayment({ id: uuidv7(), ...leg });
  return builder.getSnapshot();
}
/** The cart, and the payment screen while it is open, of a sale parked with `legs` before the store's prices came with tax. */
async function open(legs: readonly Omit<Payment, 'id'>[], { store = TODAY, capabilities = { orderCreate: 12 }, change, pane, cart, spied, earlier }: Setup = {}, before?: (order: Order) => Promise<unknown>) {
  const order = build(legs, change);
  await writeOrderDraft(db.pos_drafts, order);
  await before?.(order);
  function Screen(): ReactNode {
    sale = useSale(store, { registerId: 'register-1', cashierRef: 'cashier', capabilities, drafts: db.pos_drafts, orders: db.pos_orders, autosave: false, paymentMethods: methods });
    const shown = earlier?.error && !sale.error ? { ...sale, error: earlier.error } : sale;
    return <><Cart sale={shown} {...cart} /><Tender sale={spied ? { ...shown, complete } : shown} methods={methods} drivers={drivers} physicalKeys {...pane} /></>;
  }
  render(<><TaxProvider {...taxProviderProps(store)}><Screen /></TaxProvider><PortalHost /></>);
  await act(async () => { expect(await sale.resume(order.id)).toBeNull(); });
  expect(sale.settleOnly).toBe(store === TODAY);
  return order;
}
const pay = () => act(() => sale.startTender('external'));
const alerts = (text: string) => screen.queryAllByRole('alert').filter((alert) => alert.textContent === text);
const pane = () => screen.getByTestId('tender-pane');
const back = () => fireEvent.click(within(pane()).getByRole('button', { name: 'Back' }));
const press = (testId: string) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });
/** What enters or completes a payment. The tiles and the percent chips are matched by their prefix. */
const ENTERING = ['tender-methods', 'tender-unavailable-toggle', 'tender-quick', 'tender-percent-chips', 'tender-split-chip', 'tender-figure', 'tender-entry', 'tender-keypad', 'tender-take', 'tender-complete', 'tender-pinned'];
const drawn = () => ENTERING.filter((id) => screen.queryByTestId(id)).concat(Array.from(document.querySelectorAll('[data-testid^="tender-method-"],[data-testid^="tender-unavailable-"]'), (node) => node.getAttribute('data-testid')!));

it.each([['SW9', 'cart'], ['SW10', 'tender']] as const)('%s: the %s shows one current alert after cancellation', timing, async (_row, view) => {
  const earlier: { error: string | null } = { error: null };
  const order = await open([pending], { earlier });
  if (view === 'tender') pay();
  act(() => sale.setNote('n'));
  earlier.error = sale.error; // Keep the earlier refusal on screen even when voidTender clears the hook's error.
  expect(earlier.error).toBe(SALE_SETTLE_ONLY);
  const id = `${view}-settle-only`;
  expect(screen.getByTestId(id).textContent).toBe(SALE_SETTLE_ONLY);
  expect(screen.getAllByRole('alert')).toEqual([screen.getByTestId(id)]);
  act(() => { expect(sale.voidTender(order.payments[0].id)).toBe(true); });
  expect(screen.getByTestId(id).textContent).toBe(SALE_SETTLE_ONLY_PARK);
  expect(screen.getAllByRole('alert')).toEqual([screen.getByTestId(id)]);
  act(() => sale.setNote('again'));
  expect(sale.error).toBe(SALE_SETTLE_ONLY_PARK);
  expect(screen.getAllByRole('alert')).toEqual([screen.getByTestId(id)]);
});

it('STL cart: one alert says it, once, and it stays when the error is cleared', timing, async () => {
  await open([pending]);
  expect(sale.error).toBe(SALE_SETTLE_ONLY);
  expect(screen.getByTestId('cart-settle-only').getAttribute('role')).toBe('alert');
  expect(alerts(SALE_SETTLE_ONLY)).toHaveLength(1);
  act(() => sale.setTender(null));
  expect(sale.error).toBeNull();
  expect(alerts(SALE_SETTLE_ONLY)).toHaveLength(1);
  act(() => sale.setNote('n'));
  expect(alerts(SALE_SETTLE_ONLY)).toHaveLength(1);
  pay();
  expect(screen.queryByTestId('cart-settle-only')).toBeNull();
});

it('STL cart: an exempt sale without the reason the store wants opens the payment screen, no question asked', timing, async () => {
  await open([pending], { capabilities: { orderCreate: 12, taxExempt: true, taxExemptReason: 'required' }, change: (builder) => builder.setTaxExempt(true), cart: { checkout: { onCheckout: () => sale.startTender('external') } } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Checkout/ })); });
  expect(screen.queryByTestId('cart-tax-exempt-reason-alert')).toBeNull();
  expect(sale.stage.kind).toBe('tender');
  expect(screen.getByTestId('tender-balance').textContent).toBe(money(3000));
});

it('STL cart: the total is the parked one and the custom fields are read-only, also once the payment is cancelled', timing, async () => {
  const order = await open([pending], { change: (builder) => builder.setMeta([{ key: 'Gift', value: 'Yes' }]), cart: { checkout: { onCheckout: vi.fn() }, noteSheet: { customFields: true } } });
  act(() => { expect(sale.voidTender(order.payments[0].id)).toBe(true); });
  expect(screen.getAllByText(money(3570), { exact: false }).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(within(screen.getByTestId('order-note-sheet')).getByText("Custom fields can't change once payment has started.")).toBeTruthy();
});

it.each([[false], [true]])('STL pane: the figures, the payments and Back, and nothing that enters or completes a payment (pinned %s)', timing, async (pinnedAction) => {
  const order = await open([pending], { pane: { pinnedAction, percentSplit: true } });
  pay();
  expect(screen.getByTestId('tender-settle-only').getAttribute('role')).toBe('alert');
  expect(alerts(SALE_SETTLE_ONLY)).toHaveLength(1);
  expect(screen.getByTestId('tender-balance').textContent).toBe(money(3570));
  expect(screen.getByTestId(`tender-leg-${order.payments[0].id}`)).toBeTruthy();
  expect(within(pane()).getByRole('button', { name: 'Back' })).toBeTruthy();
  expect(within(pane()).queryAllByRole('textbox')).toEqual([]);
  expect(drawn()).toEqual([]);
  act(() => sale.setNote('n')); // the same sentence as an error is not drawn twice
  expect(sale.error).toBe(SALE_SETTLE_ONLY);
  expect(within(pane()).getAllByRole('alert')).toHaveLength(1);
  await press(`tender-leg-${order.payments[0].id}-void`);
  expect(sale.order.payments[0].status).toBe('voided');
  expect(screen.getByTestId('tender-balance').textContent).toBe(money(3570));
  expect(drawn()).toEqual([]);
});

it('STL pane: the same sale under its own settings has them all, so the list above can fail', timing, async () => {
  await open([pending], { store: THEN });
  pay();
  expect(screen.queryByTestId('tender-settle-only')).toBeNull();
  expect(screen.queryByTestId('cart-settle-only')).toBeNull();
  expect(drawn()).toEqual(expect.arrayContaining(['tender-methods', 'tender-split-chip', 'tender-figure', 'tender-entry', 'tender-keypad', 'tender-take', 'tender-complete', 'tender-method-cash']));
  expect(fireEvent.keyDown(pane(), { key: '5' })).toBe(false);
});

it('STL pane: physical keys do nothing', timing, async () => {
  await open([pending]);
  pay();
  const before = JSON.stringify(sale.order);
  for (const key of ['5', 'Backspace', 'Escape', 'Enter']) expect(fireEvent.keyDown(pane(), { key }), key).toBe(true); // true: nobody took the key
  expect(JSON.stringify(sale.order)).toBe(before);
  expect(sale.stage.kind).toBe('tender');
});

it.each([['a payment in progress', [pending]], ['cash taken beside it', [cash, pending]]] as const)('STL pane: Back returns to the cart with %s kept', timing, async (_name, legs) => {
  const order = await open(legs);
  pay();
  back();
  expect(sale.stage.kind).toBe('cart');
  expect(screen.queryByTestId('tender-pane')).toBeNull();
  expect(sale.order.payments).toEqual(order.payments);
  expect(screen.getByTestId('cart-settle-only')).toBeTruthy();
});

it('STL pane: a host that left the list out still gets it, and can check and cancel from it', timing, async () => {
  const order = await open([{ ...reader, amountMinor: 1500 }, pending], { pane: { ledger: false } }), [checked, cancelled] = order.payments;
  pay();
  expect(screen.getAllByTestId('tender-ledger')).toHaveLength(1);
  settle.mockResolvedValue({ outcome: 'declined', amountMinor: null, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
  await press(`tender-leg-${checked.id}-check`);
  await press(`tender-leg-${cancelled.id}-void`);
  expect(sale.order.payments.map(({ status }) => status)).toEqual(['failed', 'voided']);
  expect(screen.getByTestId('tender-balance').textContent).toBe(money(3570));
});

it.each([[false], [true]])('STL pane: a payment found taken in full completes nothing, Back included (pinned %s)', timing, async (pinnedAction) => {
  const order = await open([reader], { spied: true, pane: { completeOnPaid: true, pinnedAction } });
  pay();
  act(() => setCompleteArm(sale.stage, order.id, order.payments[0].id));
  settle.mockResolvedValue({ outcome: 'captured', amountMinor: null, providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, transport: 'network' });
  await press(`tender-leg-${order.payments[0].id}-check`);
  expect(sale.order).toMatchObject({ balanceDueMinor: 0, paidMinor: 3570, totalMinor: 3570 });
  act(() => setCompleteArm(sale.stage, order.id, order.payments[0].id));
  expect(drawn()).toEqual([]);
  back();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('cart');
});

it('STL finished elsewhere: only its own alert, on the cart and on the payment screen', timing, async () => {
  await open([{ ...cash, reopened: true }, pending], {}, async (order) => {
    const paid = finalizeOrder(build([{ ...cash, amountMinor: 3570 }]), { capabilities: { orderCreate: 12 }, registerId: 'register-1' });
    await db.pos_orders.insert({ ...paid, id: uuidv7(), saleId: order.id, commandId: uuidv7(), payments: [order.payments[0]] });
  });
  expect(sale.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_IN_MOTION);
  expect(screen.queryAllByRole('alert').map((alert) => alert.getAttribute('data-testid'))).toEqual(['cart-finished-elsewhere']);
  pay();
  expect(within(pane()).queryAllByRole('alert').map((alert) => alert.getAttribute('data-testid'))).toEqual(['tender-finished-elsewhere']);
  expect(drawn()).toEqual([]);
});
