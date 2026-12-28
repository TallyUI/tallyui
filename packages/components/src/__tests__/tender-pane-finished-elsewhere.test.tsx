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
  reopenRefusedOrder, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER,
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
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** S is stored. `held`: the cash payments of the copy that S holds too, stored as finalize does: a new id, the same time. */
const finishElsewhere = (saleId: string, held: string[] = []) => act(async () => {
  const order = paidOrder(), taken = held.map((id) => sale.order.payments.find((leg) => leg.id === id)!);
  for (const leg of taken) expect(leg.takenAt).toEqual(expect.any(String));
  await db.pos_orders.insert({ ...order, saleId, payments: [...order.payments, ...taken.map(({ amountMinor, takenAt }) => ({ ...order.payments[0], id: uuidv7(), method: 'cash' as const, amountMinor, takenAt }))] });
  await wait(20);
});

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

  const everyAlert = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);
  it('CR row 1 S is there before Send: the reader is not asked, and the sentence is said once', timing, async () => {
    const { order, driver } = await start(), asked = vi.spyOn(driver, 'collect');
    await finishElsewhere(order.id);
    await collect();
    expect(asked).not.toHaveBeenCalled();
    expect(sale.order.payments).toHaveLength(1);
    expect(sale.error).toBe(OPEN);
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(everyAlert()).toEqual([OPEN]);
  });

  it('CR row 2 and row 3 S arrives before the reader is asked: the failed view says why, and Try again closes it', timing, async () => {
    const { order, driver } = await start(), asked = vi.spyOn(driver, 'collect'), storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; });
    vi.spyOn(storage, 'query').mockImplementationOnce(async (prepared) => { await held; return query(prepared); });
    await collect();
    await finishElsewhere(order.id);
    await act(async () => { letIn(); });
    await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Payment failed: This sale was already finished as another order, so the card reader was not asked.'));
    expect(sale.order.payments[1].status).toBe('failed');
    expect(alerts()).toEqual([OPEN]);
    await press('terminal-leg-retry');
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(everyAlert()).toEqual([OPEN]);
    expect(sale.order.payments).toHaveLength(2);
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([['CCL row 3 Cancel while the orders are read', false], ['CCL row 5 Cancel while the orders are read, and S arrives too', true]])('%s: voided, the reader is not asked', timing, async (_name, finishedToo) => {
    const { order, driver } = await start({ readerId: 'sim-approve' }), asked = vi.spyOn(driver, 'collect'), storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => { letIn = resolve; });
    vi.spyOn(storage, 'query').mockImplementationOnce(async (prepared) => { await held; return query(prepared); });
    await collect();
    await press('terminal-leg-cancel');
    if (finishedToo) await finishElsewhere(order.id);
    await act(async () => { letIn(); });
    await waitFor(() => expect(screen.getByTestId('terminal-leg-status').textContent).toBe('Payment cancelled'));
    expect(screen.getByTestId('terminal-leg-retry')).toBeTruthy();
    expect(screen.getByTestId('terminal-leg-another')).toBeTruthy();
    expect(sale.order.payments[1].status).toBe('voided');
    expect(everyAlert()).toEqual(finishedToo ? [OPEN] : []);
    expect(asked).not.toHaveBeenCalled();
  });

  it('CCL row 25 S arrives while beforeTake is open, which then says yes: the reader is not asked, and only the sentence is said', timing, async () => {
    let approve!: (yes: boolean) => void;
    const beforeTake = vi.fn(() => new Promise<boolean>((resolve) => { approve = resolve; }));
    const { order, driver } = await start({ beforeTake }), asked = vi.spyOn(driver, 'collect');
    await collect();
    expect(beforeTake).toHaveBeenCalledTimes(1);
    await finishElsewhere(order.id);
    await act(async () => { approve(true); });
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(everyAlert()).toEqual([OPEN]);
    expect(sale.order.payments).toHaveLength(1);
    expect(asked).not.toHaveBeenCalled();
  });

  it('CR row 4 the reader takes the money while S arrives: the pane says to ask a manager', timing, async () => {
    const { order, driver } = await start({ readerId: 'sim-approve' }), take = driver.collect.bind(driver);
    let present!: () => void;
    const card = new Promise<void>((resolve) => { present = resolve; });
    driver.collect = async (input) => { await card; return take(input); };
    await collect();
    await finishElsewhere(order.id);
    expect(alerts()).toEqual([CANCEL_IT]);
    await act(async () => { present(); });
    await waitFor(() => expect(sale.order.payments[1]).toMatchObject({ status: 'captured' }));
    expect(screen.queryByTestId('terminal-leg')).toBeNull();
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_READER]);
  });

  /** Take was refused: nothing recorded, the live sentence and the new one both shown. */
  function expectNotTaken() {
    expect(sale.order).toMatchObject({ balanceDueMinor: 100, payments: [{ reopened: true }] });
    expect(sale.order.payments).toHaveLength(1);
    expect(alerts()).toEqual([OPEN]);
    expect(everyAlert()).toContain(SALE_FINISHED_ELSEWHERE_NOT_TAKEN);
  }

  it('FER T24 and T27 Take on a finished sale: not recorded, both sentences shown; the cart keeps the live one, and park and resume clear the copy', timing, async () => {
    const onTaken = vi.fn(), { order } = await start({ onTaken });
    await finishElsewhere(order.id);
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
    await press('tender-take');
    expectNotTaken();
    expect(onTaken).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
    expect(sale).toMatchObject({ stage: { kind: 'cart' }, finishedElsewhere: OPEN });
    await act(async () => { expect(await sale.park()).toBeNull(); });
    await act(async () => { expect(await sale.resume(order.id)).toBe(SALE_FINISHED_ELSEWHERE); });
    expect(await db.order_drafts.find().exec()).toEqual([]);
    expect(sale.order).toMatchObject({ lineItems: [], payments: [] });
  });

  it('FER T25 S arrives while beforeTake is open, which then says yes: the cash is not recorded', timing, async () => {
    let approve!: (yes: boolean) => void;
    const beforeTake = vi.fn(() => new Promise<boolean>((resolve) => { approve = resolve; })), onTaken = vi.fn();
    const { order } = await start({ beforeTake, onTaken });
    await press('tender-take');
    expect(beforeTake).toHaveBeenCalledTimes(1);
    await finishElsewhere(order.id);
    await act(async () => { approve(true); });
    expectNotTaken();
    expect(onTaken).not.toHaveBeenCalled();
  });

  it('FER T26 with completeOnPaid: not recorded, and Complete is not called', timing, async () => {
    const { order } = await start({ completeOnPaid: true }), complete = vi.fn(async () => {});
    await finishElsewhere(order.id);
    replace({ complete });
    await press('tender-take');
    await act(async () => { await wait(20); });
    expectNotTaken();
    expect(complete).not.toHaveBeenCalled();
  });

  /** Checkout opened for a card, which fills in the whole amount, with a reference typed; then S arrives. */
  async function cardFilledIn() {
    const { order } = await start(), field = () => screen.queryByRole('textbox', { name: 'Terminal reference' }) as HTMLInputElement | null;
    await act(async () => { await sale.startTender('external'); });
    act(() => { fireEvent.change(field()!, { target: { value: 'A-1' } }); });
    expect(field()!.value).toBe('A-1'); // FER F2: no other order yet
    const [, card] = sale.order.payments;
    expect(card).toMatchObject({ method: 'external', amountMinor: 100, reference: 'A-1' });
    await finishElsewhere(order.id);
    expect(field()).toBeNull();
    expect(sale.order.payments[1]).toEqual(card);
    return { order, field, card };
  }

  it('FER F1 and F2 a card filled in at checkout: its reference can be typed until S arrives, then the field is gone; the card can be voided', timing, async () => {
    const { card } = await cardFilledIn();
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
    expect(everyAlert()).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
    await act(async () => { expect(await sale.voidTender(card.id)).toBe(true); });
    expect(alerts()).toEqual([OPEN]);
    expect(sale.order.payments.filter((leg) => leg.id === card.id && leg.status !== 'voided')).toEqual([]);
  });

  it('FER F3 S is removed again: the field is back, with the reference typed before', timing, async () => {
    const { order, field } = await cardFilledIn();
    await act(async () => { await (await db.pos_orders.find().exec()).find((row) => row.saleId === order.id && row.id !== order.id)!.remove(); await wait(20); });
    expect(alerts()).toEqual([]);
    expect(field()!.value).toBe('A-1');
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

describe('payments the finished order holds too', () => {
  const hooks = () => ({ beforeVoid: vi.fn(async () => true), afterVoid: vi.fn() });
  /** Takes this much cash; the next payment gets a later time. */
  async function takeCash(amountMinor: number) {
    let id!: string;
    act(() => { id = sale.addTender({ method: 'cash', amountMinor })!; });
    await act(async () => { await wait(5); });
    expect(sale.order.payments.at(-1)).toMatchObject({ id, amountMinor });
    return id;
  }
  const back = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); });
  const listed = () => screen.queryAllByTestId(/^tender-cancel-leg-/).map((row) => row.getAttribute('data-testid')!.replace('tender-cancel-leg-', ''));
  const status = (id: string) => { const leg = sale.order.payments.find((payment) => payment.id === id)!; return leg.status ?? 'captured'; };
  function expectCart(statuses: Record<string, string>) {
    expect(sale.stage.kind).toBe('cart');
    expect(screen.queryByTestId('tender-pane')).toBeNull();
    for (const [id, expected] of Object.entries(statuses)) expect(status(id)).toBe(expected);
  }
  async function parkAndResumeClear(id: string) {
    await act(async () => { expect(await sale.park()).toBeNull(); });
    await act(async () => { expect(await sale.resume(id)).toBe(SALE_FINISHED_ELSEWHERE); });
    expect(await db.order_drafts.find().exec()).toEqual([]);
    expect(sale.order).toMatchObject({ lineItems: [], payments: [] });
  }

  it('HELD row 1 part-paid cash that S holds: Back goes to the cart, nothing voided, and park and resume clear the copy', timing, async () => {
    const voids = hooks(), { order } = await start(voids), cash = await takeCash(40);
    await finishElsewhere(order.id, [cash]);
    expect(alerts()).toEqual([OPEN]);
    expect(sale.order.balanceDueMinor).toBe(60);
    await back();
    expect(listed()).toEqual([]);
    expectCart({ [cash]: 'captured' });
    expect(voids.beforeVoid).not.toHaveBeenCalled();
    await parkAndResumeClear(order.id);
    expect(voids.beforeVoid).not.toHaveBeenCalled();
  });

  /** Cash 0.40 that S holds and 0.30 that it does not, after Back. */
  async function mixed() {
    const voids = hooks(), { order } = await start(voids), held = await takeCash(40), own = await takeCash(30);
    await finishElsewhere(order.id, [held]);
    expect(alerts()).toEqual([SALE_FINISHED_ELSEWHERE_PAID]);
    await back();
    return { order, voids, held, own };
  }
  it('HELD row 2 one cash payment held and one not: the cancel view lists only the other one', timing, async () => {
    const { own } = await mixed();
    expect(listed()).toEqual([own]);
    expect(screen.getByTestId('tender-cancel-confirm')).toBeTruthy();
  });

  it('HELD row 2b Cancel and void: only the payment S does not hold is voided, and park and resume clear the copy', timing, async () => {
    const { order, voids, held, own } = await mixed();
    await press('tender-cancel-confirm');
    expectCart({ [held]: 'captured', [own]: 'voided' });
    expect(voids.beforeVoid.mock.calls).toMatchObject([[{ id: own }]]);
    expect(voids.afterVoid).toHaveBeenCalledTimes(1);
    await parkAndResumeClear(order.id);
  });

  it('HELD row 3 S arrives while the cancel view is open: nothing is listed, and Back goes to the cart', timing, async () => {
    const voids = hooks(), { order } = await start(voids), cash = await takeCash(40);
    await back();
    expect(listed()).toEqual([cash]);
    await finishElsewhere(order.id, [cash]);
    expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
    expect(listed()).toEqual([]);
    expect(screen.queryByTestId('tender-cancel-confirm')).toBeNull();
    await press('tender-cancel-back');
    expectCart({ [cash]: 'captured' });
    expect(voids.beforeVoid).not.toHaveBeenCalled();
  });

  it('HELD row 4 paid in full, held, offline: Back goes to the cart, nothing voided', timing, async () => {
    const voids = hooks(), { order } = await start({ ...voids, offline: true }), cash = await takeCash(100);
    await finishElsewhere(order.id, [cash]);
    expect(sale.order.balanceDueMinor).toBe(0);
    await back();
    expect(listed()).toEqual([]);
    expectCart({ [cash]: 'captured' });
    expect(voids.beforeVoid).not.toHaveBeenCalled();
  });

  it('HELD row 5 paid in full, held, not offline: Back runs Complete, which clears the copy', timing, async () => {
    const voids = hooks(), { order } = await start(voids), cash = await takeCash(100);
    await finishElsewhere(order.id, [cash]);
    await back();
    await waitFor(() => expect(sale.error).toBe(SALE_FINISHED_ELSEWHERE));
    expect(sale.order).toMatchObject({ lineItems: [], payments: [] });
    expect(await db.order_drafts.find().exec()).toEqual([]);
    expect(voids.beforeVoid).not.toHaveBeenCalled();
  });

  it.each([['HELD row 6 S does not hold the cash', true], ['HELD row 7 there is no S', false]])('%s: Back lists it, and Cancel and void voids it', timing, async (_name, finishedToo) => {
    const voids = hooks(), { order } = await start(voids), cash = await takeCash(40);
    if (finishedToo) await finishElsewhere(order.id);
    await back();
    expect(listed()).toEqual([cash]);
    await press('tender-cancel-confirm');
    expectCart({ [cash]: 'voided' });
    expect(voids.beforeVoid.mock.calls).toMatchObject([[{ id: cash }]]);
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
    // The reader answers the cancel later, so the view stays on "cancelling".
    const cancel = driver.cancel!.bind(driver);
    driver.cancel = async () => {};
    await collect();
    await finishElsewhere(order.id);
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
    await collect();
    await finishElsewhere(order.id);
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
