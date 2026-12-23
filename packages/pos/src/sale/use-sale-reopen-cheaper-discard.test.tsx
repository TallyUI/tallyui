import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { paymentMethodOf, type PaymentMethodDescriptor, type ServerCapabilities } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import type { Order, Payment } from '../order/types';
import { createSimulatedDriver } from '../payment-driver';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { deriveDrawerTerms, deriveExpected, paymentLedgerRows, takingsByMethod, terminalRefundsOwedRows } from '../register/expected';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { closeSession, sweepOrphanStamps, writeClosure, type ClosureCollection, type RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { DISCARD_PAY_BACK_DONE, DISCARD_PAY_BACK_FAILED, DISCARD_SERVER_LEG, HOLD_CANCEL_NOT_SAVED, HOLD_RELEASE_NOT_SAVED, REOPEN_DISCARD_PAY_BACK,
  REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE_DISCARD, REOPEN_ROUNDING_CHANGED, REOPEN_SESSION_CLOSED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_OPEN,
  SALE_PARTLY_PAID, useSale } from './use-sale';

// The discard as the way out of a cheaper reopened sale that no payment can pay back (REOPEN-CHEAPER part 2, #3215 item 1).
// Each test names its row of the spec's combination table. 25.92 was paid, the new total is 23.10, unless a row says otherwise.

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a';
const capabilities: ServerCapabilities = { orderCreate: 12, cashRounding: true };
const tax = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
const F1 = "The new total is €2.82 less than was paid, and that part can't come off a card payment on the reader. Cancel the card payment, then take the new total.";
const F2 = (method: string) => `The new total is €2.82 less than was paid, and ${method} can't give a part refund. Discard this sale and pay the customer back, then ring it up again.`;
const F3 = "The new total is €2.82 less than was paid. The register session it was paid in has closed, and that session's Z report already holds the payment. This sale can't be finished here. Ask a manager.";
const CAPTURED = "The new total is €2.82 less than was paid, and the card payment on the reader is already taken, so it can't be cancelled. Discard this sale and have the card payment refunded, then ring it up again.";
const NEW_PAYMENT = 'The new total is €2.82 less than was paid, and a new payment was added. Give the new payment back first.';

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `cheaperdiscard${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.remove(); });

type Options = Parameters<typeof useSale>[1];
type Leg = Omit<Payment, 'id'> & { id?: string };
type Fixture = { legs: Leg[]; total?: number; code?: string; entry?: number; methods?: PaymentMethodDescriptor[]; noSession?: boolean;
  /** A late sale of A; payments without their own session; what happens before the reopen and before the resume. */
  late?: true; bare?: true; onStored?: () => Promise<unknown>; onParked?: () => Promise<unknown> };
const cash = (amountMinor: number): Leg => ({ method: 'cash', amountMinor });
const card = (amountMinor: number): Leg => ({ method: 'external', amountMinor });
const reader = (amountMinor: number, paymentIntentId = 'intent'): Leg => ({ ...card(amountMinor), id: uuidv7(), captureMode: 'server', paymentIntentId });
const voucher = (amountMinor: number): Leg => ({ ...card(amountMinor), methodId: 'gift-card' });

/** The till's methods, with a card named "Bank terminal" that refunds as given. */
function cardWith(refunds: Partial<PaymentMethodDescriptor['capabilities']['refunds']>): PaymentMethodDescriptor[] {
  const method = paymentMethodOf('external');
  return [paymentMethodOf('cash'), { ...method, title: 'Bank terminal',
    capabilities: { ...method.capabilities, refunds: { ...method.capabilities.refunds, ...refunds } } }];
}
const whole = cardWith({ partial: false }), none = cardWith({ via: 'none' }), plain = cardWith({});
function cashSteps(): PaymentMethodDescriptor[] {
  const method = paymentMethodOf('cash');
  return [{ ...method, defaults: { ...method.defaults, rounding: { mode: 'nearest', incrementMinor: 5 } } }, paymentMethodOf('external')];
}

/** The refused order took `legs` for its old total; its line then has the store's new price. Reopened, then resumed on a till. */
async function reopened({ legs, total = 2310, code = 'total_mismatch', entry, methods = plain, noSession, late, bare, onStored, onParked }: Fixture, opts: Partial<Options> = {}) {
  const paid = legs.reduce((sum, leg) => sum + leg.amountMinor, 0), builder = createOrderBuilder({ currency, taxContext: createTaxContext(tax) });
  builder.addLine({ productId: 'mug', variantId: 'mug', name: 'Mug', unitPrice: { amount: paid - (entry ?? 0), currency } });
  for (const leg of legs) {
    const paymentId = builder.addPayment({ ...(noSession || bare ? {} : { sessionId }), ...leg });
    if (entry && leg.method === 'cash') builder.addCashRounding({ paymentId, minor: entry });
  }
  const order = finalizeOrder(builder.getSnapshot(), { capabilities, registerId });
  const row: PosOrder = { ...order, lines: [{ ...order.lines[0], unitPriceMinor: total, netMinor: total }], ...(late ? { lateSessionId: sessionId } : noSession ? {} : { sessionId }),
    syncStatus: 'rejected', error: { code, message: 'x' } };
  await db.pos_orders.insert(row);
  await onStored?.();
  await reopen(row.id, methods);
  await onParked?.();
  const draft: Order = JSON.parse((await db.order_drafts.findOne(row.id).exec())!.data);
  return { row, draft, sale: await resume(row.id, methods, opts) };
}
const reopen = (id: string, methods = plain) => reopenRefusedOrder(id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions,
  variantGone: (productId: string) => productId === 'mug', capabilities, taxContext: createTaxContext(tax), paymentMethods: methods });
async function resume(id: string, methods = plain, opts: Partial<Options> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => <TaxProvider {...tax}>{children}</TaxProvider>;
  const sale = renderHook(() => useSale({ currency }, { registerId, cashierRef: 'cashier', capabilities, drafts: db.order_drafts, orders: db.pos_orders,
    paymentMethods: methods, session: { id: sessionId, sessions: db.register_sessions },
    onSaleCompleted: async (order) => { await db.pos_orders.insert(order); }, ...opts }), { wrapper }).result;
  await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
  return sale;
}
type Sale = Awaited<ReturnType<typeof resume>>;
const original = async (id: string) => (await db.pos_orders.findOne(id).exec())!.toMutableJSON();
/** What each payment of the refused original ends as. */
type LegEnd = [method: string, amountMinor: number, paidBackMinor: number, kind?: string];
const legsOf = (order: PosOrder): LegEnd[] => order.payments.map((leg) => [leg.method, leg.amountMinor, leg.paidBackMinor ?? 0, leg.paidBackKind]);
/** The provider's answer to "Cancel payment" on reader payment `index`. */
async function cancelAnswers(sale: Sale, row: PosOrder, reason: string, index = 0) {
  const leg = row.payments.filter((payment) => payment.captureMode === 'server')[index];
  const driver = { ...createSimulatedDriver(), void: async () => ({ ok: false as const, reason }) };
  await act(async () => { expect(await sale.current.cancelReopenedHold({ legId: leg.id, driver })).toEqual({ outcome: 'provider', reason }); });
}
async function expectComplete(sale: Sale, sentence: string) {
  const { id } = sale.current.order;
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBe(sentence);
  expect(sale.current.stage.kind).not.toBe('receipt');
  expect(await db.pos_orders.find({ selector: { id: { $ne: id } } }).exec()).toEqual([]);
}
/** Rule A's `null`, and closeSale answers as it did. */
function expectNoOffer(sale: Sale) {
  expect(sale.current.discardPayBack()).toBeNull();
  act(() => { expect(sale.current.closeSale()).toBe(SALE_PARTLY_PAID); });
}
async function discard(sale: Sale, expected: string | null = null) {
  await act(async () => { expect(await sale.current.discardAndPayBack()).toBe(expected); });
  expect(sale.current.error).toBe(expected);
}
/** Offered, pressed, and recorded once: the only order is the refused original, its draft is gone and the cart is empty. */
async function expectDiscarded(sale: Sale, row: PosOrder, legs: LegEnd[]) {
  const paid = row.payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: paid });
  act(() => { expect(sale.current.closeSale()).toBe(REOPEN_DISCARD_PAY_BACK); });
  await writeOrderDraft(db.order_drafts, sale.current.order);
  await discard(sale);
  await expectRecorded(row, legs);
  expect(await db.order_drafts.find().exec()).toEqual([]);
  expect(sale.current.order).toMatchObject({ lineItems: [], payments: [] });
  return original(row.id);
}
async function expectRecorded(row: PosOrder, legs: LegEnd[]) {
  expect(await db.pos_orders.find().exec()).toHaveLength(1);
  const order = await original(row.id);
  expect(legsOf(order)).toEqual(legs);
  expect(JSON.stringify(order)).not.toContain('atProvider');
}
/** The register's live figures, the closure document and the reprint all say the same owed refund. */
async function expectOwed(order: PosOrder, amountMinor: number, methodTitle: string, methods = plain) {
  const input = { session: { id: sessionId, countedFloatMinor: 0 }, movements: [], ledgerRowsBySession: paymentLedgerRows([order]) };
  expect(deriveDrawerTerms({ ...input, owedRows: terminalRefundsOwedRows([order]) }).terminalRefundsOwed).toEqual({ count: 1, amountMinor });
  expect(Object.values(deriveExpected(input)).every((minor) => minor === 0)).toBe(true);
  expect(buildReceiptDataFromPosOrder(order, { storeName: 'Shop', paymentMethods: methods })).toMatchObject({ refundDueMinor: amountMinor,
    paidBack: expect.arrayContaining([{ method: 'external', amountMinor, kind: 'terminal_refund_owed', methodTitle }]) });
  await ensureRegister(db.register_sessions, 'web');
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: 0 } });
  const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', counted: 0, otherTenders: {},
    movements: [], orders: [order], session, softwareVersion: '1' });
  expect(closure.toJSON().breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: amountMinor });
  expect(closure.toJSON().till_expected.cash).toBe(0);
}
const owed = (minor: number): LegEnd => ['external', 0, minor, 'terminal_refund_owed'], returned = (minor: number): LegEnd => ['cash', 0, minor, 'cash_returned'];
const codes = ['total_mismatch', 'coupon_invalid'];

it.each(codes)('row 1 (%s): a card without part refunds is owed in full after the discard', async (code) => {
  const { sale, row } = await reopened({ legs: [card(2592)], code, methods: whole });
  await expectComplete(sale, F2('Bank terminal'));
  expect(sale.current.discardPayBack()).toStrictEqual({ totalMinor: 2592,
    cuts: [{ paymentId: sale.current.order.payments[0].id, minor: 2592, kind: 'terminal_refund_owed' }] });
  const order = await expectDiscarded(sale, row, [owed(2592)]);
  expect(sale.current.paidBack).toMatchObject({ totalMinor: 2592, refunds: [{ minor: 2592, method: 'Bank terminal' }] });
  expect(sale.current.paidBack?.refunds[0]).not.toHaveProperty('atProvider');
  await expectOwed(order, 2592, 'Bank terminal', whole);
});

it('row 2: the cash is returned and the card is owed', async () => {
  const { sale, row } = await reopened({ legs: [cash(100), card(2492)], methods: whole });
  await expectComplete(sale, F2('Bank terminal'));
  await expectDiscarded(sale, row, [returned(100), owed(2492)]);
});

it('row 3: a reader payment nobody tried to cancel offers no discard', async () => {
  const { sale } = await reopened({ legs: [reader(2592)] });
  await expectComplete(sale, F1);
  expect(sale.current.readerPaymentTaken()).toBe(false);
  expectNoOffer(sale);
});

it.each([...codes.map((code) => ({ row: 4, code, reason: 'already_captured' })), { row: 5, code: codes[0], reason: 'payment_recorded' }])(
  'row $row ($code): the provider answers $reason, so the whole reader payment is owed at the provider, once', async ({ code, reason }) => {
    const { sale, row } = await reopened({ legs: [reader(2592)], code });
    await cancelAnswers(sale, row, reason);
    expect(sale.current.readerPaymentTaken()).toBe(true);
    await expectComplete(sale, CAPTURED);
    expect(sale.current.discardPayBack()).toStrictEqual({ totalMinor: 2592,
      cuts: [{ paymentId: row.payments[0].id, minor: 2592, kind: 'terminal_refund_owed', atProvider: true }] });
    const order = await expectDiscarded(sale, row, [owed(2592)]);
    expect(sale.current.paidBack?.refunds).toEqual([{ minor: 2592, method: 'Bank terminal', atProvider: true }]);
    await expectOwed(order, 2592, 'Bank terminal');
  });

it('row 6: unknown_payment does not count as captured', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)] });
  await cancelAnswers(sale, row, 'unknown_payment');
  expectNoOffer(sale);
  expect(sale.current.readerPaymentTaken()).toBe(false);
  await act(async () => { expect(await sale.current.releaseReopenedHold({ legId: row.payments[0].id })).toEqual({ outcome: 'cancelled' }); });
});

it('rule B: a later answer that is not "captured" takes the discard away again', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)] });
  await cancelAnswers(sale, row, 'already_captured');
  expect(sale.current.discardPayBack()).not.toBeNull();
  await cancelAnswers(sale, row, 'unknown_payment');
  expect(sale.current.discardPayBack()).toBeNull();
});

it('row 7: enough cash beside a captured reader payment finishes, with no discard', async () => {
  const { sale, row } = await reopened({ legs: [reader(2000), cash(592)] });
  await cancelAnswers(sale, row, 'already_captured');
  expectNoOffer(sale);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.stage.kind).toBe('receipt');
  const [order] = await db.pos_orders.find({ selector: { saleId: row.id, id: { $ne: row.id } } }).exec();
  expect(legsOf(order.toMutableJSON())).toEqual([['external', 2000, 0, undefined], ['cash', 310, 282, 'cash_returned']]);
});

it('row 8: too little cash beside a captured reader payment: the cash is returned, the reader payment owed', async () => {
  const { sale, row } = await reopened({ legs: [reader(2500), cash(92)] });
  await cancelAnswers(sale, row, 'already_captured');
  await expectComplete(sale, CAPTURED);
  await expectOwed(await expectDiscarded(sale, row, [owed(2500), returned(92)]), 2500, 'Bank terminal');
});

it('row 9: a method the till cannot refund is owed at the provider', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: none });
  expect(sale.current.discardPayBack()).toMatchObject({ cuts: [{ minor: 2592, atProvider: true }] });
  await expectDiscarded(sale, row, [owed(2592)]);
});

it.each([{ leg: voucher(2592), name: 'gift-card' }, { leg: card(2592), name: 'external' }])('row 10: a payment without a descriptor is named $name', async ({ leg, name }) => {
  const methods = [paymentMethodOf('cash')], { sale, row } = await reopened({ legs: [leg], methods });
  expect(sale.current.discardPayBack()).toMatchObject({ cuts: [{ minor: 2592, atProvider: true }] });
  const order = await expectDiscarded(sale, row, [owed(2592)]);
  expect(sale.current.paidBack?.refunds).toEqual([{ minor: 2592, method: name, atProvider: true }]);
  await expectOwed(order, 2592, name, methods);
});

it('row 11: a card that gives a part refund finishes, with no discard', async () => {
  const { sale } = await reopened({ legs: [card(2592)] });
  expectNoOffer(sale);
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.stage.kind).toBe('receipt');
});

it('row 12: cash taken after the reopen is given back before the discard is offered', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  await act(async () => { await sale.current.setTender({ method: 'cash', amountMinor: 500 }); });
  expectNoOffer(sale);
  await discard(sale, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE);
  act(() => { sale.current.setTender(null); });
  await expectDiscarded(sale, row, [owed(2592)]);
});

it('row 13: a cash rounding that cannot be worked out again: the cash is returned in full', async () => {
  const { sale, row } = await reopened({ legs: [cash(2590)], total: 2312, entry: -2, methods: cashSteps() }, { capabilities: { orderCreate: 12 } });
  await expectComplete(sale, REOPEN_ROUNDING_CHANGED);
  await expectDiscarded(sale, row, [returned(2590)]);
});

it('row 14: a total that went up offers no discard', async () => {
  const { sale } = await reopened({ legs: [card(2592)], total: 2700, methods: whole });
  expectNoOffer(sale);
});

it('row 15: a closed session refuses the discard and writes nothing', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  const before = await original(row.id), live = sale.current.order;
  await discard(sale, F3);
  expect(await original(row.id)).toEqual(before);
  expect(sale.current.order).toBe(live);
});

it('row 15: another session is open now', async () => {
  await db.register_sessions.insert({ id: 'session-b', register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T09:00:00Z', counted_float_minor: 0 });
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole }, { session: { id: 'session-b', sessions: db.register_sessions } });
  const before = await original(row.id);
  await discard(sale, F3);
  expect(await original(row.id)).toEqual(before);
});

it('row 16: one of two reader payments was not tried yet', async () => {
  const { sale, row } = await reopened({ legs: [reader(1000), reader(1592, 'intent-2')] });
  await cancelAnswers(sale, row, 'already_captured');
  await expectComplete(sale, F1);
  expectNoOffer(sale);
  await cancelAnswers(sale, row, 'already_captured', 1);
  await expectComplete(sale, CAPTURED);
  await expectDiscarded(sale, row, [owed(1000), owed(1592)]);
});

it('row 17: an unknown_variant sale with a captured reader payment refuses as before', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)], total: 2592, code: 'unknown_variant' });
  expect(sale.current.order.reopenedFor).toBe('unknown_variant');
  await cancelAnswers(sale, row, 'already_captured');
  expect(sale.current.discardPayBack()).toEqual({ refusal: DISCARD_SERVER_LEG });
  await discard(sale, DISCARD_SERVER_LEG);
  await expectRecorded(row, [['external', 2592, 0, undefined]]);
});

it('row 18: a write that fails, then Discard again: owed once', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  let fails = true;
  db.pos_orders.preSave(() => { if (fails) throw new Error('disk'); }, false);
  await discard(sale, DISCARD_PAY_BACK_FAILED);
  await expectRecorded(row, [['external', 2592, 0, undefined]]);
  fails = false;
  await expectDiscarded(sale, row, [owed(2592)]);
});

it.each(['discard', 'complete'] as const)('row 19: the draft stays behind, then %s: no second record, no order', async (again) => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  await writeOrderDraft(db.order_drafts, sale.current.order);
  let fails = true;
  db.order_drafts.preRemove(() => { if (fails) throw new Error('disk'); }, false);
  await discard(sale);
  const recorded = await original(row.id);
  expect(legsOf(recorded)).toEqual([owed(2592)]);
  const left = (await db.order_drafts.findOne(row.id).exec())!.toMutableJSON();
  fails = false;
  await act(async () => { expect(await sale.current.resume(row.id)).toBeNull(); });
  await db.order_drafts.upsert(left);
  if (again === 'discard') await discard(sale, DISCARD_PAY_BACK_DONE);
  else await expectComplete(sale, DISCARD_PAY_BACK_DONE);
  expect(await original(row.id)).toEqual(recorded);
  expect(await db.pos_orders.find().exec()).toHaveLength(1);
  expect(await db.order_drafts.find().exec()).toEqual([]);
  expect(sale.current.order.payments).toEqual([]);
});

it.each(['discard', 'complete', 'complete with new cash'] as const)('row 20: a second screen with the same copy is refused: %s', async (second) => {
  const { sale, row, draft } = await reopened({ legs: [card(2592)], methods: whole });
  await writeOrderDraft(db.order_drafts, draft);
  const other = await resume(row.id, whole);
  await expectDiscarded(sale, row, [owed(2592)]);
  const recorded = await original(row.id);
  if (second === 'complete with new cash') await act(async () => { await other.current.setTender({ method: 'cash', amountMinor: 500 }); });
  if (second === 'discard') await discard(other, DISCARD_PAY_BACK_DONE);
  else await expectComplete(other, DISCARD_PAY_BACK_DONE);
  expect(other.current.order.payments).toHaveLength(second === 'complete with new cash' ? 2 : 0);
  expect(await original(row.id)).toEqual(recorded);
});

it('row 20: both screens press Discard at once: one record', async () => {
  const { sale, row, draft } = await reopened({ legs: [card(2592)], methods: whole });
  await writeOrderDraft(db.order_drafts, draft);
  const other = await resume(row.id, whole);
  let answers: (string | null)[] = [];
  await act(async () => { answers = await Promise.all([sale.current.discardAndPayBack(), other.current.discardAndPayBack()]); });
  expect(answers).toContain(null);
  expect(answers).toContain(DISCARD_PAY_BACK_DONE);
  await expectRecorded(row, [owed(2592)]);
});

it('row 21: the paid-back original cannot be reopened', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  await expectDiscarded(sale, row, [owed(2592)]);
  await expect(reopen(row.id, whole)).rejects.toMatchObject({ reason: 'paid_back' });
});

it('row 22: after a restart the cancel is asked again, then as row 4', async () => {
  const { sale, row, draft } = await reopened({ legs: [reader(2592)] });
  await cancelAnswers(sale, row, 'already_captured');
  cleanup();
  await writeOrderDraft(db.order_drafts, draft);
  const next = await resume(row.id);
  await expectComplete(next, F1);
  expectNoOffer(next);
  await cancelAnswers(next, row, 'already_captured');
  await expectDiscarded(next, row, [owed(2592)]);
});

it('row 23: a host adds cash to a sale that pays back: refused in a sentence until it is taken off', async () => {
  const { sale, row } = await reopened({ legs: [cash(2592)] });
  await act(async () => { await sale.current.setTender({ method: 'cash', amountMinor: 500 }); });
  expect(sale.current.order.paidMinor).toBe(3092);
  const live = sale.current.order;
  await expectComplete(sale, NEW_PAYMENT);
  expect(sale.current.order).toBe(live);
  act(() => { sale.current.setTender(null); });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.stage.kind).toBe('receipt');
  const [order] = await db.pos_orders.find({ selector: { id: { $ne: row.id } } }).exec();
  expect(legsOf(order.toMutableJSON())).toEqual([['cash', 2310, 282, 'cash_returned']]);
});

// Part 3: the sentence for new money on such a sale. "words row N" is a row of part 3's own table.
/** A host's cash, taken for a sale that is already paid: no amount handed over. */
const addCash = (sale: Sale) => act(async () => { await sale.current.setTender({ method: 'cash', amountMinor: 500 }); });
/** What the ledger's Cancel payment button calls on the newest payment. */
const giveBack = (sale: Sale) => act(() => { expect(sale.current.voidTender(sale.current.order.payments.at(-1)!.id)).toBe(true); });
/** The reopened sale, with one more payment in its parked copy. */
async function resumedWith(fixture: Fixture, leg: Leg, patch: Partial<Order> = {}) {
  const { draft, row } = await reopened(fixture);
  cleanup();
  const payments = [...draft.payments, { id: uuidv7(), ...leg }], paidMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  await writeOrderDraft(db.order_drafts, { ...draft, payments, paidMinor, balanceDueMinor: 0, changeDueMinor: paidMinor - draft.totalMinor, ...patch });
  return { row, sale: await resume(row.id, fixture.methods) };
}
async function expectFinished(sale: Sale, row: PosOrder, legs: LegEnd[]) {
  await act(async () => { await sale.current.complete(); });
  expect(sale.current.error).toBeNull();
  expect(sale.current.stage.kind).toBe('receipt');
  const [order] = await db.pos_orders.find({ selector: { id: { $ne: row.id } } }).exec();
  expect(legsOf(order.toMutableJSON())).toEqual(legs);
}

it.each(codes)('words rows 1 and 2 (%s): new cash is given back first, then the sale finishes with its pay-back', async (code) => {
  const { sale, row } = await reopened({ legs: [card(2592)], code });
  await addCash(sale);
  await expectComplete(sale, NEW_PAYMENT);
  giveBack(sale);
  await expectFinished(sale, row, [['external', 2310, 282, 'terminal_refund_owed']]);
});

it('words row 3: new cash with an amount handed over finishes as before', async () => {
  const { sale, row } = await resumedWith({ legs: [card(2592)] }, { ...cash(500), tenderedMinor: 1000, changeMinor: 500 });
  await expectFinished(sale, row, [['external', 1810, 782, 'terminal_refund_owed'], ['cash', 500, 0, undefined]]);
});

it('words rows 4 and 5: the new cash first, then the discard of a payment that gives no part refund', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole });
  await addCash(sale);
  await expectComplete(sale, NEW_PAYMENT);
  expectNoOffer(sale);
  giveBack(sale);
  await expectComplete(sale, F2('Bank terminal'));
  await expectDiscarded(sale, row, [owed(2592)]);
});

it('words rows 6 and 7: the new cash first, then the discard of a reader payment already taken', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)] });
  await cancelAnswers(sale, row, 'already_captured');
  await addCash(sale);
  await expectComplete(sale, NEW_PAYMENT);
  expectNoOffer(sale);
  giveBack(sale);
  await expectComplete(sale, CAPTURED);
  await expectDiscarded(sale, row, [owed(2592)]);
});

it('words row 8: a reader payment not known to be taken is cancelled first, new cash or not', async () => {
  const { sale } = await reopened({ legs: [reader(2592)] });
  await addCash(sale);
  await expectComplete(sale, F1);
});

it('words row 9: a new reader payment is not one the till can give back', async () => {
  const { sale } = await resumedWith({ legs: [card(2592)], methods: whole }, { ...card(500), captureMode: 'server' });
  await expectComplete(sale, F2('Bank terminal').replace('€2.82', '€7.82'));
});

it.each([
  { name: 'pay-back possible', methods: plain, answer: { error: null, stage: 'receipt' } },
  { name: 'pay-back refused', methods: whole, answer: { error: 'finalize: pay-back refused (leg_not_refundable)', stage: 'cart' } },
])('words row 10: an unknown_variant sale answers as before: $name', async ({ methods, answer }) => {
  const { sale } = await resumedWith({ legs: [card(2592)], methods }, { ...cash(500), sessionId }, { reopenedFor: 'unknown_variant' });
  await act(async () => { await sale.current.complete(); });
  expect({ error: sale.current.error, stage: sale.current.stage.kind }).toEqual(answer);
});

// Part 5: the ways out without a register session. "part 5 row N" is a row of part 5's own table.
const inA = (leg: Leg): Leg => ({ ...leg, sessionId }), offTill = { session: undefined };
const onSession = (id: string) => ({ session: { id, sessions: db.register_sessions } });
const openB = () => db.register_sessions.insert({ id: 'session-b', register_id: registerId, status: 'open', opened_at_gmt: '2026-12-23T09:00:00Z', counted_float_minor: 0 });
/** The whole original after the write: only `payments` (by index) and the handled mark differ, and no session is stamped. */
async function expectOnlyWrote(before: PosOrder, patches: Partial<PosOrder['payments'][number]>[]) {
  const { updatedAt: _then, ...rest } = before, { updatedAt: _now, ...after } = await original(before.id);
  expect(after).toStrictEqual({ ...rest, attentionHandledFor: before.commandId, payments: before.payments.map((leg, i) => ({ ...leg, ...patches[i] })) });
}
const paidBack = (minor: number, paidBackKind: 'terminal_refund_owed' | 'cash_returned') => ({ amountMinor: 0, paidBackMinor: minor, paidBackKind,
  ...(paidBackKind === 'cash_returned' ? { changeMinor: minor } : {}) });
async function expectUntouched(before: PosOrder, sale: Sale, live: Order) {
  expect(await original(before.id)).toStrictEqual(before);
  expect(sale.current.order).toBe(live);
  expect(await db.pos_orders.find().exec()).toHaveLength(1);
}
/** "Cancel payment" with the provider's answer ok; the result and how often the provider was asked. */
async function cancel(sale: Sale, row: PosOrder, onVoid?: () => Promise<unknown>) {
  const ask = vi.fn(async () => { await onVoid?.(); return { ok: true as const }; });
  let result: unknown;
  await act(async () => { result = await sale.current.cancelReopenedHold({ legId: row.payments[0].id, driver: { ...createSimulatedDriver(), void: ask } }); });
  return { result, asked: ask.mock.calls.length };
}

it('part 5 row 1: a card without part refunds is owed in full, with no session anywhere', async () => {
  const { sale, row } = await reopened({ legs: [card(2592)], methods: whole, noSession: true }, offTill), before = await original(row.id);
  await expectComplete(sale, F2('Bank terminal'));
  await expectDiscarded(sale, row, [owed(2592)]);
  await expectOnlyWrote(before, [paidBack(2592, 'terminal_refund_owed')]);
  expect(before).not.toHaveProperty('sessionId');
});

it('part 5 row 2: the cash is returned and the card is owed, with no session anywhere', async () => {
  const { sale, row } = await reopened({ legs: [cash(100), card(2492)], methods: whole, noSession: true }, offTill), before = await original(row.id);
  await expectComplete(sale, F2('Bank terminal'));
  await expectDiscarded(sale, row, [returned(100), owed(2492)]);
  await expectOnlyWrote(before, [paidBack(100, 'cash_returned'), paidBack(2492, 'terminal_refund_owed')]);
});

it('part 5 row 3: session B is open now, and its drawer and takings stay the same', async () => {
  await openB();
  const { sale, row } = await reopened({ legs: [cash(100), card(2492)], methods: whole, noSession: true }, onSession('session-b')), before = await original(row.id);
  const figures = (order: PosOrder) => {
    const orders = [order, { ...before, id: 'sale-in-b', sessionId: 'session-b' }];
    return { takings: { ...takingsByMethod(orders, 'session-b') }, terms: deriveDrawerTerms({ session: { id: 'session-b', countedFloatMinor: 1000 }, movements: [],
      ledgerRowsBySession: paymentLedgerRows(orders), owedRows: terminalRefundsOwedRows(orders) }) };
  };
  const wasB = figures(before);
  expect(wasB).toMatchObject({ takings: { cash: { amountMinor: 100, count: 1 } }, terms: { expected: { cash: 1100, external: 2492 }, terminalRefundsOwed: { count: 0 } } });
  const after = await expectDiscarded(sale, row, [returned(100), owed(2492)]);
  await expectOnlyWrote(before, [paidBack(100, 'cash_returned'), paidBack(2492, 'terminal_refund_owed')]);
  expect(figures(after)).toEqual(wasB);
});

it.each([
  { row: 4, name: 'a payment of session A, none open', legs: () => [card(2592)], noSession: false, open: undefined },
  { row: 5, name: 'a payment of session A, B open', legs: () => [card(2592)], noSession: false, open: 'session-b' },
  { row: 6, name: 'a payment of session A, closed in the store', legs: () => [card(2592)], noSession: false, open: sessionId },
  { row: 7, name: 'one payment without a session, one of A, none open', legs: () => [card(1000), inA(card(1592))], noSession: true, open: undefined },
  { row: 7, name: 'the payment of A first, none open', legs: () => [inA(card(1000)), card(1592)], noSession: true, open: undefined },
  { row: 7, name: 'one payment without a session, one of A, B open', legs: () => [card(1000), inA(card(1592))], noSession: true, open: 'session-b' },
])('part 5 row $row: $name: the discard is refused and nothing is written', async ({ row: number, legs, noSession, open }) => {
  await openB();
  const { sale, row } = await reopened({ legs: legs(), methods: whole, noSession }, open ? onSession(open) : offTill);
  if (number === 6) await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  const before = await original(row.id), live = sale.current.order;
  await discard(sale, F3);
  await expectUntouched(before, sale, live);
});

it('part 5 row 8: one payment without a session, one of A, A open: both are recorded', async () => {
  const { sale, row } = await reopened({ legs: [card(1000), inA(card(1592))], methods: whole, noSession: true }), before = await original(row.id);
  await expectDiscarded(sale, row, [owed(1000), owed(1592)]);
  await expectOnlyWrote(before, [paidBack(1000, 'terminal_refund_owed'), paidBack(1592, 'terminal_refund_owed')]);
});

it('part 5 row 9: a second screen with the same copy is told it is done, and nothing is recorded again', async () => {
  const { sale, row, draft } = await reopened({ legs: [card(2592)], methods: whole, noSession: true }, offTill);
  await writeOrderDraft(db.order_drafts, draft);
  const other = await resume(row.id, whole, offTill);
  await expectDiscarded(sale, row, [owed(2592)]);
  const recorded = await original(row.id);
  await discard(other, DISCARD_PAY_BACK_DONE);
  expect(await original(row.id)).toStrictEqual(recorded);
  await expectRecorded(row, [owed(2592)]);
});

it('part 5, order of the refusals: a closed session A is named before a pay-back that is already recorded, as today', async () => {
  const { sale, row, draft } = await reopened({ legs: [card(2592)], methods: whole });
  await writeOrderDraft(db.order_drafts, draft);
  const other = await resume(row.id, whole);
  await expectDiscarded(sale, row, [owed(2592)]);
  await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  const recorded = await original(row.id), live = other.current.order;
  await discard(other, F3);
  await expectUntouched(recorded, other, live);
});

it.each([{ row: 10, open: undefined }, { row: 12, open: 'session-b' }])('part 5 row $row: a reader hold without a session is cancelled (open now: $open), then cash finishes the sale', async ({ open }) => {
  await openB();
  const { sale, row } = await reopened({ legs: [reader(2592)], noSession: true }, open ? onSession(open) : offTill), before = await original(row.id);
  await expectComplete(sale, F1);
  expect(await cancel(sale, row)).toEqual({ result: { outcome: 'cancelled' }, asked: 1 });
  await expectOnlyWrote(before, [{ amountMinor: 0, holdCancelledMinor: 2592, holdEndReason: 'cancelled' }]);
  await act(async () => { await sale.current.startTender('cash'); });
  act(() => { expect(sale.current.addTender({ method: 'cash', amountMinor: 2310 })).not.toBeNull(); });
  await expectFinished(sale, row, [['cash', 2310, 0, undefined]]);
  const [order] = await db.pos_orders.find({ selector: { id: { $ne: row.id } } }).exec();
  expect(order.sessionId).toBe(open);
});

it('part 5 row 11: the reader payment was already taken, so the discard records it as owed', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)], noSession: true }, offTill), before = await original(row.id);
  await cancelAnswers(sale, row, 'already_captured');
  await expectComplete(sale, CAPTURED);
  await expectDiscarded(sale, row, [owed(2592)]);
  await expectOnlyWrote(before, [paidBack(2592, 'terminal_refund_owed')]);
});

it.each([
  { row: 13, code: codes[0], noSession: false, open: undefined, error: REOPEN_SESSION_CLOSED },
  { row: 16, code: 'unknown_variant', noSession: true, open: undefined, error: HOLD_CANCEL_NOT_SAVED },
  { row: 16, code: 'unknown_variant', noSession: true, open: 'session-b', error: REOPEN_SESSION_CLOSED },
])('part 5 row $row ($code, open now: $open): the cancel is refused before the provider is asked', async ({ code, noSession, open, error }) => {
  await openB();
  const { sale, row } = await reopened({ legs: [reader(2592)], code, noSession }, open ? onSession(open) : offTill), before = await original(row.id), live = sale.current.order;
  expect(await cancel(sale, row)).toEqual({ result: { outcome: 'refused', error }, asked: 0 });
  await expectUntouched(before, sale, live);
});

it('part 5 row 14: a reader hold the provider does not know is released', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)], noSession: true }, offTill), before = await original(row.id);
  await cancelAnswers(sale, row, 'unknown_payment');
  await act(async () => { expect(await sale.current.releaseReopenedHold({ legId: row.payments[0].id })).toEqual({ outcome: 'cancelled' }); });
  await expectOnlyWrote(before, [{ amountMinor: 0, holdCancelledMinor: 2592, holdEndReason: 'released' }]);
});

it.each([undefined, 'session-b'])('part 5 row 15: an unknown_variant sale without a session refuses as before (open now: %s)', async (open) => {
  await openB();
  const { sale, row } = await reopened({ legs: [card(2592)], code: 'unknown_variant', noSession: true }, open ? onSession(open) : offTill);
  const before = await original(row.id), live = sale.current.order;
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: 2592 });
  await discard(sale, REOPEN_SESSION_CLOSED);
  await expectUntouched(before, sale, live);
});

// Rule F: the session is asked again in the write.
it('part 5 rule F: session A closes while the provider cancels: nothing is written', async () => {
  const { sale, row } = await reopened({ legs: [reader(2592)] }), before = await original(row.id);
  const close = async () => (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  expect(await cancel(sale, row, close)).toEqual({ result: { outcome: 'refused', error: HOLD_CANCEL_NOT_SAVED }, asked: 1 });
  expect(await original(row.id)).toStrictEqual(before);
});

it.each(['discard', 'release'] as const)('part 5 rule F: the original joins session A just before the write of the %s: refused', async (way) => {
  const { sale, row } = await reopened({ legs: [way === 'discard' ? card(2592) : reader(2592)], methods: whole, noSession: true }, offTill);
  if (way === 'release') await cancelAnswers(sale, row, 'unknown_payment');
  const doc = (await db.pos_orders.findOne(row.id).exec())!, write = doc.incrementalModify.bind(doc);
  vi.spyOn(doc, 'incrementalModify').mockImplementation(async (change) => { await write((data) => ({ ...data, sessionId })); return write(change); });
  if (way === 'discard') await discard(sale, F3);
  else await act(async () => { expect(await sale.current.releaseReopenedHold({ legId: row.payments[0].id })).toEqual({ outcome: 'refused', error: HOLD_RELEASE_NOT_SAVED }); });
  expect(doc.incrementalModify).toHaveBeenCalled();
  const after = await original(row.id);
  expect(after.sessionId).toBe(sessionId);
  expect(after.payments).toStrictEqual(row.payments);
});

// Part 6: the register session of the refused order. "part 6 row N" is a row of that spec's combination table; the other finishes are in the other file.
// A sale that cash or a part refund can pay back is only offered the discard when its rounding can't be worked out again (`steps`).
const LATE = "The new total is €2.80 less than was paid. This sale was completed after its register session closed, so that session's Z report may not hold the payment. This sale can't be finished here. Ask a manager.";
const steps = (legs: Leg[]): Fixture => ({ legs, total: 2312, entry: -2, methods: cashSteps() }), split = (): Fixture => ({ legs: [cash(100), card(2492)], methods: whole });
const noRounding = { capabilities: { orderCreate: 12 } };
const closeA = (next?: 'B') => async () => {
  await (await db.register_sessions.findOne(sessionId).exec())!.patch({ status: 'closed' });
  if (next) await openB();
};
/** A closes with a closure that does not list the refused order, the start of B sweeps it, and it is late. */
async function sweepA() {
  await ensureRegister(db.register_sessions, 'web');
  const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: 0 } });
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', counted: 0, otherTenders: {}, movements: [], orders: [], session, softwareVersion: '1' });
  await openB();
  expect(await sweepOrphanStamps({ sessions: db.register_sessions, closures: db.closures, orders: db.pos_orders, registerId, register: db.register_sessions, storeKey: 'store' })).toHaveLength(1);
}
const everything = async () => ({ orders: (await db.pos_orders.find().exec()).map((doc) => doc.toMutableJSON()),
  drafts: (await db.order_drafts.find().exec()).map((doc) => doc.toMutableJSON()) });
/** `way` answers `sentence`; the refused order, the parked copy and the live sale stay exactly as they were, with no new order. */
async function expectNothingWritten(sale: Sale, sentence: string, way: () => Promise<unknown>) {
  await writeOrderDraft(db.order_drafts, sale.current.order);
  const before = await everything(), live = sale.current.order;
  expect([before.orders.length, before.drafts.length]).toEqual([1, 1]);
  await act(async () => { await way(); });
  expect(sale.current).toMatchObject({ error: sentence, saving: false });
  expect(sale.current.order).toBe(live);
  expect(await everything()).toStrictEqual(before);
}

it.each<{ row: number; name: string; config: () => Fixture; open?: string; sentence: string }>([
  { row: 1, name: 'late A, cash of A, B open', config: () => ({ ...steps([cash(2590)]), late: true, onStored: closeA('B') }), open: 'session-b', sentence: LATE },
  { row: 2, name: 'late A, a card with a part refund of A, B open', config: () => ({ ...steps([card(1000), cash(1590)]), late: true, onStored: closeA('B') }), open: 'session-b', sentence: LATE },
  { row: 3, name: 'late A, cash of A, none open', config: () => ({ ...steps([cash(2590)]), late: true, onStored: closeA() }), sentence: LATE },
  { row: 4, name: 'late A, payments without a session, B open', config: () => ({ ...split(), late: true, bare: true, onStored: closeA('B') }), open: 'session-b', sentence: LATE.replace('€2.80', '€2.82') },
  { row: 6, name: 'A swept late, cash of A, B open', config: () => ({ ...steps([cash(2590)]), onStored: sweepA }), open: 'session-b', sentence: LATE },
  { row: 7, name: 'A closed after the reopen, cash of A, B open', config: () => ({ ...steps([cash(2590)]), onParked: closeA('B') }), open: 'session-b', sentence: F3.replace('€2.82', '€2.80') },
  { row: 8, name: 'A closed after the reopen, cash without a session, B open', config: () => ({ ...steps([cash(2590)]), bare: true, onParked: closeA('B') }), open: 'session-b', sentence: F3.replace('€2.82', '€2.80') },
  { row: 12, name: 'unknown_variant, late A, cash of A, B open', config: () => ({ legs: [cash(2592)], code: 'unknown_variant', late: true, onStored: closeA('B') }), open: 'session-b', sentence: REOPEN_SESSION_CLOSED },
  { row: 12, name: 'unknown_variant, late A, cash without a session, A open', config: () => ({ legs: [cash(2592)], code: 'unknown_variant', late: true, bare: true }), open: sessionId, sentence: REOPEN_SESSION_CLOSED },
])('part 6 row $row: discard: $name: refused and nothing is written', async ({ config, open, sentence }) => {
  const { sale } = await reopened(config(), { ...noRounding, ...(open ? onSession(open) : offTill) });
  expect(sale.current.discardPayBack()).toMatchObject({ cuts: expect.anything() });
  await expectNothingWritten(sale, sentence, async () => { expect(await sale.current.discardAndPayBack()).toBe(sentence); });
});

it('part 6 row 6: finish: A swept late, cash of A, B open: refused and nothing is written', async () => {
  const { sale, row } = await reopened({ legs: [cash(2592)], onStored: sweepA }, onSession('session-b')), late = await original(row.id);
  expect(late.lateSessionId).toBe(sessionId);
  expect(late).not.toHaveProperty('sessionId');
  await expectNothingWritten(sale, LATE.replace('€2.80', '€2.82'), () => sale.current.complete());
});

it.each<{ row: number; name: string; config: () => Fixture; open?: string; back: [number, 'cash_returned' | 'terminal_refund_owed'][] }>([
  { row: 5, name: 'late A, cash of A, A open', config: () => ({ ...steps([cash(2590)]), late: true }), back: [[2590, 'cash_returned']] },
  { row: 9, name: 'payments without a session on a sale of A, A open', config: () => ({ ...split(), bare: true }), back: [[100, 'cash_returned'], [2492, 'terminal_refund_owed']] },
  { row: 10, name: 'no session at all, B open', config: () => ({ ...split(), noSession: true, onStored: openB }), open: 'session-b', back: [[100, 'cash_returned'], [2492, 'terminal_refund_owed']] },
  { row: 11, name: 'unknown_variant of A, cash without a session, A open', config: () => ({ legs: [cash(2592)], code: 'unknown_variant', bare: true }), back: [[2592, 'cash_returned']] },
])('part 6 row $row: discard: $name: recorded', async ({ config, open = sessionId, back }) => {
  const { sale, row } = await reopened(config(), { ...noRounding, ...onSession(open) }), before = await original(row.id);
  await expectDiscarded(sale, row, back.map(([minor, kind]) => (kind === 'cash_returned' ? returned : owed)(minor)));
  await expectOnlyWrote(before, back.map(([minor, kind]) => paidBack(minor, kind)));
});

it('part 6 row 13: discard: not offered when the price was kept', async () => {
  const { sale } = await reopened({ legs: [cash(2592)], total: 2592, bare: true, onParked: closeA('B') }, onSession('session-b'));
  expect(sale.current.discardPayBack()).toBeNull();
  await expectNothingWritten(sale, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, () => sale.current.discardAndPayBack());
});

// FINISHED-ELSEWHERE-MONEY-OUT: S, another copy of the refused sale, is stored as finished and has settled its money. "OUT row N" is a row of
// that spec's combination table; the rows about the screens are in components' discard-pay-back.test.tsx.
/** Stores S. */
const finishElsewhere = (row: PosOrder) => act(async () => {
  const { error: _error, ...sent } = row;
  await db.pos_orders.insert({ ...sent, id: uuidv7(), commandId: uuidv7(), saleId: row.id, syncStatus: 'pending' });
  await new Promise((resolve) => setTimeout(resolve, 20));
});
const cheaper = (): Fixture => ({ legs: [card(2592)], methods: whole }), gone = (): Fixture => ({ legs: [cash(2592)], code: 'unknown_variant' });
async function finishedCopy(config: Fixture) {
  const copy = await reopened(config);
  expect(copy.sale.current).toMatchObject({ finishedElsewhere: null, discardPayBack: expect.any(Function) });
  expect(copy.sale.current.discardPayBack()).toMatchObject({ totalMinor: 2592 });
  await finishElsewhere(copy.row);
  expect(copy.sale.current.finishedElsewhere).toBe(SALE_FINISHED_ELSEWHERE_OPEN);
  return copy;
}
const closeAnswers = (sale: Sale, sentence: string) => act(() => { expect(sale.current.closeSale()).toBe(sentence); });

it('OUT row 3 cheaper, a card without part refunds, S stored: no discard is offered', async () => {
  const { sale } = await finishedCopy(cheaper());
  expect(sale.current.discardPayBack()).toBeNull();
});

it('OUT row 4 the same without S: the discard is offered and closing asks for it', async () => {
  const { sale } = await reopened(cheaper());
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: 2592 });
  closeAnswers(sale, REOPEN_DISCARD_PAY_BACK);
});

it('OUT row 6 cheaper, S stored: closing answers that the sale was finished', async () => {
  const { sale } = await finishedCopy(cheaper());
  closeAnswers(sale, SALE_FINISHED_ELSEWHERE_OPEN);
});

it('OUT row 7 gone, S stored: no discard; closing and completing answer that the sale was finished', async () => {
  const { sale } = await finishedCopy(gone()), before = await everything(), live = sale.current.order;
  expect.soft(sale.current.discardPayBack()).toBeNull();
  act(() => { expect.soft(sale.current.closeSale()).toBe(SALE_FINISHED_ELSEWHERE_OPEN); });
  await act(async () => { await sale.current.complete(); });
  expect(sale.current).toMatchObject({ error: SALE_FINISHED_ELSEWHERE_OPEN, saving: false });
  expect(sale.current.order).toBe(live);
  expect(await everything()).toStrictEqual(before);
});

it('OUT row 8 gone without S: the discard, and today\'s answers', async () => {
  const { sale } = await reopened(gone());
  expect(sale.current.discardPayBack()).toMatchObject({ totalMinor: 2592 });
  closeAnswers(sale, REOPEN_DISCARD_PAY_BACK);
  await expectComplete(sale, REOPEN_LINE_UNAVAILABLE_DISCARD);
});

it.each([['cheaper', cheaper], ['gone', gone]])('OUT row 9 %s, S stored: after the refused close, park and resume clear the copy', async (_name, config) => {
  const { sale, row } = await finishedCopy(config()), { orders } = await everything();
  expect(orders).toHaveLength(2);
  act(() => { expect.soft(sale.current.closeSale()).toBe(SALE_FINISHED_ELSEWHERE_OPEN); });
  await act(async () => { expect(await sale.current.park()).toBeNull(); });
  expect((await everything()).drafts).toMatchObject([{ id: row.id }]);
  await act(async () => { expect(await sale.current.resume(row.id)).toBe(SALE_FINISHED_ELSEWHERE); });
  expect(await everything()).toStrictEqual({ orders, drafts: [] });
  expect(sale.current.order).toMatchObject({ lineItems: [], payments: [] });
});

it('OUT row 10 cheaper, S stored: a discard called all the same is refused as done, and nothing is written', async () => {
  const { sale } = await finishedCopy(cheaper()), before = await everything(), live = sale.current.order;
  await discard(sale, DISCARD_PAY_BACK_DONE);
  expect(sale.current.order).toBe(live);
  expect(await everything()).toStrictEqual(before);
});
