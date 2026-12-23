// The tender pane tells the cashier of a reopened sale that another order already finished, without a press.
// O is the refused order, the copy is O reopened in this till's cart, S is the order that finished O on another till.
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  couponPricingBasis, createOrderBuilder, createPaymentDriverRegistry, createSimulatedDriver, createTaxContext, finalizeOrder, orderDraftSchema, posOrderCollection,
  reopenRefusedOrder, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER,
  SIMULATED_PROVIDER, TaxProvider, taxProviderProps, useSale, uuidv7, type PaymentDriver, type PosOrder,
} from '@tallyui/pos';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';

// As tender-pane-terminal.test.tsx: react-native-web hashes className, so it is copied to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const View = React.forwardRef((props: { className?: string; dataSet?: Record<string, string | number> }, ref) =>
    <rn.View ref={ref as never} {...props} dataSet={{ ...props.dataSet, class: props.className ?? '' }} />);
  return { ...rn, View };
});

const OPEN = 'This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it.';
const CANCEL_IT = 'This sale was already finished as another order, so the customer would pay twice. Cancel this payment, then park this sale and resume it to clear it.';
const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const capabilities = { orderCreate: 12, cashRounding: true };
const taxContext = createTaxContext(taxProviderProps(pricing));
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const methods = [...defaultPaymentMethods(), reader];
const timing = { timeout: 20_000 };
type Sale = ReturnType<typeof useSale>;
type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection }>;
let sale: Sale;
/** Replaces fields of the sale the pane is given; reset after each test. */
let saleWith: Partial<Sale> = {};
let redraw: () => void;

