import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { paymentMethodOf, type PaymentMethodDescriptor, type ServerCapabilities } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import type { Payment } from '../order/types';
import { createPaymentDriverRegistry, createSimulatedDriver, type PaymentDriver } from '../payment-driver';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { terminalRefundOwedMinor } from '../pos-order/refund-due';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { replacedOrderIds } from '../pos-order/reopened';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { deriveDrawerTerms, deriveExpected, paymentLedgerRows, takingsByMethod, terminalRefundsOwedRows } from '../register/expected';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { DISCARD_PAY_BACK_DONE, REOPEN_ROUNDING_CHANGED, REOPEN_SESSION_CLOSED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID,
  SERVER_AMOUNT_OVER, useSale } from './use-sale';

// A sale the store refused with `coupon_invalid` or `total_mismatch`, reopened with a total below what was paid
// (REOPEN-CHEAPER, #3215 item 1). Each test names its row of the spec's combination table.

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a';
const capabilities: ServerCapabilities = { orderCreate: 12, cashRounding: true };
const tax = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
const F1 = (amount: string) => `The new total is ${amount} less than was paid, and that part can't come off a card payment on the reader. Cancel the card payment, then take the new total.`;
const F2 = (amount: string, method: string) => `The new total is ${amount} less than was paid, and ${method} can't give a part refund. Discard this sale and pay the customer back, then ring it up again.`;
const F3 = (amount: string) => `The new total is ${amount} less than was paid. The register session it was paid in has closed, and that session's Z report already holds the payment. This sale can't be finished here. Ask a manager.`;

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
async function openSession(id: string) {
  await db.register_sessions.insert({ id, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
}
beforeEach(async () => {
  db = await createRxDatabase({ name: `cheaper${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator() });
  await openSession(sessionId);
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Options = Parameters<typeof useSale>[1];
type Leg = Omit<Payment, 'id'> & { id?: string };
type Fixture = { legs: Leg[]; total?: number; code?: string; entry?: number; noSession?: boolean;
  methods?: PaymentMethodDescriptor[]; capabilities?: ServerCapabilities;
  /** The closed session of a late sale; payments without their own session; what happens before the reopen and before the resume. */
  late?: string; bare?: true; onStored?: () => Promise<unknown>; onParked?: () => Promise<unknown> };
const cash = (amountMinor: number): Leg => ({ method: 'cash', amountMinor });
const card = (amountMinor: number): Leg => ({ method: 'external', amountMinor });
const hold = (amountMinor: number): Leg => ({ ...card(amountMinor), id: uuidv7(), captureMode: 'server', paymentIntentId: 'intent' });

function cashSteps(): PaymentMethodDescriptor[] {
  const method = paymentMethodOf('cash');
  return [{ ...method, defaults: { ...method.defaults, rounding: { mode: 'nearest', incrementMinor: 5 } } }, paymentMethodOf('external')];
}
function cardWith(refunds: Partial<PaymentMethodDescriptor['capabilities']['refunds']>): PaymentMethodDescriptor[] {
  const method = paymentMethodOf('external');
  return [paymentMethodOf('cash'), { ...method, title: 'Bank terminal',
    capabilities: { ...method.capabilities, refunds: { ...method.capabilities.refunds, ...refunds } } }];
}

/** The refused order: it took `legs` for its old total; the line's price is then the store's new, lower one. */
async function refused({ legs, total = 2310, code = 'total_mismatch', entry, noSession, late, bare }: Fixture) {
  const paid = legs.reduce((sum, leg) => sum + leg.amountMinor, 0), builder = createOrderBuilder({ currency, taxContext: createTaxContext(tax) });
  builder.addLine({ productId: 'mug', name: 'Mug', unitPrice: { amount: paid - (entry ?? 0), currency } });
  for (const leg of legs) {
    const paymentId = builder.addPayment({ ...(noSession || bare ? {} : { sessionId }), ...leg });
    if (entry && leg.method === 'cash') builder.addCashRounding({ paymentId, minor: entry });
  }
  const stored = finalizeOrder(builder.getSnapshot(), { capabilities, registerId });
  const row: PosOrder = { ...stored, lines: [{ ...stored.lines[0], unitPriceMinor: total, netMinor: total }],
    ...(late ? { lateSessionId: late } : noSession ? {} : { sessionId }), syncStatus: 'rejected', error: { code, message: 'x' } };
  await db.pos_orders.insert(row);
  return row;
}
function renderSale(config: Fixture, opts: Partial<Options> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...tax}>{children}</TaxProvider>;
  return renderHook(() => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities: config.capabilities ?? capabilities,
    drafts: db.order_drafts, orders: db.pos_orders, ...(config.methods ? { paymentMethods: config.methods } : {}),
    ...(config.noSession ? {} : { session: { id: sessionId, sessions: db.register_sessions } }),
    onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...opts }), { wrapper }).result;
}
type Sale = ReturnType<typeof renderSale>;
async function reopen(config: Fixture, row: PosOrder) {
  return reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions,
    capabilities: config.capabilities ?? capabilities, taxContext: createTaxContext(tax), ...(config.methods ? { paymentMethods: config.methods } : {}) });
}
async function reopened(config: Fixture, opts: Partial<Options> = {}) {
  const row = await refused(config);
  await config.onStored?.();
  const id = await reopen(config, row);
  await config.onParked?.();
  const sale = renderSale(config, opts);
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  return { row, id, sale };
}
const stored = async (saleId: string) => (await db.pos_orders.find({ selector: { saleId } }).exec()).map((doc) => doc.toMutableJSON()).filter((order) => order.id !== saleId);
/** Finishes the sale and checks what the store is sent reconciles; the stored order. */
async function complete(sale: Sale) {
  const saleId = sale.current.order.id;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBeNull();
  expect(sale.current.stage.kind).toBe('receipt');
  const orders = await stored(saleId);
  expect(orders).toHaveLength(1);
  const [order] = orders, { payload } = toOrderCreateEnvelope(order, 'dev-1');
  expect(payload.payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(payload.totalMinor);
  for (const leg of payload.payments) expect(leg.amountMinor).toBeGreaterThan(0);
  expect(order.refundDueMinor).toBe(order.payments.reduce((sum, leg) => sum + (leg.paidBackMinor ?? 0), 0) || undefined);
  return order;
}
async function expectRefusal(sale: Sale, sentence: string) {
  const { id, payments, totalMinor } = sale.current.order;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(sentence);
  expect(sale.current.stage.kind).not.toBe('receipt');
  expect(sale.current.order).toMatchObject({ id, payments, totalMinor });
  expect(await stored(id)).toEqual([]);
}
async function takeCash(sale: Sale, amountMinor: number) {
  await act(async () => { await sale.current.startTender('cash'); });
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor })).not.toBeNull(); });
  expect(sale.current.error).toBeNull();
}
async function cancelHold(sale: Sale, row: PosOrder) {
  const leg = row.payments.find((payment) => payment.captureMode === 'server')!;
  const driver: PaymentDriver = { ...createSimulatedDriver(), void: async () => ({ ok: true }) };
  await act(async () => { expect(await sale.current.cancelReopenedHold({ legId: leg.id, driver })).toEqual({ outcome: 'cancelled' }); });
  expect((await db.pos_orders.findOne(row.id).exec())!.toMutableJSON().payments.find(({ id }) => id === leg.id))
    .toMatchObject({ amountMinor: 0, holdCancelledMinor: leg.amountMinor, holdEndReason: 'cancelled' });
}
/** What each payment ends as: amount, change, paid back, how. */
const legsOf = (order: PosOrder) => order.payments.map((leg) => [leg.method, leg.amountMinor, leg.changeMinor ?? 0, leg.paidBackMinor ?? 0, leg.paidBackKind]);
function drawer(order: PosOrder) {
  const input = { session: { id: sessionId, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: paymentLedgerRows([order]) };
  const terms = deriveDrawerTerms({ ...input, owedRows: terminalRefundsOwedRows([order]) });
  return { expected: deriveExpected(input), owed: terms.terminalRefundsOwed };
}
const reprint = (order: PosOrder) => buildReceiptDataFromPosOrder(order, { storeName: 'Shop', paymentMethods: [paymentMethodOf('cash'), paymentMethodOf('external')] });
const cardTitle = paymentMethodOf('external').title;

const codes = ['total_mismatch', 'coupon_invalid'];

it.each(codes)('row 1 (%s): a card sale owes the difference on the terminal, once', async (code) => {
  const { sale } = await reopened({ legs: [card(2592)], code });
  const order = await complete(sale);
  expect(order).toMatchObject({ totalMinor: 2310, refundDueMinor: 282, sessionId });
  expect(legsOf(order)).toEqual([['external', 2310, 0, 282, 'terminal_refund_owed']]);
  expect(drawer(order)).toEqual({ expected: { cash: 0, external: 2310 }, owed: { count: 1, amountMinor: 282 } });
  expect(reprint(order)).toMatchObject({ refundDueMinor: 282, changeDueMinor: 0,
    paidBack: [{ method: 'external', amountMinor: 282, kind: 'terminal_refund_owed', methodTitle: cardTitle }] });
});

it.each(codes)('row 2 (%s): a cash sale returns the difference from the drawer', async (code) => {
  const { sale } = await reopened({ legs: [cash(2592)], code });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 282, 'cash_returned']]);
  expect(drawer(order)).toEqual({ expected: { cash: 2310 }, owed: { count: 0, amountMinor: 0 } });
  expect(terminalRefundOwedMinor(order)).toBe(0);
});

it('row 3: a split sale pays the cash back first and leaves the card whole', async () => {
  const { sale } = await reopened({ legs: [cash(500), card(2092)] });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 218, 0, 282, 'cash_returned'], ['external', 2092, 0, 0, undefined]]);
  expect(drawer(order)).toEqual({ expected: { cash: 218, external: 2092 }, owed: { count: 0, amountMinor: 0 } });
  const receipt = reprint(order);
  expect(receipt.paidBack).toEqual([{ method: 'cash', amountMinor: 282, kind: 'cash_returned' }]);
  expect(receipt).not.toHaveProperty('refundDueMinor');
});

it('row 4: cash that is too little is cut to 0 and the card owes the rest', async () => {
  const { sale } = await reopened({ legs: [cash(100), card(2492)] });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 0, 0, 100, 'cash_returned'], ['external', 2310, 0, 182, 'terminal_refund_owed']]);
  expect(drawer(order)).toEqual({ expected: { cash: 0, external: 2310 }, owed: { count: 1, amountMinor: 182 } });
  expect(reprint(order)).toMatchObject({ refundDueMinor: 182, paidBack: [{ kind: 'cash_returned', amountMinor: 100 },
    { kind: 'terminal_refund_owed', amountMinor: 182, methodTitle: cardTitle }] });
});

it.each(codes)('row 5 (%s): a reader hold is cancelled, then the new total is taken', async (code) => {
  const { sale, row } = await reopened({ legs: [hold(2592)], code });
  await expectRefusal(sale, F1('€2.82'));
  await cancelHold(sale, row);
  await takeCash(sale, 2310);
  expect(legsOf(await complete(sale))).toEqual([['cash', 2310, 0, 0, undefined]]);
});

it('row 6: the cash beside a reader hold pays the difference back', async () => {
  const { sale } = await reopened({ legs: [hold(2000), cash(592)] });
  expect(legsOf(await complete(sale))).toEqual([['external', 2000, 0, 0, undefined], ['cash', 310, 0, 282, 'cash_returned']]);
});

it('row 7: too little cash beside a reader hold refuses until the hold is cancelled', async () => {
  const { sale, row } = await reopened({ legs: [hold(2500), cash(92)] });
  await expectRefusal(sale, F1('€2.82'));
  await cancelHold(sale, row);
  expect(sale.current.order.balanceDueMinor).toBe(2218);
  await takeCash(sale, 2218);
  expect(legsOf(await complete(sale))).toEqual([['cash', 92, 0, 0, undefined], ['cash', 2218, 0, 0, undefined]]);
});

it('row 8: new cash after a cancelled hold gives ordinary change', async () => {
  const { sale, row } = await reopened({ legs: [hold(1592), card(1000)] });
  await cancelHold(sale, row);
  expect(sale.current.order.balanceDueMinor).toBe(1310);
  await takeCash(sale, 2000);
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['external', 1000, 0, 0, undefined], ['cash', 1310, 690, 0, undefined]]);
  expect(order).not.toHaveProperty('refundDueMinor');
});

it.each([
  { row: 9, methods: cardWith({ partial: false }) },
  { row: 10, methods: cardWith({ via: 'none' }) },
])('row $row: a card that gives no part refund refuses with its title and the amount', async ({ methods }) => {
  const { sale } = await reopened({ legs: [card(2592)], methods });
  await expectRefusal(sale, F2('€2.82', 'Bank terminal'));
});

it('row 9, a payment of a method the till no longer has: refused without a title', async () => {
  const { sale } = await reopened({ legs: [card(2592)], methods: [paymentMethodOf('cash')] });
  await expectRefusal(sale, F2('€2.82', 'this payment method'));
});

it('row 11: the session closes after the reopen', async () => {
  const { sale } = await reopened({ legs: [card(2592)] });
  await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  await expectRefusal(sale, F3('€2.82'));
});

it('row 12: another session is open', async () => {
  await openSession('session-b');
  const { sale } = await reopened({ legs: [card(2592)] }, { session: { id: 'session-b', sessions: db.register_sessions } });
  await expectRefusal(sale, F3('€2.82'));
});

it('row 12, no session is open now: the payment still carries one', async () => {
  const { sale } = await reopened({ legs: [card(2592)] }, { session: undefined });
  await expectRefusal(sale, F3('€2.82'));
});

it('row 13: cash on a host without sessions stays ordinary change', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], noSession: true });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 2310, 282, 0, undefined]]);
  expect(order.payments[0]).not.toHaveProperty('paidBackMinor');
});

it('row 14: a card on a host without sessions owes the difference; receipt and Orders show it', async () => {
  const { sale } = await reopened({ legs: [card(2592)], noSession: true });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['external', 2310, 0, 282, 'terminal_refund_owed']]);
  expect(terminalRefundOwedMinor(order)).toBe(282);
  expect(reprint(order)).toMatchObject({ refundDueMinor: 282, paidBack: [{ methodTitle: cardTitle, amountMinor: 282 }] });
});

it('row 15: a split sale on a host without sessions gives 2.82 back in all', async () => {
  const { sale } = await reopened({ legs: [cash(100), card(2492)], noSession: true });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 0, 0, 100, 'cash_returned'], ['external', 2310, 0, 182, 'terminal_refund_owed']]);
});

it('row 16: a payment of exactly the new total owes nothing', async () => {
  const { sale } = await reopened({ legs: [card(2310)] });
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['external', 2310, 0, 0, undefined]]);
  expect(order).not.toHaveProperty('refundDueMinor');
});

it('row 17: new cash on a sale still short of its total gives ordinary change', async () => {
  const { sale } = await reopened({ legs: [card(2000)] });
  await takeCash(sale, 500);
  const order = await complete(sale);
  expect(legsOf(order)).toEqual([['external', 2000, 0, 0, undefined], ['cash', 310, 190, 0, undefined]]);
  expect(order).not.toHaveProperty('refundDueMinor');
});

it('row 18: a cash rounding of the old total does not survive the new one', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], entry: -2, methods: cashSteps() });
  const order = await complete(sale);
  expect(order.totalMinor).toBe(2310);
  expect(order).not.toHaveProperty('cashRoundings');
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 280, 'cash_returned']]);
});

it('row 19: the new total is rounded for itself', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], total: 2312, entry: -2, methods: cashSteps() });
  const order = await complete(sale);
  expect(order.totalMinor).toBe(2310);
  expect(order.cashRoundings).toEqual([{ paymentId: order.payments[0].id, minor: -2 }]);
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 280, 'cash_returned']]);
});

it('row 20: a store that no longer rounds gets the plain total', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], entry: -2, methods: cashSteps(), capabilities: { orderCreate: 12 } });
  const order = await complete(sale);
  expect(order.totalMinor).toBe(2310);
  expect(order).not.toHaveProperty('cashRoundings');
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 280, 'cash_returned']]);
});

it('row 20, the store stops rounding after the reopen: refused in a sentence', async () => {
  const config: Fixture = { legs: [cash(2590)], total: 2312, entry: -2, methods: cashSteps() };
  const { sale } = await reopened(config, { capabilities: { orderCreate: 12 } });
  await expectRefusal(sale, REOPEN_ROUNDING_CHANGED);
});

it('row 20, nothing owed: a rounding the store no longer takes is refused in a sentence too', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], total: 2592, entry: -2, methods: cashSteps(), capabilities: { orderCreate: 12 } });
  await expectRefusal(sale, REOPEN_ROUNDING_CHANGED);
});

it('row 20, a new total that rounds to nothing keeps its entry, reopens and is refused in a sentence', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], total: 2, entry: -2, methods: cashSteps() });
  expect(sale.current.order.cashRoundings).toHaveLength(1);
  await expectRefusal(sale, REOPEN_ROUNDING_CHANGED);
});

it('row 24: a failed insert is retried as the same order', async () => {
  let failures = 1;
  const attempts: PosOrder[] = [];
  const { sale, id } = await reopened({ legs: [card(2592)] }, { onSaleCompleted: async (order) => {
    attempts.push(order);
    if (failures-- > 0) throw new Error('disk full');
    await db.pos_orders.insert(order);
  } });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toContain('disk full');
  expect(await stored(id)).toEqual([]);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBeNull();
  const orders = await stored(id);
  expect(orders).toHaveLength(1);
  expect(attempts.map((order) => order.id)).toEqual([orders[0].id, orders[0].id]);
  expect(legsOf(orders[0])).toEqual([['external', 2310, 0, 282, 'terminal_refund_owed']]);
});

it('row 25: a second copy of the sale is stopped by the successor check', async () => {
  const config: Fixture = { legs: [card(2592)] };
  const id = await reopen(config, await refused(config)), draft = JSON.parse((await db.order_drafts.findOne(id).exec())!.data);
  const sale = renderSale(config), second = renderSale(config);
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  await writeOrderDraft(db.order_drafts, draft); // as a second copy that read the parked sale before this one took it
  await act(async () => { expect(await second.current.resume(id)).toBeNull(); });
  await complete(sale);
  await act(async () => { await second.current.complete(); });
  expect(second.current.error).toBe(SALE_FINISHED_ELSEWHERE);
  const orders = await stored(id);
  expect(orders).toHaveLength(1);
  expect(drawer(orders[0]).owed).toEqual({ count: 1, amountMinor: 282 });
});

it('row 26: an order that paid back cannot be reopened when the store refuses it too', async () => {
  const { sale } = await reopened({ legs: [card(2592)] });
  const order = await complete(sale);
  const doc = await db.pos_orders.findOne(order.id).exec();
  await doc!.incrementalPatch({ syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'again' } });
  await expect(reopen({ legs: [] }, order)).rejects.toMatchObject({ reason: 'paid_back' });
});

it('a new reader payment that took too much is refused, never paid back on the reopened card', async () => {
  const config: Fixture = { legs: [card(1000)] }, id = await reopen(config, await refused(config));
  const parked = await db.order_drafts.findOne(id).exec(), draft = JSON.parse(parked!.data);
  const paidMinor = 2592, over = { ...hold(1592), sessionId, status: 'captured' as const };
  await writeOrderDraft(db.order_drafts, { ...draft, payments: [...draft.payments, over], paidMinor, balanceDueMinor: 0, changeDueMinor: 282 });
  const sale = renderSale(config, { restartLookup: { drivers: createPaymentDriverRegistry(), methods: [paymentMethodOf('external')] } });
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  expect(sale.current.order.paidMinor - sale.current.order.totalMinor).toBe(282);
  await expectRefusal(sale, SERVER_AMOUNT_OVER);
});

// Part 4: a refused sale reopened in two copies, one of them already finished as S. Rows of that spec's combination table.
const CAPTURED = "The new total is €2.82 less than was paid, and the card payment on the reader is already taken, so it can't be cancelled. Discard this sale and have the card payment refunded, then ring it up again.";
const NEW_PAYMENT = 'The new total is €2.82 less than was paid, and a new payment was added. Give the new payment back first.';
const original = async (id: string) => (await db.pos_orders.findOne(id).exec())!.toMutableJSON();

/** S: the order the other copy of the refused sale was finished as, as the till stored it. */
async function finishedElsewhere(row: PosOrder) {
  const { error: _error, ...sent } = row;
  return (await db.pos_orders.insert({ ...sent, id: uuidv7(), commandId: uuidv7(), saleId: row.id, syncStatus: 'pending' })).toMutableJSON();
}
/** complete() on this copy says `sentence` and leaves the stored orders as they were; the copy is cleared or stays as it was. */
async function expectAnswer(sale: Sale, row: PosOrder, successors: PosOrder[], sentence: string, copy: 'cleared' | 'kept') {
  const before = sale.current.order, refusedRow = await original(row.id);
  expect(before.id).toBe(row.id);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current).toMatchObject({ error: sentence, saving: false });
  expect(sale.current.stage.kind).not.toBe('receipt');
  if (copy === 'kept') expect(sale.current.order).toEqual(before);
  else {
    expect(sale.current.order.id).not.toBe(row.id);
    expect(sale.current.order).toMatchObject({ lineItems: [], payments: [] });
    expect(await db.order_drafts.findOne(row.id).exec()).toBeNull();
  }
  expect(await stored(row.id)).toEqual(successors);
  expect(await original(row.id)).toEqual(refusedRow);
}
async function readerSaysTaken(sale: Sale, row: PosOrder) {
  const driver: PaymentDriver = { ...createSimulatedDriver(), void: async () => ({ ok: false, reason: 'already_captured' }) };
  await act(async () => { await sale.current.cancelReopenedHold({ legId: row.payments[0].id, driver }); });
  expect(sale.current.readerPaymentTaken()).toBe(true);
}
async function newCash(sale: Sale) {
  await act(async () => { await sale.current.setTender({ method: 'cash', amountMinor: 500 }); });
  expect(sale.current.order.payments).toHaveLength(2);
}

type Copy = { row: string; config: () => Fixture; own: string; sessionB?: true; opts?: Partial<Options>;
  prepare?: (sale: Sale, row: PosOrder) => Promise<void>; kept?: true };
const wholeCard = (code?: string) => (): Fixture => ({ legs: [card(2592)], methods: cardWith({ partial: false }), code });
const copies: Copy[] = [
  { row: 'part 4 row 1, a card hold on the reader', config: () => ({ legs: [hold(2592)] }), own: F1('€2.82') },
  { row: 'part 4 row 2, a reader payment the provider took', config: () => ({ legs: [hold(2592)] }), own: CAPTURED, prepare: readerSaysTaken },
  { row: 'part 4 row 3, a method with no part refund', config: wholeCard(), own: F2('€2.82', 'Bank terminal') },
  { row: 'part 4 row 3, the same after coupon_invalid', config: wholeCard('coupon_invalid'), own: F2('€2.82', 'Bank terminal') },
  { row: 'part 4 row 4, another session is open', config: () => ({ legs: [card(2592)] }), own: F3('€2.82'), sessionB: true },
  { row: 'part 4 row 5, new cash on this copy', config: () => ({ legs: [card(2592)] }), own: NEW_PAYMENT, prepare: newCash, kept: true },
  { row: 'part 4 row 6, a rounding the store no longer takes', config: () => ({ legs: [cash(2590)], total: 2312, entry: -2, methods: cashSteps() }),
    own: REOPEN_ROUNDING_CHANGED, opts: { capabilities: { orderCreate: 12 } } },
  { row: 'part 4 row 9, unknown_variant in another session', config: () => ({ legs: [card(2592)], code: 'unknown_variant' }), own: REOPEN_SESSION_CLOSED, sessionB: true },
];
async function openCopy({ config, sessionB, opts, prepare }: Copy) {
  if (sessionB) await openSession('session-b');
  const copy = await reopened(config(), { ...opts, ...(sessionB ? { session: { id: 'session-b', sessions: db.register_sessions } } : {}) });
  if (sessionB) await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  await prepare?.(copy.sale, copy.row);
  return copy;
}

it.each(copies)('$row: the sale is already finished, and says so before its own refusal', async (copy) => {
  const { sale, row } = await openCopy(copy), successor = await finishedElsewhere(row);
  await expectAnswer(sale, row, [successor], copy.kept ? SALE_FINISHED_ELSEWHERE_PAID : SALE_FINISHED_ELSEWHERE, copy.kept ? 'kept' : 'cleared');
});

it.each(copies)('part 4 row 7 ($row): not finished elsewhere, it keeps its own refusal', async (copy) => {
  const { sale, row } = await openCopy(copy);
  await expectAnswer(sale, row, [], copy.own, 'kept');
});

it('part 4 row 8: a failed read of the orders says so and changes nothing', async () => {
  const { sale, row } = await reopened(wholeCard()()), successor = await finishedElsewhere(row);
  const storage = db.pos_orders.storageInstance, query = storage.query.bind(storage);
  let failed = 0;
  vi.spyOn(storage, 'query').mockImplementation(async (prepared) => {
    if (failed === 0 && 'saleId' in prepared.query.selector) { failed++; throw new Error('disk gone'); }
    return query(prepared);
  });
  await expectAnswer(sale, row, [successor], 'The sale could not be saved: disk gone', 'kept');
  expect(failed).toBe(1);
});

it('part 4 row 10: the other copy was discarded with a pay-back, not finished', async () => {
  const config = wholeCard()(), row = await refused(config), id = await reopen(config, row);
  const draft = JSON.parse((await db.order_drafts.findOne(id).exec())!.data), first = renderSale(config), second = renderSale(config);
  await act(async () => { expect(await first.current.resume(id)).toBeNull(); });
  await writeOrderDraft(db.order_drafts, draft); // as a second copy that read the parked sale before this one took it
  await act(async () => { expect(await second.current.resume(id)).toBeNull(); });
  await act(async () => { expect(await first.current.discardAndPayBack()).toBeNull(); });
  await expectAnswer(second, row, [], DISCARD_PAY_BACK_DONE, 'cleared');
});

// Part 6: the register session of the refused order. "part 6 row N" is a row of that spec's combination table; the discards are in the other file.
const LATE = (amount: string) => `The new total is ${amount} less than was paid. This sale was completed after its register session closed, so that session's Z report may not hold the payment. This sale can't be finished here. Ask a manager.`;
const inSession = (id?: string) => ({ session: id ? { id, sessions: db.register_sessions } : undefined });
/** Session A closes; B opens when named. */
const closeA = (next?: string) => async () => {
  await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  if (next) await openSession(next);
};
const lateA = (next?: string) => ({ late: sessionId, onStored: closeA(next) }), closedAfterReopen = { onParked: closeA('session-b') };
const everything = async () => ({ orders: (await db.pos_orders.find().exec()).map((doc) => doc.toMutableJSON()),
  drafts: (await db.order_drafts.find().exec()).map((doc) => doc.toMutableJSON()) });
/** complete() says `sentence`; the refused order, the parked copy and the live sale stay exactly as they were, with no new order. */
async function expectNothingWritten(sale: Sale, sentence: string) {
  await writeOrderDraft(db.order_drafts, sale.current.order);
  const before = await everything(), live = sale.current.order;
  expect([before.orders.length, before.drafts.length]).toEqual([1, 1]);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current).toMatchObject({ error: sentence, saving: false });
  expect(sale.current.order).toBe(live);
  expect(await everything()).toStrictEqual(before);
}
/** What the Z of `id` counts of every stored order: its takings and its expected drawer. A replaced order is not counted. */
async function countedIn(id: string) {
  const { orders } = await everything(), replaced = replacedOrderIds(orders), counted = orders.filter((order) => !replaced.has(order.id));
  return { takings: { ...takingsByMethod(counted, id) },
    expected: deriveExpected({ session: { id, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: paymentLedgerRows(counted) }) };
}
const holds = (amountMinor: number) => ({ takings: { cash: { amountMinor, count: 1 } }, expected: { cash: amountMinor } }), empty = { takings: {}, expected: { cash: 0 } };

it.each<{ row: number; name: string; config: () => Fixture; open?: string; sentence: string }>([
  { row: 1, name: 'late A, cash of A, B open', config: () => ({ legs: [cash(2592)], ...lateA('session-b') }), open: 'session-b', sentence: LATE('€2.82') },
  { row: 1, name: 'the same after coupon_invalid', config: () => ({ legs: [cash(2592)], code: 'coupon_invalid', ...lateA('session-b') }), open: 'session-b', sentence: LATE('€2.82') },
  { row: 2, name: 'late A, a card of A, B open', config: () => ({ legs: [card(2592)], ...lateA('session-b') }), open: 'session-b', sentence: LATE('€2.82') },
  { row: 3, name: 'late A, cash of A, none open', config: () => ({ legs: [cash(2592)], ...lateA() }), sentence: LATE('€2.82') },
  { row: 4, name: 'late A, cash without a session, B open', config: () => ({ legs: [cash(2592)], bare: true, ...lateA('session-b') }), open: 'session-b', sentence: LATE('€2.82') },
  { row: 7, name: 'A closed after the reopen, cash of A, B open', config: () => ({ legs: [cash(2592)], ...closedAfterReopen }), open: 'session-b', sentence: F3('€2.82') },
  { row: 8, name: 'A closed after the reopen, cash without a session, B open', config: () => ({ legs: [cash(2592)], bare: true, ...closedAfterReopen }), open: 'session-b', sentence: F3('€2.82') },
  { row: 12, name: 'unknown_variant, late A, cash of A, B open', config: () => ({ legs: [cash(2592)], code: 'unknown_variant', ...lateA('session-b') }), open: 'session-b', sentence: REOPEN_SESSION_CLOSED },
])('part 6 row $row: finish: $name: refused and nothing is written', async ({ config, open, sentence }) => {
  const { sale } = await reopened(config(), inSession(open));
  await expectNothingWritten(sale, sentence);
});

it('part 6 row 5: finish: a late sale of A finishes while A is open', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], late: sessionId }), order = await complete(sale);
  expect(order.sessionId).toBe(sessionId);
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 282, 'cash_returned']]);
  expect(await countedIn(sessionId)).toEqual(holds(2310));
});

it('part 6 row 9: finish: cash without a session on a sale of A is counted once, in A', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], bare: true }), [leg] = (await complete(sale)).payments;
  expect((leg.changeMinor ?? 0) + (leg.paidBackMinor ?? 0)).toBe(282);
  expect(await countedIn(sessionId)).toEqual(holds(2310));
  expect(await countedIn('session-b')).toEqual(empty);
});

it('part 6 row 10: finish: a sale without any session finishes in B, and only B counts it', async () => {
  await openSession('session-b');
  const { sale } = await reopened({ legs: [cash(2592)], noSession: true }, inSession('session-b')), order = await complete(sale);
  expect(order.sessionId).toBe('session-b');
  expect(legsOf(order)).toEqual([['cash', 2310, 282, 0, undefined]]);
  expect(await countedIn(sessionId)).toEqual(empty);
  expect(await countedIn('session-b')).toEqual(holds(2310));
});

it('part 6 row 11: finish: unknown_variant of A, cash without a session, pays the difference back in A', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], bare: true, code: 'unknown_variant' }), order = await complete(sale);
  expect(legsOf(order)).toEqual([['cash', 2310, 0, 282, 'cash_returned']]);
  expect(await countedIn(sessionId)).toEqual(holds(2310));
});

it('part 6 row 13: finish: the price was kept and B is open: the cash of A is counted in A, not in B', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], total: 2592, bare: true, ...closedAfterReopen }, inSession('session-b')), order = await complete(sale);
  expect(order).toMatchObject({ sessionId: 'session-b', totalMinor: 2592 });
  expect(await countedIn(sessionId)).toEqual(holds(2592));
  expect(await countedIn('session-b')).toEqual(empty);
});

it('part 6 rule A: a copy parked before the reopen kept the session is refused from the stored order', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], bare: true, onParked: async () => {
    const [parked] = await db.order_drafts.find().exec(), draft = JSON.parse(parked.data);
    await writeOrderDraft(db.order_drafts, { ...draft, payments: draft.payments.map(({ sessionId: _own, ...leg }: Payment) => leg) });
    await closeA('session-b')();
  } }, inSession('session-b'));
  expect(sale.current.order.payments[0]).not.toHaveProperty('sessionId');
  await expectNothingWritten(sale, F3('€2.82'));
});

it('part 6 rule A: a new payment without a session does not get the late session', async () => {
  const { sale } = await reopened({ legs: [card(2592)], late: 'session-z' }); // its card was taken in A, which is open
  await newCash(sale);
  expect(sale.current.order.payments[1]).not.toHaveProperty('sessionId');
  await expectNothingWritten(sale, NEW_PAYMENT);
});

it.each([{ name: 'cash of A' }, { name: 'cash without a session', bare: true as const }])('part 6 rule E: a late sale of A, $name, when A closed in the store only', async ({ bare }) => {
  const { sale } = await reopened({ legs: [cash(2592)], bare, late: sessionId, onParked: closeA() });
  await expectNothingWritten(sale, LATE('€2.82'));
});

it('part 6 rule E: a sale of A that is not late keeps its sentence when A closed in the store only', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], onParked: closeA() });
  await expectNothingWritten(sale, F3('€2.82'));
});

it('part 6 rule C: without the orders the till answers as before', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], ...lateA('session-b') }, { ...inSession('session-b'), orders: undefined });
  await expectNothingWritten(sale, F3('€2.82'));
});

it('part 6 order: new cash is named before a rounding the store no longer takes', async () => {
  const { sale } = await reopened({ legs: [cash(2590)], total: 2312, entry: -2, methods: cashSteps() }, { capabilities: { orderCreate: 12 } });
  await newCash(sale);
  await expectNothingWritten(sale, NEW_PAYMENT.replace('€2.82', '€2.80'));
});
