import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import {
  addRegisterSessionCollection, couponPricingBasis, createOrderBuilder, createTaxContext, enteredMoreThanDue, enteredNotCompleted,
  finalizeOrder, orderDraftSchema, posOrderCollection, SALE_FINISHED_ELSEWHERE_OPEN, SALE_SAVING,
  TaxProvider, taxProviderProps, useSale, uuidv7, writeOrderDraft, type EnteredPayment,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const registerId = 'register-1', sessionId = 'session-1', at = '2026-12-23T10:00:00.000Z';
const capabilities = { orderCreate: 12 }, timing = { timeout: 20_000 };
const note: EnteredPayment = { paymentId: 'entry', method: 'external', amountMinor: 1000, at };
const sentence = enteredNotCompleted('€10.00');
const alertId = 'cart-entered-payment', taken = 'cart-entered-payment-taken', notTaken = 'cart-entered-payment-not-taken';
const checkout = { onCheckout: vi.fn() };
const picker = { picked: {}, paid: {}, unitMinor: (_id: string, units: number) => units * 1000, onPick: vi.fn() };
type Sale = ReturnType<typeof useSale>;
type Props = Omit<ComponentProps<typeof Cart>, 'sale'>;
let db: RxDatabase, sale: Sale;

beforeEach(async () => {
  db = await createRxDatabase({ name: `entered${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
});
afterEach(async () => { cleanup(); await db.remove(); });

function shirt(amount = 1000, store = pricing) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(store)) });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount, currency: 'EUR' } });
  return builder;
}

async function open({ order = shirt().getSnapshot(), store = pricing, cart, restart = false, withNote = true }: {
  order?: Sale['order']; store?: typeof pricing; cart?: Props; restart?: boolean; withNote?: boolean;
} = {}) {
  if (restart) {
    await addRegisterSessionCollection(db);
    await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
  }
  await writeOrderDraft(db.pos_drafts, order, undefined, { enteredPayment: withNote ? note : undefined,
    live: restart ? { registerId, sessionId, at } : undefined });
  function Screen({ change }: { change?: (current: Sale) => Sale }) {
    sale = useSale(store, { registerId, cashierRef: 'cashier', capabilities, drafts: db.pos_drafts, orders: db.pos_orders,
      autosave: restart, session: restart ? { id: sessionId, sessions: db.register_sessions } : undefined,
      onSaleCompleted: async sold => { await db.pos_orders.insert(sold); } });
    return <Cart sale={change ? change(sale) : sale} {...cart} />;
  }
  const draw = (change?: (current: Sale) => Sale) => <><TaxProvider {...taxProviderProps(store)}><Screen change={change} /></TaxProvider><PortalHost /></>;
  const view = render(draw());
  if (restart) await waitFor(() => expect(sale.restored).not.toBeNull());
  else await act(async () => { expect(await sale.resume(order.id)).toBeNull(); });
  expect(sale.order.id).toBe(order.id);
  return (change: (current: Sale) => Sale) => view.rerender(draw(change));
}

const alerts = () => screen.queryAllByRole('alert').map(node => node.textContent);
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
function expectQuestion() {
  const question = within(screen.getByTestId(alertId));
  expect(question.getByRole('alert').textContent).toBe(sentence);
  expect(screen.getAllByText(sentence)).toHaveLength(1);
  expect(question.getByRole('button', { name: 'It was taken' })).toBe(screen.getByTestId(taken));
  expect(question.getByRole('button', { name: 'It was not taken' })).toBe(screen.getByTestId(notTaken));
}

it('A1, A8 shows the sentence once in the footer even when it is also the error', timing, async () => {
  await open();
  expect(sale.stage.kind).toBe('cart');
  expect(sale.error).toBe(sentence);
  expect(within(screen.getByTestId('cart-footer')).getByTestId(alertId)).toBeTruthy();
  expectQuestion();
  expect(alerts()).toEqual([sentence]);
});

it('A2 shows both answers inside the empty state and keeps only the other error', timing, async () => {
  const redraw = await open();
  const order = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)) }).getSnapshot();
  redraw(current => ({ ...current, order, error: `${sentence} ${SALE_SAVING}` }));
  expect(within(screen.getByTestId('cart-empty')).getByTestId(alertId)).toBeTruthy();
  expectQuestion();
  expect(alerts()).toEqual([sentence, SALE_SAVING]);
});

it('A3 shows both answers during tender on a settle-only sale with a pending card', timing, async () => {
  const net = { ...pricing, taxRatesPpm: { default: 190000 } };
  const builder = shirt(1000, net);
  builder.addFee({ name: 'Fee', amountMinor: 1000, taxStatus: 'taxable' });
  builder.addPayment({ method: 'external', status: 'pending', amountMinor: 500, takenAt: at });
  await open({ order: builder.getSnapshot(), store: { ...net, pricesIncludeTax: true } });
  expect(sale.settleOnly).toBe(true);
  act(() => sale.startTender('external'));
  expect(sale.stage.kind).toBe('tender');
  expectQuestion();
});

it('A4 hides the question even if the receipt is passed a note', timing, async () => {
  const redraw = await open();
  const enteredPayment = sale.enteredPayment;
  expect(enteredPayment?.sentence).toBe(sentence);
  click(taken);
  await act(() => sale.complete());
  expect(sale.stage.kind).toBe('receipt');
  redraw(current => ({ ...current, enteredPayment }));
  expect(screen.queryByTestId(alertId)).toBeNull();
  expect(screen.queryByText(sentence)).toBeNull();
});

it('A5 draws the same cart for a null note and a sale without the keys', timing, async () => {
  const redraw = await open({ withNote: false });
  expect(sale.enteredPayment).toBeNull();
  expect(screen.queryByTestId(alertId)).toBeNull();
  const tree = document.body.innerHTML;
  redraw(current => {
    const older = { ...current };
    Reflect.deleteProperty(older, 'enteredPayment');
    Reflect.deleteProperty(older, 'settleEnteredPayment');
    return older;
  });
  expect(document.body.innerHTML).toBe(tree);
});

it('A6 disables both answers while saving', timing, async () => {
  const redraw = await open();
  redraw(current => ({ ...current, saving: true }));
  for (const id of [taken, notTaken]) {
    expect(screen.getByTestId(id).getAttribute('aria-disabled')).toBe('true');
    click(id);
  }
  expectQuestion();
  expect(sale.order.payments).toEqual([]);
});

it('A7 keeps the question through a cleared error and another refusal', timing, async () => {
  const redraw = await open();
  act(() => sale.setTender(null));
  expect(sale.error).toBeNull();
  expectQuestion();
  expect(alerts()).toEqual([sentence]);
  redraw(current => ({ ...current, error: SALE_SAVING }));
  expectQuestion();
  expect(alerts()).toEqual([sentence, SALE_SAVING]);
});

it('A9 separates a removed coupon from the question on resume', timing, async () => {
  const builder = shirt(), lineId = builder.getSnapshot().lineItems[0].id;
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  const redraw = await open({ order: builder.getSnapshot() });
  const removed = "Coupon save was removed: This store's plugin does not support coupons yet.";
  expect(sale.error).toBe(`${removed} ${sentence}`);
  expectQuestion();
  expect(alerts()).toEqual([sentence, removed]);
  redraw(current => ({ ...current, error: `${removed} ${sentence} ${SALE_SAVING}` }));
  expect(alerts()).toEqual([sentence, `${removed} ${SALE_SAVING}`]);
});

it('A10 suppresses the same refusal from DiscardPayBack', timing, async () => {
  const redraw = await open();
  redraw(current => ({ ...current, discardPayBack: () => ({ refusal: sentence }) }));
  expect(screen.queryByTestId('cart-discard-pay-back-refused')).toBeNull();
  expectQuestion();
});

it('A11 shows finished elsewhere first when another copy took a different payment', timing, async () => {
  const builder = shirt(1400);
  builder.addPayment({ id: uuidv7(), method: 'cash', amountMinor: 400, takenAt: at, reopened: true });
  const order = builder.getSnapshot();
  builder.addPayment({ method: 'cash', amountMinor: 1000, takenAt: at });
  await db.pos_orders.insert(finalizeOrder(builder.getSnapshot(), { capabilities, registerId }));
  await open({ order });
  await waitFor(() => expect(sale.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN));
  expectQuestion();
  expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_OPEN, sentence]);
});

it.each([1, 2])('B1, B5 records exactly €10.00 after restart with %i press(es) in one tick', timing, async presses => {
  await open({ restart: true });
  expect(sale.order).toMatchObject({ payments: [], balanceDueMinor: 1000 });
  const button = screen.getByTestId(taken);
  act(() => {
    for (let i = 0; i < presses; i++) fireEvent.click(button);
  });
  expect(sale.order.payments).toMatchObject([{ id: note.paymentId, method: 'external', amountMinor: 1000 }]);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.enteredPayment).toBeNull();
  expect(screen.queryByTestId(alertId)).toBeNull();
  await act(() => sale.complete());
  expect(sale.stage.kind).toBe('receipt');
});

it('B2 denies the entry after restart and the card button starts a new payment', timing, async () => {
  await open({ restart: true });
  click(notTaken);
  expect(sale.order).toMatchObject({ payments: [], balanceDueMinor: 1000 });
  expect(sale.enteredPayment).toBeNull();
  expect(screen.queryByTestId(alertId)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Card terminal' }));
  expect(sale.stage).toEqual({ kind: 'tender', method: 'external' });
  expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
  expect(sale.order.payments[0].id).not.toBe(note.paymentId);
});

it('B3 refuses a payment above the new total until the cashier denies it', timing, async () => {
  await open({ order: shirt(900).getSnapshot() });
  click(taken);
  expectQuestion();
  expect(alerts()).toEqual([sentence, enteredMoreThanDue('€10.00')]);
  expect(sale.order).toMatchObject({ payments: [], balanceDueMinor: 900 });
  click(notTaken);
  expect(sale.enteredPayment).toBeNull();
  expect(sale.error).toBeNull();
  expect(screen.queryByTestId(alertId)).toBeNull();
  expect(alerts()).toEqual([]);
  expect(sale.order).toMatchObject({ payments: [], balanceDueMinor: 900 });
});

it('B4 makes custom fields read only while the answer is outstanding', timing, async () => {
  const builder = shirt();
  builder.setMeta([{ key: 'Gift', value: 'Yes' }]);
  await open({ order: builder.getSnapshot(), cart: { checkout, noteSheet: { customFields: true } } });
  expect(sale.settleOnly).toBe(false);
  click('cart-foot-more');
  const sheet = within(screen.getByTestId('order-note-sheet'));
  const field = sheet.getByRole<HTMLInputElement>('textbox', { name: 'Gift' });
  expect(field.value).toBe('Yes');
  expect(field.readOnly).toBe(true);
  expect(field.disabled).toBe(true);
  expect(sheet.queryByTestId('order-custom-field-remove-0')).toBeNull();
  expect(sheet.queryByTestId('order-custom-field-add')).toBeNull();
});

it.each([
  ['D1', { picker }],
  ['D2', { picker, checkout }],
  ['D3', { picker, tenderLedger: {} }],
] as const)('%s omits the payment buttons and checkout foot while picking during tender', timing, async (row, cart) => {
  await open({ withNote: false, cart });
  act(() => sale.startTender('cash'));
  expect(sale.stage.kind).toBe('tender');
  for (const name of ['Cash', 'Card terminal']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByTestId('cart-checkout')).toBeNull();
  if (row === 'D3') {
    expect(screen.getByTestId('tender-ledger')).toBeTruthy();
    expect(screen.getByTestId('tender-ledger-remaining').textContent).toBe('€10.00');
  }
});

it.each([false, true])('D4 keeps the cart and tender foot without a picker, checkout %s', timing, async withCheckout => {
  await open({ withNote: false, cart: withCheckout ? { checkout } : {} });
  for (const stage of ['cart', 'tender']) {
    if (stage === 'tender') act(() => sale.startTender('cash'));
    expect(sale.stage.kind).toBe(stage);
    for (const name of ['Cash', 'Card terminal']) {
      expect(screen.queryAllByRole('button', { name })).toHaveLength(withCheckout ? 0 : 1);
    }
    expect(screen.queryAllByTestId('cart-checkout').map(node => node.textContent)).toEqual(withCheckout ? ['Checkout €10.00'] : []);
  }
});

it('D5 keeps lines, pick controls, totals and alerts while picking', timing, async () => {
  const redraw = await open({ cart: { picker } });
  redraw(current => ({ ...current, error: SALE_SAVING }));
  const id = sale.order.lineItems[0].id;
  expect(within(screen.getByTestId(`cart-row-${id}`)).getByText('Shirt')).toBeTruthy();
  expect(screen.getByTestId(`cart-line-${id}-pick-units`).textContent).toBe('0 of 1');
  expect(screen.getByTestId(`cart-line-${id}-pick-minus`).getAttribute('aria-disabled')).toBe('true');
  click(`cart-line-${id}-pick-plus`);
  expect(picker.onPick).toHaveBeenCalledWith(id, 1);
  expect(screen.getAllByText('Total').map(node => node.parentElement?.textContent)).toContain('Total€10.00');
  expectQuestion();
  expect(alerts()).toEqual([sentence, SALE_SAVING]);
});