beforeEach(async () => {
  db = await createRxDatabase({ name: `finishedpane${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { cleanup(); saleWith = {}; await db.remove(); });

function Till(props: Props) {
  sale = useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier', capabilities, drafts: db.order_drafts, orders: db.pos_orders, paymentMethods: methods });
  const { state, dispatch } = useTender(sale, methods);
  const [, setDrawn] = React.useState(0);
  redraw = () => setDrawn((count) => count + 1);
  return sale.stage.kind === 'tender' ? <TenderPane sale={{ ...sale, ...saleWith }} state={state} dispatch={dispatch} methods={methods} {...props} /> : null;
}
const press = (id: string) => act(async () => { fireEvent.click(screen.getByTestId(id)); });
const alerts = () => screen.queryAllByTestId('tender-finished-elsewhere').map((alert) => alert.textContent);
const pane = () => screen.getByTestId('tender-pane');
const replace = (fields: Partial<Sale>) => act(() => { saleWith = fields; redraw(); });

/** A coupon sale of 10.00, paid 9.00 in cash: O when it is refused, S when it is stored with O's id as `saleId`. */
function paidOrder() {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const lineId = builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'save', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  return finalizeOrder(builder.getSnapshot(), { capabilities });
}
const finishElsewhere = (saleId: string) => act(async () => { await db.pos_orders.insert({ ...paidOrder(), saleId }); await new Promise((resolve) => setTimeout(resolve, 20)); });

/** The copy in the tender stage with 1.00 to pay, the reader connected to `readerId`. */
async function start({ readerId = 'sim-cancel', cancel = 'app', ...props }: Props & { readerId?: string; cancel?: PaymentDriver['capabilities']['cancel'] } = {}) {
  const order = paidOrder();
  await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
  await reopenRefusedOrder(order.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: undefined as never, taxContext, capabilities, variantGone: () => false }, { withoutCoupons: true });
  const simulated = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const driver: PaymentDriver = { ...simulated, capabilities: { ...simulated.capabilities, cancel } };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  render(<TaxProvider {...taxProviderProps(pricing)}><Till drivers={drivers} {...props} /></TaxProvider>);
  await act(async () => { expect(await sale.resume(order.id)).toBeNull(); });
  await act(async () => { await sale.startTender('cash'); });
  expect(sale.order).toMatchObject({ id: order.id, balanceDueMinor: 100, payments: [{ reopened: true }] });
  await act(async () => { await driver.connect!((await driver.discoverReaders!('bluetooth')).find((found) => found.id === readerId)!, null); });
  return { order, driver };
}
async function collect() {
  await press('tender-method-reader');
  await press('tender-take');
}

describe('with a real sale and real stored orders', () => {
  it('S arrives while the reader collects: cancel it, then take nothing, and park and resume clear the copy', timing, async () => {
    const { order } = await start();
    await collect();
    expect(sale.order.payments[1]).toMatchObject({ status: 'pending', amountMinor: 100 });
    expect(alerts()).toEqual([]);
    await finishElsewhere(order.id);
    expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Present card on the reader');
    expect(alerts()).toEqual([CANCEL_IT]);
    await press('terminal-leg-cancel');
    await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toContain('Payment cancelled'));
    expect(sale.order.payments[1].status).toBe('voided');
    expect(alerts()).toEqual([OPEN]);
    await press('terminal-leg-another');
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(alerts()).toEqual([OPEN]);
    act(() => sale.cancelTender());
    await act(async () => { expect(await sale.park()).toBeNull(); });
    await act(async () => { expect(await sale.resume(order.id)).toBe(SALE_FINISHED_ELSEWHERE); });
    expect(await db.order_drafts.find().exec()).toEqual([]);
    expect(sale.order).toMatchObject({ lineItems: [], payments: [] });
    expect(sale.order.id).not.toBe(order.id);
  });

  it('the reader takes the money all the same: the pane says to ask a manager', timing, async () => {
    const { order } = await start({ readerId: 'sim-approve' });
    await finishElsewhere(order.id);
    expect(alerts()).toEqual([OPEN]);
    await collect();
    await waitFor(() => expect(sale.order.payments[1]).toMatchObject({ status: 'captured' }));
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_READER]);
  });

  it('the pane tells, and still takes a payment', timing, async () => {
    const { order } = await start();
    await finishElsewhere(order.id);
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
    await press('tender-take');
    expect(sale.order.payments[1]).toMatchObject({ method: 'cash', amountMinor: 100 });
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
  });

  it('Complete answers with the same sentence: one alert, not two; any other error stays beside it', timing, async () => {
    const { order } = await start();
    await press('tender-take');
    await finishElsewhere(order.id);
    await press('tender-complete');
    expect(sale.error).toBe(SALE_FINISHED_ELSEWHERE_PAID);
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
    replace({ error: 'The printer is gone' });
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([SALE_FINISHED_ELSEWHERE_PAID, 'The printer is gone']);
  });
});

describe('the text in each view', () => {
  it('the tender view: the sale sentence, also for a payment in progress', timing, async () => {
    await start();
    for (const sentence of [SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER, SALE_FINISHED_ELSEWHERE_IN_MOTION]) {
      replace({ finishedElsewhere: sentence });
      expect(alerts()).toEqual([sentence]);
    }
    expect(screen.getByTestId('tender-finished-elsewhere').getAttribute('role')).toBe('alert');
  });

  it('the reader view: "Cancel this payment" while it collects and cancels, the sale sentence once it is final', timing, async () => {
    const { order, driver } = await start();
    await finishElsewhere(order.id);
    // The reader answers the cancel later, so the view stays on "cancelling".
    const cancel = driver.cancel!.bind(driver);
    driver.cancel = async () => {};
    await collect();
    expect(alerts()).toEqual([CANCEL_IT]);
    await press('terminal-leg-cancel');
    expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Cancelling…');
    expect(alerts()).toEqual([CANCEL_IT]);
    await act(async () => { await cancel(); });
    await waitFor(() => expect(screen.getByTestId('terminal-leg-retry')).toBeTruthy());
    expect(alerts()).toEqual([OPEN]);
    // Any other sentence is the sale's own in the reader view.
    replace({ finishedElsewhere: SALE_FINISHED_ELSEWHERE_READER });
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_READER]);
  });

  it('a driver whose payment is cancelled on the reader: the same text, with the hint', timing, async () => {
    const { order } = await start({ cancel: 'on_device' });
    await finishElsewhere(order.id);
    await collect();
    expect(alerts()).toEqual([CANCEL_IT]);
    expect(screen.queryByTestId('terminal-leg-cancel')).toBeNull();
    expect(screen.getByTestId('terminal-leg-cancel-hint').textContent).toBe('Cancel on the reader');
  });

  it('the cancel-payment view: the sale sentence, never the reader one', timing, async () => {
    // Offline, Back on a paid sale opens the view instead of completing.
    const { order } = await start({ offline: true });
    await press('tender-take');
    await finishElsewhere(order.id);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
    expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
    replace({ finishedElsewhere: SALE_FINISHED_ELSEWHERE_IN_MOTION });
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_IN_MOTION]);
  });
});

describe.each([false, true])('the layout, with pinnedAction %s', (pinnedAction) => {
  /** The alert is the first thing in the view, and without it the pane is the same as before. */
  function expectOnlyTheAlertAdded() {
    for (const none of [undefined, null]) {
      replace({ finishedElsewhere: none as null });
      expect(alerts()).toEqual([]);
      const before = pane().outerHTML;
      replace({ finishedElsewhere: SALE_FINISHED_ELSEWHERE_OPEN });
      expect(alerts()).toEqual([OPEN]);
      const alert = screen.getByTestId('tender-finished-elsewhere');
      expect(alert.previousElementSibling).toBeNull();
      expect(pane().outerHTML.replace(alert.outerHTML, '')).toBe(before);
    }
  }
  it('no alert and the same DOM without a sentence, in every view', timing, async () => {
    await start({ pinnedAction, offline: true });
    expectOnlyTheAlertAdded();
    await collect();
    expect(screen.getByTestId('terminal-leg')).toBeTruthy();
    expectOnlyTheAlertAdded();
    await press('terminal-leg-cancel');
    await waitFor(() => expect(screen.getByTestId('terminal-leg-another')).toBeTruthy());
    await press('terminal-leg-another');
    await press('tender-method-cash');
    await press('tender-take');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
    expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
    expectOnlyTheAlertAdded();
  });
});
