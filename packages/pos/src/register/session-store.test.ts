// @vitest-environment node
// Ported from WCPOS `next` `3b5331b5c` `session-store.test.ts` (ADR-032 amendment 1). Money is
// minor units at exponent 2: WCPOS's '100' becomes 10000. Actors are string ids: 7 becomes '7'.
//
// Dropped:
//   - 're-queues a refused movement so the outbox will send it again': `retryMovement` is
//     outbox-only and moves to registers job c.
// Changed: the outbox's `sync_status` assertions are gone (no outbox on these collections), and
// so is the gate's refusal of a `sync_status: 'failed'` session, which only the outbox sets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderRefundWire } from '@tallyui/core';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft, sessionTakenLegs, stampDiscarded, writeOrderDraft } from '../order/order-drafts';
import type { Payment } from '../order/types';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { refundTaxOf } from '../refund/refund-tax';
import { closureDrawerLedger } from './closure-drawer-ledger';
import { deriveDrawerTerms, deriveExpected, paymentLedgerRows, terminalRefundsOwedRows } from './expected';
import { ensureRegister, readRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator, type RegisterSession } from './schemas';
import { serverClose as closeOnServer } from './server-close.test-helper';
import { takenOverSessions } from './taken-over-sessions';
import { writeOffLeg } from '../tender/cash-rounding';
import {
  backToSelling,
  closeSession,
  isKnownSessionStatus,
  openSession,
  recordMovement,
  RegisterMovementAmountError,
  RegisterMovementReasonError,
  RegisterMovementStrandedError,
  RegisterNeedsUpgradeError,
  RegisterOpeningCountBelowHeldError,
  RegisterSessionClosedError,
  RegisterSessionRequiredError,
  requireOpenSession,
  stampSession,
  startCounting,
  voidMovement,
  writeClosure,
  type CashMovementCollection,
  type ClosureCollection,
  type RegisterSessionCollection,
} from './session-store';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection; closures: ClosureCollection;
}>;
async function openDatabase(name: string) {
  db = await createRxDatabase({
    name,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    multiInstance: false,
  });
  await db.addCollections({
    register_sessions: registerSessionCreator(),
    cash_movements: { schema: cashMovementSchema },
    closures: { schema: closureSchema },
  });
}
beforeEach(() => openDatabase(`session${Math.random().toString(36).slice(2)}`));
afterEach(async () => {
  await db.remove();
});
const input = {
  registerId: 'register',
  expectedFloatMinor: 10000,
  countedFloatMinor: 10000,
  openedBy: '7',
  businessDay: { year: 2026, month: 9, day: 16 },
};

it.each([-1, 0.1, Number.MAX_SAFE_INTEGER + 1, NaN])('rejects invalid held cash %s without inserting', async (heldCashMinor) => {
  await expect(openSession(db.register_sessions, { ...input, countedFloatMinor: 1e16, held: { cashMinor: heldCashMinor, orderIds: ['local'] }, storeKey: 'store' }))
    .rejects.toBeInstanceOf(RegisterOpeningCountBelowHeldError);
  expect(await db.register_sessions.count().exec()).toBe(0);
});

describe('closure refunds (ADR-080 amendment 1)', () => {
  const refund = (id: string, sessionId: string, byMethod: Record<string, number>, status: PosRefund['status'] = 'applied'): PosRefund => {
    const createdAt = '2026-10-07T10:00:00.000Z';
    const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, 0);
    const envelope: PosRefund['envelope'] = {
      id: `command-${id}`, type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientRefundId: id, orderId: 'order', sessionId, registerId: 'register', createdAt,
        lines: [], shippingMinor: totalMinor, adjustmentMinor: 0, totalMinor, destination: 'cash', reason: 'Return' },
    };
    return { id, commandId: envelope.id, orderId: 'order', sessionId, registerId: 'register', envelope,
      status, result: { byMethod, totalMinor, refunds: [] }, createdAt, updatedAt: createdAt };
  };
  async function closedInput() {
    await ensureRegister(db.register_sessions, 'web');
    const doc = await openSession(db.register_sessions, input);
    const session = await closeSession(db.register_sessions, doc.id, { counted: { cash: 14000, external: 2600 }, closedBy: '7' });
    const order: PosOrder = {
      id: `order-${session.id}`, commandId: 'sale', sessionId: session.id,
      createdAt: '2026-10-07T09:00:00.000Z', updatedAt: '2026-10-07T09:00:00.000Z',
      currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 8000, discountMinor: 0,
      taxMinor: 0, totalMinor: 8000, customer: null, syncStatus: 'pending',
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      payments: [{ id: 'cash', method: 'cash', amountMinor: 5000 }, { id: 'card', method: 'external', amountMinor: 3000 }],
    };
    return { closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
      counted: 14000, otherTenders: { external: 2600 }, movements: [], orders: [order], softwareVersion: '1.0.0' };
  }
  const perpetualRefunds = async () => (await readRegister(db.register_sessions))?.stores.store?.registers?.register?.perpetual_refunds_total_minor;

  it('C1: an own-payment-only refund leaves closure tenders and register refund totals unchanged', async () => {
    const baseline = (await writeClosure(await closedInput())).toJSON();
    const args = await closedInput();
    const before = await perpetualRefunds();
    const closure = (await writeClosure({ ...args, refunds: [{ ...refund('own', args.session.id, {}), result: {
      byMethod: {}, ownPaymentMinor: 500, totalMinor: 500, refunds: [{ id: 'r', paymentId: 'p', totalMinor: 500, state: 'Settled' }],
    } }] })).toJSON();
    expect(closure.till_expected).toStrictEqual(baseline.till_expected);
    expect(closure.variance).toStrictEqual(baseline.variance);
    expect(closure.breakdowns.payment_methods).toStrictEqual(baseline.breakdowns.payment_methods);
    expect(closure.period_refunds_total_minor).toBe(0);
    expect(await perpetualRefunds()).toBe(before);
  });

  it('counts applied session refunds in every closure figure and the perpetual total', async () => {
    const baseline = await writeClosure(await closedInput());
    const args = await closedInput();
    const closure = await writeClosure({ ...args, refunds: [
      refund('cash-refund', args.session.id, { cash: 1000 }),
      refund('card-refund', args.session.id, { external: 400 }),
      refund('other-refund', 'other', { cash: 999 }),
      refund('pending-refund', args.session.id, { cash: 50 }, 'pending'),
    ] });
    expect(closure.toJSON().till_expected).toStrictEqual({ cash: baseline.till_expected.cash - 1000, external: baseline.till_expected.external - 400 });
    expect(closure.toJSON().variance).toStrictEqual({ cash: baseline.variance.cash + 1000, external: baseline.variance.external + 400 });
    expect(closure.period_refunds_total_minor).toBe(1400);
    expect(closure.toJSON().breakdowns.payment_methods).toStrictEqual({
      cash: { sales_minor: 5000, refunds_minor: 1000 }, external: { sales_minor: 3000, refunds_minor: 400 },
    });
    expect(closure.breakdowns.refund_count).toBe(2);
    expect(closure.toJSON().breakdowns.refund_ids).toStrictEqual(['cash-refund', 'card-refund']);
    expect(closure.toJSON().breakdowns.pending_refund_ids).toStrictEqual(['pending-refund']);
    expect(await perpetualRefunds()).toBe(1400);
    expect(closureDrawerLedger(closure.toJSON())).toMatchObject({ cashSalesMinor: 5000, cashRefundsMinor: 1000, lateCashRefundsMinor: 0, expectedMinor: closure.toJSON().till_expected.cash });
  });

  it('adds a payment method that has refunds but no sales', async () => {
    const args = await closedInput();
    const closure = await writeClosure({ ...args, refunds: [refund('voucher', args.session.id, { voucher: 300 })] });
    expect(closure.toJSON().breakdowns.payment_methods).toStrictEqual({ cash: { sales_minor: 5000, refunds_minor: 0 },
      external: { sales_minor: 3000, refunds_minor: 0 }, voucher: { sales_minor: 0, refunds_minor: 300 } });
    expect(closure.till_expected.voucher).toBe(-300);
  });

  it('keeps a __proto__ method id as an ordinary own key in the persisted payment methods', async () => {
    const args = await closedInput();
    const byMethod = JSON.parse('{"__proto__":300}') as Record<string, number>;
    const closure = await writeClosure({ ...args, refunds: [refund('proto', args.session.id, byMethod)] });
    const methods = closure.toJSON().breakdowns.payment_methods as Record<string, unknown>;
    expect(Object.hasOwn(methods, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(methods, '__proto__')?.value).toStrictEqual({ sales_minor: 0, refunds_minor: 300 });
    expect(Object.getPrototypeOf(methods)).toBe(Object.prototype);
  });

  it('keeps tillExpected authoritative while counting refund totals', async () => {
    const args = await closedInput();
    const tillExpected = { cash: 123, external: 456 };
    const closure = await writeClosure({ ...args, tillExpected, refunds: [refund('cash', args.session.id, { cash: 1000 })] });
    expect(closure.toJSON().till_expected).toStrictEqual(tillExpected);
    expect(closure.period_refunds_total_minor).toBe(1000);
    expect(closureDrawerLedger(closure.toJSON())).toBeNull();
  });

  it('omits refund id keys when no refunds argument is passed', async () => {
    const closure = await writeClosure(await closedInput());
    expect(closure.breakdowns).not.toHaveProperty('refund_ids');
    expect(closure.breakdowns).not.toHaveProperty('pending_refund_ids');
    expect(closure.period_refunds_total_minor).toBe(0);
  });

  it('includes empty refund id lists when refunds is empty', async () => {
    const closure = await writeClosure({ ...await closedInput(), refunds: [] });
    expect(closure.breakdowns.refund_ids).toStrictEqual([]);
    expect(closure.breakdowns.pending_refund_ids).toStrictEqual([]);
    expect(closure.period_refunds_total_minor).toBe(0);
  });

  it('returns the frozen closure on a repeat close without adding to perpetual refunds again', async () => {
    const args = await closedInput();
    const first = (await writeClosure({ ...args, refunds: [refund('first', args.session.id, { cash: 1000 })] })).toJSON();
    const second = await writeClosure({ ...args, refunds: [refund('second', args.session.id, { cash: 9000 })] });
    expect(second.toJSON()).toStrictEqual(first);
    expect(await perpetualRefunds()).toBe(1000);
  });
});
it('a cashier move on a session whose status this build does not know refuses with RegisterNeedsUpgradeError and leaves the row unchanged', async () => {
  const session = await db.register_sessions.insert({
    id: 'unknown-status', register_id: 'register', status: 'abandoned-by-till' as unknown as RegisterSession['status'],
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const before = await db.register_sessions.storageInstance.findDocumentsById([session.id], false);
  await expect(startCounting(db.register_sessions, session.id)).rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  await expect(backToSelling(db.register_sessions, session.id)).rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  await expect(closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } })).rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  const after = await db.register_sessions.storageInstance.findDocumentsById([session.id], false);
  const withoutRevisionMetadata = ({ _rev, _meta, ...data }: (typeof before)[number]) => data;
  expect(after.map(withoutRevisionMetadata)).toEqual(before.map(withoutRevisionMetadata));
  expect(after[0]?.status).toBe('abandoned-by-till');
});

it('stamping or recording cash on a session whose status this build does not know refuses with RegisterNeedsUpgradeError', async () => {
  const session = await db.register_sessions.insert({
    id: 'unknown-status', register_id: 'register', status: 'abandoned-by-till' as unknown as RegisterSession['status'],
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  await expect(stampSession({ id: 'order' } as PosOrder, session.id, db.register_sessions)).rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  await expect(recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7',
  })).rejects.toBeInstanceOf(RegisterNeedsUpgradeError);
  expect(await db.cash_movements.find().exec()).toHaveLength(0);
});

it.each(['abandoned', 'superseded'] as const)('G8 %s session refuses transitions, only abandoned refuses stamps and movements', async (status) => {
  const session = await db.register_sessions.insert({
    id: `${status}-session`, register_id: 'register', status,
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const before = await db.register_sessions.storageInstance.findDocumentsById([session.id], false);
  await expect(startCounting(db.register_sessions, session.id)).rejects.toThrow(`invalid_session_transition:${status}->counting`);
  await expect(closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } }))
    .rejects.toThrow(`invalid_session_transition:${status}->closed`);
  const stamp = stampSession({ id: 'order' } as PosOrder, session.id, db.register_sessions);
  if (status === 'abandoned') await expect(stamp).rejects.toBeInstanceOf(RegisterSessionClosedError);
  else await expect(stamp).resolves.toEqual({ id: 'order', sessionId: session.id });
  const movement = recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7',
  });
  if (status === 'abandoned') await expect(movement).rejects.toBeInstanceOf(RegisterSessionClosedError);
  else await expect(movement).resolves.toMatchObject({ session_id: session.id, type: 'paid_out', amountMinor: 700 });
  const after = await db.register_sessions.storageInstance.findDocumentsById([session.id], false);
  const withoutRevisionMetadata = ({ _rev, _meta, ...data }: (typeof before)[number]) => data;
  expect(after.map(withoutRevisionMetadata)).toEqual(before.map(withoutRevisionMetadata));
  expect(await db.cash_movements.find().exec()).toHaveLength(status === 'abandoned' ? 0 : 1);
});

it('G8b a complete sale stamped with a superseded session is in the taken-over entry', async () => {
  const session = await db.register_sessions.insert({
    id: 'superseded-session', register_id: 'register', status: 'superseded',
    opened_at_gmt: '2026-09-16T08:00:00.000Z', counted_float_minor: 10000,
  });
  const { pos_orders } = await db.addCollections({ pos_orders: posOrderCollection() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  await pos_orders.insert(await stampSession(finalizeOrder(builder.getSnapshot()), session.id, db.register_sessions));
  expect(takenOverSessions({ sessions: [session.toJSON()], orders: (await pos_orders.find().exec()).map((row) => row.toJSON()) }))
    .toEqual([{ sessionId: session.id, registerId: 'register', count: 1, totals: [{ currency: 'EUR', count: 1, totalMinor: 1200 }], markable: [] }]);
});

it('isKnownSessionStatus knows abandoned', () => {
  expect(isKnownSessionStatus('abandoned')).toBe(true);
});

it('opens pending and retains the pending transition through each local state', async () => {
  const doc = await openSession(db.register_sessions, input);
  expect(doc.toJSON()).toMatchObject({ status: 'open', counted_float_minor: 10000, opening_variance_minor: 0 });
  await startCounting(db.register_sessions, doc.id);
  expect(doc.getLatest().toJSON()).toMatchObject({ status: 'counting', pending_status: 'counting' });
  await backToSelling(db.register_sessions, doc.id);
  expect(doc.getLatest().toJSON()).toMatchObject({ status: 'open', pending_status: 'open' });
  await startCounting(db.register_sessions, doc.id);
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 10500 } });
  expect(doc.getLatest().toJSON()).toMatchObject({
    status: 'closed',
    pending_status: 'closed',
    counted: { cash: 10500 },
  });
});
it('recordMovement refuses a reason the server would refuse, before writing', async () => {
  const session = await openSession(db.register_sessions, input);
  const reads = vi.spyOn(db.register_sessions.storageInstance, 'findDocumentsById');
  for (const reason of ['', '   ', 'x'.repeat(501)]) {
    await expect(recordMovement(db.register_sessions, db.cash_movements, db.closures, {
      sessionId: session.id, type: 'paid_out', amountMinor: 700, reason, actor: '7',
    })).rejects.toThrow(RegisterMovementReasonError);
    expect(await db.cash_movements.find().exec()).toHaveLength(0);
  }
  expect(reads).not.toHaveBeenCalled();
  reads.mockRestore();
  for (const reason of ['  ok  ', 'x'.repeat(500)]) {
    const row = await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
      sessionId: session.id, type: 'paid_out', amountMinor: 700, reason, actor: '7',
    });
    expect(row.reason).toBe(reason.trim());
  }
  expect(await db.cash_movements.find().exec()).toHaveLength(2);
});

it('void inserts a write-once reversal and marks its target', async () => {
  const session = await openSession(db.register_sessions, input);
  const row = await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id,
    type: 'paid_out',
    amountMinor: 700,
    reason: 'Milk',
    actor: '7',
  });
  const [reversal, concurrent] = await Promise.all([
    voidMovement(db.register_sessions, db.cash_movements, row.id, '7'),
    voidMovement(db.register_sessions, db.cash_movements, row.id, '7'),
  ]);
  expect(concurrent.id).toBe(reversal.id);
  const repeated = await voidMovement(db.register_sessions, db.cash_movements, row.id, '7');
  expect(reversal.toJSON()).toMatchObject({ type: 'void', voids: row.id, amountMinor: 700 });
  expect(repeated.id).toBe(reversal.id);
  expect(await db.cash_movements.count().exec()).toBe(2);
  expect(row.getLatest().voided_by).toBe(reversal.id);
});

it("a written closure's drawer ledger adds up with a voided movement (item 31)", async () => {
  await ensureRegister(db.register_sessions, 'web');
  const session = await openSession(db.register_sessions, input);
  await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id, type: 'paid_in', amountMinor: 700, reason: 'Change', actor: '7',
  });
  await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id, type: 'paid_out', amountMinor: 300, reason: 'Milk', actor: '7',
  });
  const stamps = await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId: session.id, type: 'paid_out', amountMinor: 200, reason: 'Stamps', actor: '7',
  });
  await voidMovement(db.register_sessions, db.cash_movements, stamps.id, '7');
  const counted = 10400;
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted }, closedBy: '7' });
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted, otherTenders: {},
    movements: (await db.cash_movements.find().exec()).map((row) => row.toJSON()), orders: [], softwareVersion: '1.0.0',
  });
  const ledger = closureDrawerLedger(closure.toJSON());
  expect(ledger).toMatchObject({ paidInMinor: 700, paidOutMinor: 300, cashSalesMinor: 0, expectedMinor: closure.toJSON().till_expected.cash });
  expect(ledger!.floatMinor + 700 - 300).toBe(closure.toJSON().till_expected.cash);
});

it('gates counting and missing sessions, and expires the expected snapshot before money actions', async () => {
  expect(await requireOpenSession(undefined, null, false)).toBeNull();
  await expect(requireOpenSession(db.register_sessions, 'register', true)).rejects.toMatchObject({
    name: 'RegisterSessionRequiredError',
  });
  const row = await openSession(db.register_sessions, input);
  await row.incrementalPatch({ server_expected: { cash: 10000 }, server_sales_count: 2 });
  expect(await requireOpenSession(db.register_sessions, 'register', true)).toBe(row.id);
  expect(row.getLatest().server_expected).toBeNull();
  await startCounting(db.register_sessions, row.id);
  await expect(requireOpenSession(db.register_sessions, 'register', true)).rejects.toMatchObject({
    name: 'RegisterSessionRequiredError',
  });
  // TallyUI: a closed session takes no more sales either.
  await closeSession(db.register_sessions, row.id, { counted: { cash: 10000 } });
  await expect(requireOpenSession(db.register_sessions, 'register', true)).rejects.toMatchObject({
    name: 'RegisterSessionRequiredError',
  });
});

// Revert: remove business_day from openSession's inserted row.
it('stamps the supplied store day rather than the device UTC day', async () => {
  const row = await openSession(db.register_sessions, input);
  expect(row.toJSON()).toMatchObject({ business_day: '2026-09-16' });
});

// Revert: close a legacy overnight session without stamping its opening store day.
it('derives the opening business day when closing a legacy session', async () => {
  const doc = await openSession(db.register_sessions, input);
  await doc.incrementalModify((value) => {
    delete value.business_day;
    return { ...value, opened_at_gmt: '2026-09-17T02:00:00Z' };
  });
  await closeSession(db.register_sessions, doc.id, {
    counted: { cash: 10000 },
    ...{ timezone: 'America/Los_Angeles' },
  });
  expect(doc.getLatest().business_day).toBe('2026-09-16');
});

// TallyUI: WCPOS's `date-fns` became `Intl`; east of UTC, 23:30 UTC is already the next day.
it('derives the next local day east of UTC when closing a legacy session', async () => {
  const doc = await openSession(db.register_sessions, input);
  await doc.incrementalModify((value) => {
    delete value.business_day;
    return { ...value, opened_at_gmt: '2026-09-16T23:30:00Z' };
  });
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 10000 }, timezone: 'Asia/Tokyo' });
  expect(doc.getLatest().business_day).toBe('2026-09-17');
});

// TallyUI (#123 review, F1): a closed session is final. Revert: drop the guard in transition().
it('refuses to reopen or recount a closed session, and a repeat close changes nothing', async () => {
  const doc = await openSession(db.register_sessions, input);
  await expect(backToSelling(db.register_sessions, doc.id)).rejects.toThrow('invalid_session_transition:open->open');
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 10500 }, closedBy: '7' });
  await expect(backToSelling(db.register_sessions, doc.id)).rejects.toBeInstanceOf(RegisterSessionClosedError);
  await expect(startCounting(db.register_sessions, doc.id)).rejects.toBeInstanceOf(RegisterSessionClosedError);
  await new Promise((resolve) => setTimeout(resolve, 5)); // a later close would stamp a later time
  const again = await closeSession(db.register_sessions, doc.id, { counted: { cash: 1 }, closedBy: '8' });
  expect(again.toJSON()).toEqual(closed.toJSON());
  expect(doc.getLatest().toJSON()).toMatchObject({
    counted: { cash: 10500 }, closed_by: '7', closed_at_gmt: closed.closed_at_gmt,
  });
});

// TallyUI (approved-by): the manager's approval is written in the closing write and reaches the
// Z. Revert: drop `approved_by` from closeSession's write.
it('writes approvedBy in the close, and the Z carries it as breakdowns.approved_by', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, closedBy: '7', approvedBy: 'mgr-1' });
  expect(closed.approved_by).toBe('mgr-1');
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 9000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  expect(closure.breakdowns.approved_by).toBe('mgr-1');
});

it('stores the first close approval on the session without putting it on the Z', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, {
    counted: { cash: 9000 }, closedBy: '7', approvedBy: 'mgr-1', approval: 'proof-1',
  });
  expect(closed.approver_token).toBe('proof-1');
  expect(closed.approved_by).toBe('mgr-1');
  const again = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, approval: 'proof-2' });
  expect(again.approver_token).toBe('proof-1');
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 9000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  expect(JSON.stringify(closure.toJSON())).not.toContain('proof-1');
});

it('closeSession writes the note with the count', async () => {
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, note: 'Float short' });
  expect(closed.toJSON()).toMatchObject({ status: 'closed', counted: { cash: 9000 }, count_note: 'Float short' });
});

it('a blank note is stored as null', async () => {
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, note: '   ' });
  expect(closed.count_note).toBeNull();
});

it('closeSession stores the note trimmed', async () => {
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, note: '  short by 5  ' });
  expect(closed.count_note).toBe('short by 5');
});

it("a repeat close keeps the first close's note", async () => {
  const doc = await openSession(db.register_sessions, input);
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, note: 'First' });
  const again = await closeSession(db.register_sessions, doc.id, { counted: { cash: 1 }, note: 'Second' });
  expect(again.count_note).toBe('First');
  expect((await db.register_sessions.findOne(doc.id).exec())?.count_note).toBe('First');
});

it('writeClosure freezes a non-blank count_note as breakdowns.variance_note, and omits it when blank', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const close = async (note?: string) => {
    const doc = await openSession(db.register_sessions, input);
    return closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, note });
  };
  const freeze = async (session: RegisterSession) => writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 9000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  expect((await freeze(await close('Float short'))).breakdowns.variance_note).toBe('Float short');
  // closeSession already nulls a blank note; patch the local-only row so writeClosure's own trim is what runs.
  const blank = await (await close()).incrementalPatch({ count_note: '  ' });
  expect(blank.count_note).toBe('  ');
  expect((await freeze(blank)).breakdowns).not.toHaveProperty('variance_note');
});

it('a session opened after the upgrade stores count_note null', async () => {
  const doc = await openSession(db.register_sessions, input);
  expect(doc.toJSON()).toHaveProperty('count_note', null);
  expect((await db.register_sessions.findOne(doc.id).exec())?.toJSON()).toHaveProperty('count_note', null);
});

it('leaves approver_token null when the close has no approval', async () => {
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 } });
  expect(closed.approver_token).toBeNull();
});

it.each(['pending', 'discarded', 'different sale', 'finalized'])('counts refused cash once with a %s draft', async (state) => {
  await ensureRegister(db.register_sessions, 'web');
  const session = await openSession(db.register_sessions, input);
  const { pos_orders, order_drafts } = await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
  const orders: PosOrder[] = [100, 200, 400].map((amountMinor, i) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: amountMinor, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor });
    return { ...finalizeOrder(builder.getSnapshot()), sessionId: session.id,
      syncStatus: i === 0 ? 'applied' : 'rejected', ...(i === 2 ? { error: { code: 'coupon_invalid', message: 'Refused' } } : {}) };
  });
  await pos_orders.bulkInsert(orders);
  await reopenRefusedOrder(orders[2].id, { orders: pos_orders, drafts: order_drafts, sessions: db.register_sessions, taxContext });
  const parked = (await order_drafts.findOne(orders[2].id).exec())!;
  if (state === 'finalized') {
    const restored = restoreOrderDraft(JSON.parse(parked.data), { currency: 'EUR', taxContext });
    await pos_orders.insert({ ...finalizeOrder(restored.getSnapshot()), sessionId: session.id });
  } else if (state === 'different sale') {
    await pos_orders.insert({ ...orders[2], id: 'different', saleId: 'another-sale', syncStatus: 'applied' });
  }
  if (state !== 'pending') await parked.remove();
  const stored = (await pos_orders.find().exec()).map((row) => row.toJSON() as PosOrder);
  expect(stored.find((order) => order.id === orders[2].id)!.reopenedAt).toBeDefined();
  const salesMinor = state === 'different sale' ? 1100 : 700;
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 + salesMinor } });
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000 + salesMinor,
    otherTenders: {}, movements: [], orders: stored, softwareVersion: '1.0.0',
  });
  expect(closure.expected).toEqual({ cash: 10000 + salesMinor });
  expect(closure.breakdowns.payment_methods).toEqual({ cash: { sales_minor: salesMinor, refunds_minor: 0 } });
  expect(closure.period_sales_total_minor).toBe(salesMinor);
  expect(closure.order_ids).toEqual(stored.filter((order) => state !== 'finalized' || order.id !== orders[2].id).map((order) => order.id));
});

it.each(['parked', 'live'])('RO1: a reopened refused sale counts its new leg once on the Z (%s)', async (mode) => {
  await ensureRegister(db.register_sessions, 'web');
  const session = await openSession(db.register_sessions, input);
  const { pos_orders, order_drafts } = await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1000, sessionId: session.id });
  const refused: PosOrder = { ...finalizeOrder(builder.getSnapshot()), sessionId: session.id,
    syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'Refused' } };
  expect(refused.saleId).not.toBe(refused.id);
  await pos_orders.insert(refused);
  await reopenRefusedOrder(refused.id, { orders: pos_orders, drafts: order_drafts, sessions: db.register_sessions, taxContext });
  const draft = (await order_drafts.findOne(refused.id).exec())!;
  const restored = restoreOrderDraft(JSON.parse(draft.data), { currency: 'EUR', taxContext });
  restored.addLine({ productId: 'hat', name: 'Hat', unitPrice: { amount: 600, currency: 'EUR' } });
  restored.addPayment({ method: 'cash', amountMinor: 600, sessionId: session.id });
  const snapshot = restored.getSnapshot();
  if (mode === 'parked') await writeOrderDraft(order_drafts, snapshot);

  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 11600 } });
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 11600,
    otherTenders: {}, movements: [], softwareVersion: '1.0.0',
    orders: (await pos_orders.find().exec()).map((row) => row.toJSON() as PosOrder),
    drafts: (await order_drafts.find().exec()).map((row) => row.toJSON()),
    ...(mode === 'live' && { liveSaleId: snapshot.id, liveLegs: sessionTakenLegs(snapshot.payments) }),
  });
  expect(closure.expected).toEqual({ cash: 11600 });
  expect(closure.period_sales_total_minor).toBe(1600);
});

// Without an approver the session's `approved_by` stays unset (the schema has no default), and
// the Z's is null.
it('leaves approved_by unset on a close without approvedBy', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const doc = await openSession(db.register_sessions, input);
  const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 10000 }, closedBy: '7' });
  expect(closed.toJSON().approved_by).toBeUndefined();
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  expect(closure.breakdowns.approved_by).toBeNull();
});

// A repeat close keeps the first close's approver, as it keeps its count, time and actor.
// Revert: let a repeat close patch `approved_by`.
it('never overwrites approved_by on a repeat close', async () => {
  const doc = await openSession(db.register_sessions, input);
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, closedBy: '7', approvedBy: 'mgr-1' });
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, closedBy: '8', approvedBy: 'mgr-2' });
  expect(doc.getLatest().approved_by).toBe('mgr-1');
  await closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, closedBy: '8' });
  expect((await db.register_sessions.findOne(doc.id).exec())?.approved_by).toBe('mgr-1');
});

// #168 review: two concurrent closes with different approvers. `transition`'s guard runs again
// inside `incrementalModify`, so exactly one approver is stored and both calls return it.
it('stores one approver when two closes race, and both return it', async () => {
  const doc = await openSession(db.register_sessions, input);
  await startCounting(db.register_sessions, doc.id);
  const results = await Promise.all([
    closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, approvedBy: 'mgr-1' }),
    closeSession(db.register_sessions, doc.id, { counted: { cash: 9000 }, approvedBy: 'mgr-2' }),
  ]);
  const stored = (await db.register_sessions.findOne(doc.id).exec())?.approved_by;
  expect(['mgr-1', 'mgr-2']).toContain(stored);
  expect(results.map((row) => row.approved_by)).toEqual([stored, stored]);
});

it('recordMovement refuses an amount the server would refuse, before writing', async () => {
  const session = await openSession(db.register_sessions, input);
  for (const [type, amountMinor] of [
    ['paid_in', 0], ['paid_out', -300], ['paid_in', 1.5], ['no_sale', 100],
  ] as const) {
    await expect(recordMovement(db.register_sessions, db.cash_movements, db.closures, {
      sessionId: session.id, type, amountMinor, reason: 'Test', actor: '7',
    })).rejects.toBeInstanceOf(RegisterMovementAmountError);
  }
  expect(await db.cash_movements.count().exec()).toBe(0);
  for (const [type, amountMinor] of [
    ['paid_in', 700], ['paid_out', 300], ['no_sale', 0],
  ] as const) {
    const row = await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
      sessionId: session.id, type, amountMinor, reason: 'Test', actor: '7',
    });
    expect(row.toJSON()).toMatchObject({ type, amountMinor });
  }
  expect(await db.cash_movements.count().exec()).toBe(3);
});

// TallyUI (#123 review, F2): movements check their session. Revert: drop the session check.
it('refuses movements on a closed or missing session, and voids on a closed one', async () => {
  const session = await openSession(db.register_sessions, input);
  const move = (sessionId: string) =>
    recordMovement(db.register_sessions, db.cash_movements, db.closures, {
      sessionId, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7',
    });
  const row = await move(session.id);
  await expect(move('missing')).rejects.toBeInstanceOf(RegisterSessionRequiredError);
  await startCounting(db.register_sessions, session.id);
  await move(session.id); // counting still takes movements
  await closeSession(db.register_sessions, session.id, { counted: { cash: 8600 } });
  await expect(move(session.id)).rejects.toBeInstanceOf(RegisterSessionClosedError);
  await expect(voidMovement(db.register_sessions, db.cash_movements, row.id, '7')).rejects.toBeInstanceOf(
    RegisterSessionClosedError,
  );
  expect(await db.cash_movements.count().exec()).toBe(2);
  expect(row.getLatest().voided_by).toBeFalsy();
});

// TallyUI (registers job c review, F1): stampSession is the call that sets sessionId. Revert:
// make stampSession accept a closed session.
it('stampSession stamps an unstamped order on an open or counting session, refuses a closed, missing, or already-differently-stamped one, and never touches the envelope', async () => {
  const session = await openSession(db.register_sessions, input);
  const build = () => {
    let n = 0;
    const newId = () => `00000000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 500, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 500 });
    return finalizeOrder(builder.getSnapshot(), { now: new Date('2026-09-23T12:00:00.000Z'), newId });
  };
  const stamped = await stampSession(build(), session.id, db.register_sessions);
  expect(stamped.sessionId).toBe(session.id);
  expect(JSON.stringify(toOrderCreateEnvelope(stamped, 'device-1')))
    .toBe(JSON.stringify(toOrderCreateEnvelope(build(), 'device-1')));
  // Stamping the same id again is fine; a different one is refused as a re-stamp.
  expect((await stampSession(stamped, session.id, db.register_sessions)).sessionId).toBe(session.id);
  await expect(stampSession(stamped, 'other-session', db.register_sessions)).rejects.toThrow('session_already_stamped');

  await startCounting(db.register_sessions, session.id);
  expect((await stampSession(build(), session.id, db.register_sessions)).sessionId).toBe(session.id);

  await expect(stampSession(build(), 'missing', db.register_sessions)).rejects.toBeInstanceOf(RegisterSessionRequiredError);

  await closeSession(db.register_sessions, session.id, { counted: { cash: 500 } });
  await expect(stampSession(build(), session.id, db.register_sessions)).rejects.toBeInstanceOf(RegisterSessionClosedError);
});

// ADR-032 and docs/rxdb/query-cache-reads.md (the 2026-09-28 audit's MONEY rows): the live-session
// checks read storage by primary key. A status write that skips the cached `findOne(id)`, as a
// server sync (registers c2) would, can land while a cold read of the session is in flight, and
// RxDB 16.21.1's query cache then keeps the session as it was before the close. A restart leaves
// no session in RxDB's document cache, so the next read of it is cold.
async function restart() {
  const { name } = db;
  await db.close();
  await openDatabase(name);
}
const serverClose = (id: string) => closeOnServer(db.register_sessions, id);
/** Lands `write` during the next storage read by id: after storage answers, before the reader sees it. */
function duringNextReadById(write: () => Promise<void>) {
  const storage = db.register_sessions.storageInstance;
  const read = storage.findDocumentsById.bind(storage);
  let landed = false;
  storage.findDocumentsById = async (ids, withDeleted) => {
    storage.findDocumentsById = read;
    const found = await read(ids, withDeleted);
    await write();
    landed = true;
    return found;
  };
  return () => landed;
}
const paidOut = (sessionId: string) =>
  recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId, type: 'paid_out', amountMinor: 700, reason: 'Milk', actor: '7',
  });

// Revert: decide requireLiveSession on `sessions.findOne(id).exec()`.
it('refuses the next stamp after a close that skipped the cached read raced the first stamp', async () => {
  const { id } = await openSession(db.register_sessions, input);
  await restart();
  const raced = duringNextReadById(() => serverClose(id));
  await stampSession({ id: 'o1' } as PosOrder, id, db.register_sessions); // its read predates the close
  expect(raced()).toBe(true);
  await expect(stampSession({ id: 'o2' } as PosOrder, id, db.register_sessions)).rejects.toBeInstanceOf(
    RegisterSessionClosedError,
  );
});

// Revert: decide requireLiveSession and the re-read after the insert on `sessions.findOne(id).exec()`.
it('never records a movement as live on a session closed by a write that skipped the cached read', async () => {
  const { id } = await openSession(db.register_sessions, input);
  await restart();
  const raced = duringNextReadById(() => serverClose(id));
  // The check's read predates the close, the re-read sees it, and no closure row exists yet.
  await expect(paidOut(id)).rejects.toBeInstanceOf(RegisterMovementStrandedError);
  expect(raced()).toBe(true);
  await expect(paidOut(id)).rejects.toBeInstanceOf(RegisterSessionClosedError);
  expect(await db.cash_movements.count().exec()).toBe(1);
});

// Revert: decide the re-read after the insert on `sessions.findOne(id).exec()`.
it('keeps a movement stranded when that close lands during its insert, inside another cold findOne', async () => {
  const { id } = await openSession(db.register_sessions, input);
  await restart();
  let raced = () => false;
  const insert = db.cash_movements.insert.bind(db.cash_movements);
  db.cash_movements.insert = (async (doc: Parameters<typeof insert>[0]) => {
    const row = await insert(doc);
    db.cash_movements.insert = insert;
    raced = duringNextReadById(() => serverClose(id));
    await db.register_sessions.findOne(id).exec(); // another reader of the session, such as a screen
    return row;
  }) as typeof db.cash_movements.insert;
  await expect(paidOut(id)).rejects.toBeInstanceOf(RegisterMovementStrandedError);
  expect(raced()).toBe(true);
  expect(await db.cash_movements.count().exec()).toBe(1);
});

// ADR-032 (the #156 review): a void re-reads its session after its writes, as `recordMovement`
// does after its insert. Revert: drop voidMovement's re-read.
it('flags a void stranded when a close lands between its check and its writes, and keeps it off the frozen closure', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const { id } = await openSession(db.register_sessions, input);
  const [target, other] = [await paidOut(id), await paidOut(id)];
  // A void on a live session behaves as before.
  const live = await voidMovement(db.register_sessions, db.cash_movements, other.id, '7', db.closures);
  expect(live.toJSON()).toMatchObject({ type: 'void', voids: other.id });
  let frozen: unknown;
  const raced = duringNextReadById(async () => {
    await serverClose(id);
    const [session] = await db.register_sessions.storageInstance.findDocumentsById([id], false);
    frozen = (await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000, otherTenders: {},
      movements: await db.cash_movements.find().exec(), orders: [], softwareVersion: '1.0.0',
    })).toJSON();
  });
  const error = await voidMovement(db.register_sessions, db.cash_movements, target.id, '7', db.closures).catch((e: unknown) => e);
  expect(raced()).toBe(true);
  expect(error).toBeInstanceOf(RegisterMovementStrandedError);
  const reversal = (error as RegisterMovementStrandedError).id;
  // Kept, not deleted, and not on the closure, which is unchanged.
  expect((await db.cash_movements.findOne(reversal).exec())?.toJSON()).toMatchObject({ type: 'void', voids: target.id });
  expect([...(frozen as { movement_ids: string[] }).movement_ids].sort()).toEqual([target.id, other.id, live.id].sort());
  expect((await db.closures.findOne(id).exec())?.toJSON()).toEqual(frozen);
});

// register-screens-a (the #160 review's nit): readClosure reads the closure by primary key with
// `findDocumentsById([id], false)`, the same "a deleted document counts as missing" rule
// `readSession` documents above. A repeated Undo on an already-voided movement reuses the first
// reversal (its id, already counted by a real closure written after the reversal existed), so
// this closure's movement_ids genuinely lists it — proving the outcome turns on the delete, not on
// the reversal being absent from the closure for some other reason. Revert: pass `true` (include
// deleted) and this test fails, because the deleted closure would still be found and its stale
// movement_ids would wrongly count the reversal as delivered, returning it instead of throwing.
it('treats a deleted closure document as missing, not as a closure that already counted the void', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const { id } = await openSession(db.register_sessions, input);
  const target = await paidOut(id);
  // Voided while the session is still open: no closure check on this path, so the reversal is
  // minted for real before any closure exists.
  const reversal = await voidMovement(db.register_sessions, db.cash_movements, target.id, '7');
  await restart();
  let closureId = '';
  const raced = duringNextReadById(async () => {
    await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
    const [session] = await db.register_sessions.storageInstance.findDocumentsById([id], false);
    const closure = await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000,
      otherTenders: {}, movements: await db.cash_movements.find().exec(), orders: [], softwareVersion: '1.0.0',
    });
    closureId = closure.id;
    // The closure genuinely counted the reversal at write time...
    expect(closure.movement_ids).toContain(reversal.id);
    // ...but the row is purged (a retention sweep, a mis-click) before voidMovement re-reads it.
    await closure.remove();
  });
  // A repeated Undo on the same, already-voided movement: reuses `reversal.id` rather than minting
  // a new one, so no new write lands between the closure write above and the read below.
  const error = await voidMovement(db.register_sessions, db.cash_movements, target.id, '7', db.closures).catch(
    (e: unknown) => e,
  );
  expect(raced()).toBe(true);
  expect(error).toBeInstanceOf(RegisterMovementStrandedError);
  expect((error as RegisterMovementStrandedError).id).toBe(reversal.id);
  // Truly gone from storage, not merely filtered out of a live query.
  expect(await db.closures.storageInstance.findDocumentsById([closureId], true)).toHaveLength(1);
});

describe('openSession without storeKey is deprecated (#1068)', () => {
  /** A fresh session-store module, so its once-per-module warning flag starts unset. */
  const freshOpen = async () => {
    vi.resetModules();
    return (await import('./session-store')).openSession;
  };
  const prefix = '[@tallyui/pos] openSession without storeKey is deprecated';
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllEnvs();
  });

  it('K4: warns once per module instance, however many sessions open without one', async () => {
    const open = await freshOpen();
    await open(db.register_sessions, input);
    await open(db.register_sessions, { ...input, storeKey: null });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0]).startsWith(prefix)).toBe(true);
  });

  it('K5: does not warn when storeKey is passed', async () => {
    const open = await freshOpen();
    const doc = await open(db.register_sessions, { ...input, storeKey: 'store' });
    expect(doc.store_key).toBe('store');
    expect(warn).not.toHaveBeenCalled();
  });

  it('K6: does not warn in production, and still writes store_key null', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const open = await freshOpen();
    const doc = await open(db.register_sessions, input);
    expect(doc.store_key).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});

it('Z1 uses the stored inclusive fee mode for the closure tax rates', async () => {
  await ensureRegister(db.register_sessions, 'web');
  const session = await openSession(db.register_sessions, input);
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 250000,
    rounding: { granularity: 'per_rate_group_items', mode: 'half_up' } } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
  builder.addFee({ name: 'Charge', amountMinor: 1002, amountIncludesTax: true, taxClass: 'standard' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5, chargeTaxMode: true } });
  const counted = input.countedFloatMinor + order.totalMinor;
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted } });
  const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed,
    counted, otherTenders: {}, movements: [], orders: [{ ...order, sessionId: session.id }], softwareVersion: '1.0.0' });
  const rates = Object.values(closure.breakdowns.tax_rates as Record<string, { tax_minor: number; net_minor: number }>);
  expect(rates.reduce((sum, rate) => sum + rate.tax_minor, 0)).toBe(400);
  expect(rates.reduce((sum, rate) => sum + rate.net_minor, 0)).toBe(1602);
});

describe('store settlements on the Z', () => {
  function sale(sessionId: string, ratePpm: number): PosOrder {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => ratePpm } });
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 600, sessionId });
    builder.addPayment({ method: 'cash', amountMinor: 600, sessionId });
    return { ...finalizeOrder(builder.getSnapshot()), sessionId, syncStatus: 'applied' };
  }
  async function close(sessionId: string, counted: number, orders: PosOrder[]) {
    const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: counted } });
    return writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted,
      otherTenders: {}, movements: [], orders, softwareVersion: '1.0.0' });
  }

  function storedSale(sessionId: string, payments: PosOrder['payments']): PosOrder {
    const total = payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
    return { id: 'net', commandId: 'command-net', createdAt: '2026-09-16T10:00:00Z', updatedAt: '2026-09-16T10:00:00Z',
      sessionId, currency: 'EUR', pricesIncludeTax: false, customer: null, lines: [], subtotalMinor: total, discountMinor: 0,
      taxMinor: 0, totalMinor: total, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, syncStatus: 'applied', payments };
  }
  function storedTerms(id: string, orders: PosOrder[]) {
    return deriveDrawerTerms({ session: { id, countedFloatMinor: input.countedFloatMinor }, movements: [],
      ledgerRowsBySession: paymentLedgerRows(orders), owedRows: terminalRefundsOwedRows(orders) });
  }
  const owedLeg = { id: 'external', method: 'external', amountMinor: 700, paidBackMinor: 300, paidBackKind: 'terminal_refund_owed' } as const;

  it('G0: an ordinary sale freezes exactly the ordinary breakdowns', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [storedSale(id, [{ id: 'cash', method: 'cash', amountMinor: 1000 }])];
    expect(storedTerms(id, orders).terminalRefundsOwed).toEqual({ count: 0, amountMinor: 0 });
    const { breakdowns } = await close(id, 11000, orders);
    expect(breakdowns).not.toHaveProperty('terminal_refunds_owed');
    expect(Object.keys(breakdowns).sort()).toEqual(['approved_by', 'cashiers', 'held_payments', 'items_sold', 'left_out', 'movements', 'opened_by', 'opening_float',
      'payment_methods', 'refund_count', 'tax_rates', 'transaction_count']);
    expect(breakdowns).toEqual({ approved_by: null, cashiers: [], held_payments: [], items_sold: 0, left_out: { order_ids: [], payment_ids: [] }, movements: [], opened_by: '7',
      opening_float: { expected_minor: 10000, counted_minor: 10000, variance_minor: 0 }, payment_methods: { cash: { sales_minor: 1000, refunds_minor: 0 } },
      refund_count: 0, tax_rates: {}, transaction_count: 1 });
  });

  const item = { id: 'item', productId: 'shirt', name: 'Shirt', sku: 'S', quantity: 1, unitPriceMinor: 100,
    discountMinor: 0, netMinor: 100, taxLines: [] };
  const display = { taxInclusive: false, subtotalMinor: 250, discountMinor: 150, orderDiscountMinor: 150,
    taxMinor: 0, totalMinor: 100, lines: [], currency: 'EUR', exponent: 2 };

  it('IS1: counts quantities across sales, including kept store lines and zero-price items', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [
      { ...storedSale(id, [{ id: 'prior', storePaymentId: 'store-leg', method: 'cash', amountMinor: 200 }]), storeOrderId: 'store-sale',
        lines: [{ ...item, storeLineId: 'kept', quantity: 2, netMinor: 200 }, { ...item, id: 'free', unitPriceMinor: 0, netMinor: 0, quantity: 3 }] },
      { ...storedSale(id, [{ id: 'cash', method: 'cash', amountMinor: 100 }]), id: 'second', lines: [item] },
    ];
    const { breakdowns } = await close(id, 10100, orders);
    expect(breakdowns.items_sold).toBe(6);
    expect(breakdowns.items_sold).toBe(orders.flatMap((order) => order.lines).filter((line) => line.unitPriceMinor >= 0)
      .reduce((total, line) => total + line.quantity, 0));
  });

  it('IS2: an exchange counts the sold items but not the return', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [{ ...storedSale(id, [{ id: 'cash', method: 'cash', amountMinor: 100 }]),
      lines: [{ ...item, quantity: 2, netMinor: 200 }, { ...item, id: 'return', unitPriceMinor: -100, netMinor: -100 }] }];
    expect((await close(id, 10100, orders)).breakdowns.items_sold).toBe(2);
  });

  it('DS1: freezes the displayed discount and counts only discounted sales', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [
      { ...storedSale(id, [{ id: 'first', method: 'cash', amountMinor: 100 }]), display },
      { ...storedSale(id, [{ id: 'second', method: 'cash', amountMinor: 250 }]), id: 'second',
        display: { ...display, discountMinor: 0, orderDiscountMinor: 0, totalMinor: 250 } },
    ];
    const { breakdowns } = await close(id, 10350, orders);
    expect(breakdowns).toMatchObject({ discount_minor: 150, discount_count: 1 });
    expect(breakdowns.discount_minor).toBe(orders.reduce((total, order) => total + order.display.discountMinor, 0));
    expect(breakdowns.discount_count).toBe(orders.filter((order) => order.display.discountMinor > 0).length);
  });

  it('DS2: one missing display omits both discount figures but keeps items sold', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [{ ...storedSale(id, []), display }, { ...storedSale(id, []), id: 'legacy', lines: [item] }];
    const { breakdowns } = await close(id, 10000, orders);
    expect(breakdowns).not.toHaveProperty('discount_minor');
    expect(breakdowns).not.toHaveProperty('discount_count');
    expect(breakdowns.items_sold).toBe(1);
  });

  it('IS3: neither another session’s sale nor a rejected Z transaction contributes figures', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders: PosOrder[] = [{ ...storedSale('other-session', []), lines: [{ ...item, quantity: 5 }], display },
      { ...storedSale(id, []), id: 'rejected', lines: [item], syncStatus: 'rejected',
        error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } }];
    expect((await close(id, 10000, orders)).breakdowns).toMatchObject({ items_sold: 0, discount_minor: 0, discount_count: 0 });
  });

  it('G1: cash returned counts as one net cash sale and nothing owed', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [storedSale(id, [{ id: 'cash', method: 'cash', amountMinor: 700, paidBackMinor: 300, paidBackKind: 'cash_returned' }])];
    expect(storedTerms(id, orders)).toMatchObject({ cashSales: { count: 1, amountMinor: 700 }, terminalRefundsOwed: { count: 0, amountMinor: 0 } });
    expect((await close(id, 10700, orders)).breakdowns).not.toHaveProperty('terminal_refunds_owed');
  });

  it('G3: the closure freezes the refund due without adding it to the external tender or sales', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [storedSale(id, [owedLeg])];
    expect(storedTerms(id, orders)).toMatchObject({ otherTenders: { external: { count: 1, amountMinor: 700 } },
      terminalRefundsOwed: { count: 1, amountMinor: 300 }, sessionSalesMinor: 700 });
    const closure = await close(id, 10000, orders);
    expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 300 });
    expect(closure.breakdowns.payment_methods).toEqual({ external: { sales_minor: 700, refunds_minor: 0 } });
    expect(closure.till_expected).toEqual({ cash: 10000, external: 700 });
    expect(closure.period_sales_total_minor).toBe(700);
  });

  it.each([false, true])('G44: a refused successor’s owed leg stays until replaced (replaced: %s)', async (replaced) => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const refused: PosOrder = { ...storedSale(id, [owedLeg]), saleId: 'original', syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } };
    const orders = [refused];
    if (replaced) orders.push({ ...storedSale(id, [{ id: 'cash', method: 'cash', amountMinor: 700 }]), id: 'successor', saleId: refused.id });
    const { breakdowns } = await close(id, replaced ? 10700 : 10000, orders);
    if (replaced) expect(breakdowns).not.toHaveProperty('terminal_refunds_owed');
    else expect(breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 300 });
  });

  it('GS: only the session that took the owed leg freezes it', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const first = await openSession(db.register_sessions, input);
    const taken = storedSale(first.id, [{ ...owedLeg, sessionId: first.id }]);
    expect((await close(first.id, 10000, [taken])).breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 300 });
    const next = await openSession(db.register_sessions, input);
    const otherStamp = { ...storedSale(next.id, [{ ...owedLeg, sessionId: first.id }]), id: 'other-stamp' };
    expect((await close(next.id, 10000, [taken, otherStamp])).breakdowns).not.toHaveProperty('terminal_refunds_owed');
  });

  it('AR4: an admin-rejected sale leaves till_expected, takings, tax and transaction_count', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const first = await openSession(db.register_sessions, input);
    const plain = sale(first.id, 100_000), rejected = sale(first.id, 200_000);
    rejected.syncStatus = 'rejected';
    rejected.error = { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } };
    const closure = await close(first.id, 11200, [plain, rejected]);
    const next = await openSession(db.register_sessions, input);
    const plainOnly = await close(next.id, 11200, [sale(next.id, 100_000)]);
    expect(closure.till_expected.cash).toBe(plainOnly.till_expected.cash);
    expect(closure.period_sales_total_minor).toBe(plainOnly.period_sales_total_minor);
    expect(closure.breakdowns.transaction_count).toBe(plainOnly.breakdowns.transaction_count);
    expect(closure.breakdowns.tax_rates).toEqual(plainOnly.breakdowns.tax_rates);
  });

  it('freezes only the uncertain card leg beside a plain sale', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const plain = sale(id, 100_000), warned = sale(id, 200_000);
    warned.payments[1] = { ...warned.payments[1], method: 'external' };
    warned.warnings = [{ code: 'payment_capture_uncertain', clientPaymentId: warned.payments[1].id, paymentIntentId: 'pi_1' }];
    const closure = await close(id, 11800, [plain, warned]);
    expect(closure.breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 600 });
  });

  function carriedSale(sessionId: string, toCheckSessionId: string) {
    const order = sale(sessionId, 200_000);
    order.payments[1].method = 'external';
    order.warnings = [{ code: 'payment_capture_uncertain', clientPaymentId: order.payments[1].id, paymentIntentId: 'pi_1' }];
    return { ...order, toCheckSessionId };
  }

  it('TC10 counts a carried leg on the receiving Z without moving its sale', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const first = await openSession(db.register_sessions, input);
    const baseline = await close(first.id, 11200, [sale(first.id, 100_000)]);
    const { id } = await openSession(db.register_sessions, input);
    const carried = carriedSale(first.id, id);
    const closure = await close(id, 11200, [sale(id, 100_000), carried]);
    expect(closure.breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 600, carried: [{
      order_id: carried.id, payment_id: carried.payments[1].id, session_id: first.id,
      closure_number: baseline.number, closed_at: baseline.closed_at, amount_minor: 600,
    }] });
    expect(closure.till_expected).toEqual(baseline.till_expected);
    expect(closure.period_sales_total_minor).toBe(baseline.period_sales_total_minor);
    expect(closure.breakdowns.tax_rates).toEqual(baseline.breakdowns.tax_rates);
    expect(closure.breakdowns.transaction_count).toBe(baseline.breakdowns.transaction_count);
  });

  it('TC11 leaves the counted part of the sale, but not the carried leg to check, on its own Z', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const closure = await close(id, 10600, [carriedSale(id, 'T')]);
    expect(closure.breakdowns).not.toHaveProperty('cards_to_check');
    expect(closure.period_sales_total_minor).toBe(600);
  });

  it.each(['failed', 'pending', 'missing'])('omits cards to check for a %s capture case', async (kind) => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const plain = sale(id, 100_000), warned = sale(id, 200_000);
    warned.payments[1] = { ...warned.payments[1], method: 'external' };
    const clientPaymentId = kind === 'missing' ? 'missing' : warned.payments[1].id;
    warned.warnings = [kind === 'failed'
      ? { code: 'payment_capture_failed', clientPaymentId, paymentIntentId: 'pi_1', holdReleased: true }
      : { code: 'payment_capture_uncertain', clientPaymentId, paymentIntentId: 'pi_1' }];
    if (kind === 'pending') warned.syncStatus = 'pending';
    const closure = await close(id, kind === 'failed' ? 11800 : 12400, [plain, warned]);
    expect('cards_to_check' in closure.breakdowns).toBe(false);
  });

  it('sums the uncertain card legs across two sales', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const orders = [sale(id, 100_000), sale(id, 200_000)];
    for (const order of orders) {
      order.payments[1] = { ...order.payments[1], method: 'external' };
      order.warnings = [{ code: 'payment_capture_uncertain', clientPaymentId: order.payments[1].id, paymentIntentId: 'pi_1' }];
    }
    const closure = await close(id, 11200, orders);
    expect(closure.breakdowns.cards_to_check).toEqual({ count: 2, amount_minor: 1200 });
  });

  it('counts each uncertain card leg of one sale', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const plain = sale(id, 100_000), warned = sale(id, 200_000);
    warned.payments = warned.payments.map((payment) => ({ ...payment, method: 'external' }));
    warned.warnings = warned.payments.map((payment) => ({
      code: 'payment_capture_uncertain', clientPaymentId: payment.id, paymentIntentId: `pi_${payment.id}`,
    }));
    const closure = await close(id, input.countedFloatMinor + 1200, [plain, warned]);
    expect(closure.breakdowns.cards_to_check).toEqual({ count: 2, amount_minor: 1200 });
  });

  it('leaves out an uncertain card leg taken in another session', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, input);
    const plain = sale(id, 100_000), warned = sale(id, 200_000);
    warned.payments[1] = { ...warned.payments[1], method: 'external', sessionId: 'earlier-session' };
    warned.warnings = [{ code: 'payment_capture_uncertain', clientPaymentId: warned.payments[1].id, paymentIntentId: 'pi_1' }];
    const closure = await close(id, 11800, [plain, warned]);
    expect('cards_to_check' in closure.breakdowns).toBe(false);
  });

  it('G7: an unsettled sale taken in a closed session contributes nothing to the next Z', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const first = await openSession(db.register_sessions, input);
    const unsettled = sale(first.id, 100_000);
    unsettled.syncStatus = 'rejected';
    unsettled.storeSettlement = { kind: 'reverse', state: 'sending', attemptId: 'attempt', at: unsettled.updatedAt };
    await closeSession(db.register_sessions, first.id, { counted: { cash: 11200 } });
    const next = await openSession(db.register_sessions, input);
    const own = sale(next.id, 200_000);
    const closure = await close(next.id, 11200, [unsettled, own]);
    expect(closure.till_expected.cash).toBe(11200);
    expect(closure.period_sales_total_minor).toBe(1200);
    expect(closure.order_ids).toEqual([own.id]);
    expect(closure.breakdowns.transaction_count).toBe(1);
    expect(Object.keys(closure.breakdowns.tax_rates as object)).toEqual(['200000:']);
  });

  it('G8: a sale finished after the close is not in the closure\'s order list', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const session = await openSession(db.register_sessions, input);
    const own = sale(session.id, 200_000), late = sale(session.id, 100_000);
    delete late.sessionId;
    late.lateSessionId = session.id;
    const closure = await close(session.id, 11200, [own, late]);
    expect(closure.order_ids).toEqual([own.id]);
  });

  it.each(['payment_capture_failed', 'payment_capture_uncertain'] as const)('ZX1: %s excludes the sale from Z tax and count', async (code) => {
    await ensureRegister(db.register_sessions, 'web');
    const session = await openSession(db.register_sessions, input);
    const plain = sale(session.id, 100_000), warned = sale(session.id, 200_000);
    warned.payments[1] = { ...warned.payments[1], method: 'external' };
    const leg = { clientPaymentId: warned.payments[1].id, paymentIntentId: 'pi_1' };
    warned.warnings = [code === 'payment_capture_failed' ? { code, ...leg, holdReleased: true } : { code, ...leg }];
    const closure = await close(session.id, 11800, [plain, warned]);
    expect(closure.breakdowns.transaction_count).toBe(1);
    expect(Object.keys(closure.breakdowns.tax_rates as object)).toEqual(['100000:']);
    expect(closure.period_sales_total_minor).toBe(1800);
    expect(closure.till_expected).toEqual({ cash: 11800 });
    expect(closure.order_ids).toEqual([plain.id, warned.id]);
  });

  it.each(['payment_capture_failed', 'payment_capture_uncertain'] as const)('ZX2: an unmatched %s leaves the sale on the Z', async (code) => {
    await ensureRegister(db.register_sessions, 'web');
    const session = await openSession(db.register_sessions, input);
    const plain = sale(session.id, 100_000), warned = sale(session.id, 200_000);
    warned.payments[1] = { ...warned.payments[1], method: 'external' };
    const leg = { clientPaymentId: 'missing', paymentIntentId: 'pi_1' };
    warned.warnings = [code === 'payment_capture_failed' ? { code, ...leg, holdReleased: true } : { code, ...leg }];
    const closure = await close(session.id, 11800, [plain, warned]);
    expect(closure.breakdowns.transaction_count).toBe(2);
    expect(Object.keys(closure.breakdowns.tax_rates as object)).toEqual(['100000:', '200000:']);
    expect(closure.period_sales_total_minor).toBe(2400);
  });

  it.each(['done', 'refused'] as const)('Z1/Z2: count the reverse and its tax only when not done (%s)', async (state) => {
    await ensureRegister(db.register_sessions, 'web');
    const session = await openSession(db.register_sessions, input);
    const plain = sale(session.id, 100_000), cancelled = sale(session.id, 50_000), reversed = sale(session.id, 200_000);
    cancelled.storeSettlement = { kind: 'cancel', state: 'done', attemptId: 'cancel', at: cancelled.updatedAt };
    reversed.storeSettlement = { kind: 'reverse', state, attemptId: 'reverse', at: reversed.updatedAt,
      legs: reversed.payments.map((leg, index) => ({ paymentId: leg.id, commandId: `void-${index}`, done: index === 0 || state === 'done' })) };
    const closure = await close(session.id, state === 'done' ? 11200 : 11800, [plain, cancelled, reversed]);
    const rates = Object.values(closure.breakdowns.tax_rates as Record<string, { rate_ppm: number; gross_minor: number }>);
    expect(closure.breakdowns.transaction_count).toBe(state === 'done' ? 1 : 2);
    expect(rates.map((row) => [row.rate_ppm, row.gross_minor])).toEqual(state === 'done' ? [[100_000, 1200]] : [[100_000, 1200], [200_000, 1200]]);
    if (state === 'done') expect(rates.reduce((sum, row) => sum + row.gross_minor, 0) + Number(closure.breakdowns.cash_rounding_minor ?? 0)).toBe(closure.period_sales_total_minor);
  });
});

describe('cash rounding on the Z (ADR-094)', () => {
  // One sale of 10.02 including 10% tax (net 9.11, tax 0.91), taken as 10.00 in cash with its -2 entry, or as 10.02 unrounded.
  async function closureOfOneSale(rounded: boolean, legSessionId?: string, reversed = false) {
    await ensureRegister(db.register_sessions, 'web');
    const doc = await openSession(db.register_sessions, input);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    const amount = reversed && !rounded ? 1000 : 1002;
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount, currency: 'EUR' } });
    const taken = rounded ? 1000 : amount;
    builder.addPayment({ method: 'cash', amountMinor: taken, tenderedMinor: taken, changeMinor: 0 }, rounded ? { minor: -2 } : undefined);
    const finalized = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
    const order: PosOrder = { ...finalized, sessionId: doc.id, ...(legSessionId ? { payments: finalized.payments.map((payment) => ({ ...payment, sessionId: legSessionId })) } : {}) };
    if (reversed) order.storeSettlement = { kind: 'reverse', state: 'done', at: order.updatedAt, attemptId: 'attempt',
      legs: [{ paymentId: order.payments[0].id, commandId: 'void', done: true }] };
    const counted = reversed ? 10000 : 10000 + taken;
    const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: counted } });
    return writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted,
      otherTenders: {}, movements: [], orders: [order], softwareVersion: '1.0.0',
    });
  }

  it('E10: a reversed sale no longer contributes cash rounding', async () => {
    const closure = await closureOfOneSale(true, undefined, true);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
  });

  it('E11: a reversed sale leaves only the float and contributes no sales', async () => {
    const closure = await closureOfOneSale(false, undefined, true);
    expect(closure.till_expected.cash).toBe(10000);
    expect(closure.breakdowns.payment_methods).toEqual({});
    expect(closure.period_sales_total_minor).toBe(0);
  });

  it('writeClosure records the session\'s cash rounding total, and tax gross plus rounding equals taxed takings', async () => {
    const closure = await closureOfOneSale(true);
    expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    const taxRates = Object.values(closure.breakdowns.tax_rates as Record<string, { net_minor: number; tax_minor: number; gross_minor: number }>);
    expect(taxRates).toEqual([expect.objectContaining({ net_minor: 911, tax_minor: 91, gross_minor: 1002 })]);
    expect(closure.period_sales_total_minor).toBe(1000);
    expect(taxRates.reduce((sum, rate) => sum + rate.gross_minor, 0) + -2).toBe(closure.period_sales_total_minor);
  });

  it('an unrounded session\'s closure has no cash_rounding_minor key', async () => {
    const closure = await closureOfOneSale(false);
    expect(closure.period_sales_total_minor).toBe(1002);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
  });

  it('a rounded leg taken in another session counts its rounding there, not on this Z', async () => {
    const closure = await closureOfOneSale(true, 'another-session');
    expect(closure.period_sales_total_minor).toBe(0);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
  });

  // #1281: a parked or live sale's rounding counts as its leg's money does (S3), on the Z of the session that took the leg.
  const leg = (sessionId: string, id = 'leg', extra: Record<string, unknown> = {}) =>
    ({ id, method: 'cash', amountMinor: 1000, tenderedMinor: 1000, changeMinor: 0, status: 'captured', sessionId, ...extra }) as unknown as Payment;
  const draftOf = (payments: unknown[], cashRoundings: unknown, currency?: string) => ({ data: JSON.stringify({ payments, cashRoundings, currency }) });
  const roundedOrder = (sessionId: string, legSessionId = sessionId): PosOrder => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1002, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 1000, tenderedMinor: 1000, changeMinor: 0 }, { minor: -2 });
    const finalized = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
    return { ...finalized, sessionId, payments: finalized.payments.map((payment) => ({ ...payment, sessionId: legSessionId })) };
  };
  async function closeWith(extra: (sessionId: string) => Partial<Parameters<typeof writeClosure>[0]>, takenMinor = 0) {
    await ensureRegister(db.register_sessions, 'web');
    const doc = await openSession(db.register_sessions, input);
    const closed = await closeSession(db.register_sessions, doc.id, { counted: { cash: 10000 + takenMinor } });
    return writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000 + takenMinor,
      otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0', ...extra(doc.id),
    });
  }

  describe('one sale counts once (U3 a)', () => {
    const saleId = 'sale-1';
    const rounding = [{ paymentId: 'leg', minor: -2 }];
    const draft = (sessionId: string) => ({ id: saleId, ...draftOf([leg(sessionId)], rounding) });
    const live = (sessionId: string) => ({ liveSaleId: saleId, liveLegs: [leg(sessionId)], liveRoundings: rounding });

    it('Z1: a stored order counts instead of its draft', async () => {
      const closure = await closeWith((id) => ({ orders: [{ ...roundedOrder(id), saleId }], drafts: [draft(id)] }), 1000);
      expect(closure.period_sales_total_minor).toBe(1000);
      expect(closure.till_expected.cash).toBe(11000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    });

    it('Z2: a stored order counts instead of the live sale', async () => {
      const closure = await closeWith((id) => ({ orders: [{ ...roundedOrder(id), saleId }], ...live(id) }), 1000);
      expect(closure.period_sales_total_minor).toBe(1000);
      expect(closure.till_expected.cash).toBe(11000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    });

    it('Z3: the live sale counts instead of its draft', async () => {
      const closure = await closeWith((id) => ({ drafts: [draft(id)], ...live(id) }), 1000);
      expect(closure.period_sales_total_minor).toBe(1000);
      expect(closure.till_expected.cash).toBe(11000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    });

    it('Z4: a stored order of another session does not drop this draft', async () => {
      const closure = await closeWith((id) => ({ orders: [{ ...roundedOrder('elsewhere'), saleId }], drafts: [draft(id)] }), 1000);
      expect(closure.period_sales_total_minor).toBe(1000);
      expect(closure.till_expected.cash).toBe(11000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    });

    it('Z5: a stored split tender counts each method once', async () => {
      const closure = await closeWith((id) => {
        const order = roundedOrder(id);
        const external = { method: 'external' as const, amountMinor: 700, sessionId: id };
        return { orders: [{ ...order, saleId, payments: [...order.payments, { ...external, id: 'stored-card' }] }],
          drafts: [{ id: saleId, ...draftOf([leg(id), { ...external, id: 'card' }], rounding) }] };
      }, 1000);
      expect(closure.period_sales_total_minor).toBe(1700);
      expect(closure.till_expected.cash).toBe(11000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
      expect(closure.breakdowns.payment_methods).toEqual({ cash: { sales_minor: 1000, refunds_minor: 0 }, external: { sales_minor: 700, refunds_minor: 0 } });
    });

    it('Z6: a refused order and a new leg under its order id both count', async () => {
      const closure = await closeWith((id) => ({ orders: [{ ...roundedOrder(id), id: 'refused-1', saleId: 'sale-0', syncStatus: 'rejected' }],
        drafts: [{ id: 'refused-1', ...draftOf([leg(id, 'new-leg')], []) }] }), 2000);
      expect(closure.period_sales_total_minor).toBe(2000);
      expect(closure.till_expected.cash).toBe(12000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    });

    it('Z7: a legacy order without saleId does not drop a draft', async () => {
      const closure = await closeWith((id) => {
        const order = roundedOrder(id);
        delete order.saleId;
        return { orders: [order], drafts: [draft(id)] };
      }, 2000);
      expect(closure.period_sales_total_minor).toBe(2000);
      expect(closure.till_expected.cash).toBe(12000);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-4);
    });
  });

  describe('parked sale currency', () => {
    const cash = (id: string) => leg(id, 'leg', { amountMinor: 500, tenderedMinor: 500 });

    it('Z8: a parked sale in another currency is off the sums and on its own line', async () => {
      const closure = await closeWith((id) => ({ currency: 'EUR', drafts: [{ id: 'sale-1',
        ...draftOf([cash(id), leg(id, 'card-leg', { method: 'card', amountMinor: 300 })], [], 'USD'),
      }] }));
      expect(closure.till_expected).toEqual({ cash: 10000 });
      expect(closure.breakdowns.payment_methods).toEqual({});
      expect(closure.period_sales_total_minor).toBe(0);
      expect(closure.breakdowns.other_currency_parked).toEqual([{ draft_id: 'sale-1', currency: 'USD', by_method: { cash: 500, card: 300 } }]);
    });

    it('Z9: a parked sale in the session currency counts as before', async () => {
      const closure = await closeWith((id) => ({ currency: 'EUR', drafts: [draftOf([cash(id)], [], 'EUR')] }), 500);
      expect(closure.till_expected).toEqual({ cash: 10500 });
      expect(closure.breakdowns.payment_methods).toEqual({ cash: { sales_minor: 500, refunds_minor: 0 } });
      expect(closure.period_sales_total_minor).toBe(500);
      expect(closure.breakdowns).not.toHaveProperty('other_currency_parked');
    });

    it('Z10: without a currency the Z is as before', async () => {
      const closure = await closeWith((id) => ({ drafts: [draftOf([cash(id)], [], 'USD')] }), 500);
      expect(closure.till_expected).toEqual({ cash: 10500 });
      expect(closure.breakdowns.payment_methods).toEqual({ cash: { sales_minor: 500, refunds_minor: 0 } });
      expect(closure.period_sales_total_minor).toBe(500);
      expect(closure.breakdowns).not.toHaveProperty('other_currency_parked');
    });

    it("Z11: an other-currency draft's rounding is off the Z", async () => {
      const closure = await closeWith((id) => ({ currency: 'EUR', drafts: [draftOf([cash(id)], [{ paymentId: 'leg', minor: 2 }], 'USD')] }));
      expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    });

    it('Z12: an other-currency draft is listed only on the session that took its legs', async () => {
      const closure = await closeWith(() => ({ currency: 'EUR', drafts: [draftOf([cash('elsewhere')], [], 'USD')] }));
      expect(closure.breakdowns).not.toHaveProperty('other_currency_parked');
    });

    const approval = { at: '2026-12-16T10:00:00Z', approvedBy: 'mgr' };

    it('(G11) lists a discarded entry on the approving session without counting it', async () => {
      const enteredPayment = { paymentId: 'entry', method: 'external', amountMinor: 600, at: '2026-12-16T09:00:00Z' };
      const data = JSON.stringify({ currency: 'EUR', payments: [], enteredPayment });
      const closure = await closeWith(sessionId => ({ currency: 'EUR', drafts: [{ id: 'sale', data: stampDiscarded(data, { ...approval, sessionId }) }] }));
      expect(closure.breakdowns.discarded_parked_sales).toEqual([{ draft_id: 'sale', parked_at: null, customer: null, total_minor: null,
        by_method: {}, approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at }]);
      expect(closure.till_expected).toEqual({ cash: 10000 });
      expect(closure.breakdowns.payment_methods).toEqual({});
      expect(closure.period_sales_total_minor).toBe(0);
    });

    it.each([
      ['K1', 'names a discarded entry when an order finished the sale'],
      ['K2', 'names the discard without the cash already on the order'],
      ['K3', 'names and counts cash the order does not hold'],
      ['K4', 'omits an entry discarded in another session'],
      ['K5', 'names a discarded entry in its own currency'],
      ['K6', 'omits an entry that was not discarded'],
      ['K7', 'omits the live sale'],
    ])('(%s) %s', async (row) => {
      await ensureRegister(db.register_sessions, 'web');
      const opened = await openSession(db.register_sessions, input);
      const amountMinor = row === 'K2' ? 600 : 1000;
      const counted = 10000 + amountMinor + (row === 'K3' ? 600 : 0);
      const session = await closeSession(db.register_sessions, opened.id, { counted: { cash: counted } });
      const sessionId = session.id;
      const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
      builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: amountMinor, currency: 'EUR' } });
      builder.addPayment({ method: 'cash', amountMinor, sessionId });
      const order = { ...finalizeOrder(builder.getSnapshot()), sessionId, saleId: 'sale' };
      const takenAt = '2026-12-16T09:00:00.000Z';
      order.payments[0].takenAt = takenAt;
      const enteredPayment = { paymentId: 'entry', method: 'external', amountMinor: 1000, at: takenAt };
      const data = row === 'K2' || row === 'K3'
        ? draftOf([leg(sessionId, row === 'K2' ? order.payments[0].id : 'new', {
          amountMinor: 600, tenderedMinor: 600, takenAt: row === 'K2' ? takenAt : '2026-12-16T09:30:00.000Z',
        })], [], 'EUR').data
        : JSON.stringify({ currency: row === 'K5' ? 'usd' : 'eur', payments: [], enteredPayment });
      const draft = { id: 'sale', data: row === 'K6' ? data : stampDiscarded(data, { ...approval, sessionId: row === 'K4' ? 'other' : sessionId }) };
      const common = { storeKey: 'store', session, counted, otherTenders: {}, movements: [], orders: [order],
        softwareVersion: '1.0.0', currency: 'EUR', liveSaleId: row === 'K7' ? 'sale' : undefined };
      const plain = (await writeClosure({ ...common, closures: db.closures, register: db.register_sessions })).toJSON();
      await db.remove();
      await openDatabase(`discarded${Math.random().toString(36).slice(2)}`);
      await ensureRegister(db.register_sessions, 'web');
      const closure = await writeClosure({ ...common, closures: db.closures, register: db.register_sessions, drafts: [draft] });
      if (row === 'K4' || row === 'K6' || row === 'K7') {
        expect(closure.breakdowns).not.toHaveProperty('discarded_parked_sales');
      } else {
        expect(closure.breakdowns.discarded_parked_sales).toEqual([{ draft_id: 'sale', parked_at: null, customer: null, total_minor: null,
          by_method: row === 'K3' ? { cash: 600 } : {}, approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at,
          ...(row === 'K5' ? { currency: 'USD' } : {}) }]);
      }
      expect(closure.breakdowns.other_currency_parked).toEqual(plain.breakdowns.other_currency_parked);
      expect(closure.till_expected).toEqual(row === 'K3' ? { cash: 11600 } : plain.till_expected);
      expect(closure.breakdowns.payment_methods).toEqual(row === 'K3' ? { cash: { sales_minor: 1600, refunds_minor: 0 } } : plain.breakdowns.payment_methods);
      expect(closure.period_sales_total_minor).toBe(row === 'K3' ? 1600 : plain.period_sales_total_minor);
    });

    it('A3/A4: lists only positive whole discard cash amounts', async () => {
      const closure = await closeWith(sessionId => ({ drafts: [
        { givenBackMinor: 400, keptMinor: 300 }, { givenBackMinor: 1.5, keptMinor: -1 }, { givenBackMinor: 0, keptMinor: 2.5 },
      ].map((cash, index) => ({ id: String(index), data: stampDiscarded(draftOf([], []).data, { ...approval, sessionId, cash }) })) }));
      const rows = closure.breakdowns.discarded_parked_sales;
      expect(rows).toMatchObject([{ cash_given_back_minor: 400, cash_kept_minor: 300 }, { draft_id: '1' }, { draft_id: '2' }]);
      for (const index of [1, 2]) {
        expect(rows).not.toHaveProperty(`${index}.cash_given_back_minor`);
        expect(rows).not.toHaveProperty(`${index}.cash_kept_minor`);
      }
    });

    it('Z13: the named sale explains its taken cash without changing the figures', async () => {
      await ensureRegister(db.register_sessions, 'web');
      const opened = await openSession(db.register_sessions, input);
      const session = await closeSession(db.register_sessions, opened.id, { counted: { cash: 10600 } });
      const draft = { id: 'sale', customerName: 'Alex', total: 950, parkedAt: '2026-12-16T09:00:00Z',
        ...draftOf([leg(session.id, 'first', { amountMinor: 200 }), leg(session.id, 'second', { amountMinor: 400 })], [], 'EUR') };
      const write = (data: string) => writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
        counted: 10600, otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0', currency: 'EUR', drafts: [{ ...draft, data }] });
      const plain = (await write(draft.data)).toJSON();
      await db.remove();
      await openDatabase(`stamped${Math.random().toString(36).slice(2)}`);
      await ensureRegister(db.register_sessions, 'web');
      const stamped = await write(stampDiscarded(draft.data, { ...approval, sessionId: session.id, approvedByName: 'Sam', reason: 'Cancelled' }));
      expect(stamped.breakdowns.discarded_parked_sales).toEqual([{ draft_id: 'sale', parked_at: draft.parkedAt, customer: 'Alex',
        total_minor: 950, by_method: { cash: 600 }, approved_by: 'mgr', approved_by_name: 'Sam', discarded_at: approval.at, reason: 'Cancelled' }]);
      expect(stamped.till_expected).toEqual(plain.till_expected);
      expect(stamped.breakdowns.payment_methods).toEqual(plain.breakdowns.payment_methods);
      expect(stamped.period_sales_total_minor).toBe(plain.period_sales_total_minor);
    });

    it('Z14: each session lists only the legs it took from the same discarded sale', async () => {
      await ensureRegister(db.register_sessions, 'web');
      const first = await openSession(db.register_sessions, input);
      const firstClosed = await closeSession(db.register_sessions, first.id, { counted: { cash: 10300 } });
      const second = await openSession(db.register_sessions, input);
      const secondClosed = await closeSession(db.register_sessions, second.id, { counted: { cash: 10000, card: 400 } });
      const { data } = draftOf([leg(first.id, 'cash', { amountMinor: 300 }), leg(second.id, 'card', { method: 'card', amountMinor: 400 })], [], 'EUR');
      const drafts = [{ id: 'shared', data: stampDiscarded(data, { ...approval, sessionId: second.id }) }];
      const common = { closures: db.closures, register: db.register_sessions, storeKey: 'store', movements: [], orders: [], currency: 'EUR', softwareVersion: '1.0.0', drafts };
      const firstZ = await writeClosure({ ...common, session: firstClosed, counted: 10300, otherTenders: {} });
      const secondZ = await writeClosure({ ...common, session: secondClosed, counted: 10000, otherTenders: { card: 400 } });
      const entry = { draft_id: 'shared', parked_at: null, customer: null, total_minor: null, approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at };
      expect(firstZ.breakdowns.discarded_parked_sales).toEqual([{ ...entry, by_method: { cash: 300 } }]);
      expect(secondZ.breakdowns.discarded_parked_sales).toEqual([{ ...entry, by_method: { card: 400 } }]);
    });

    it("Z15: a sale with only another session's legs is named on the Z of the session that discarded it, and on no other", async () => {
      const { data } = draftOf([leg('first', 'cash', { amountMinor: 300 })], [], 'EUR');
      const closure = await closeWith((sessionId) => ({ drafts: [{ id: 'sale', data: stampDiscarded(data, { ...approval, sessionId }) }] }));
      expect(closure.breakdowns.discarded_parked_sales).toEqual([{ draft_id: 'sale', parked_at: null, customer: null, total_minor: null,
        by_method: {}, approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at }]);
      const unrelated = await closeWith(() => ({ drafts: [{ id: 'sale', data: stampDiscarded(data, { ...approval, sessionId: 'other' }) }] }));
      expect(unrelated.breakdowns).not.toHaveProperty('discarded_parked_sales');
    });

    it('Z16: unreadable and legless sales belong to the discarding session, ordered by discard time then id', async () => {
      const closure = await closeWith((sessionId) => ({ drafts: [
        { id: 'unreadable', total: 750, data: stampDiscarded('{', { ...approval, sessionId }) },
        { id: 'elsewhere', data: stampDiscarded('{', { ...approval, sessionId: 'other' }) },
        { id: 'nonarray', data: stampDiscarded(JSON.stringify({ payments: 'x' }), { ...approval, sessionId }) },
        { id: 'legless-elsewhere', data: stampDiscarded(draftOf([], []).data, { ...approval, sessionId: 'other' }) },
        { id: 'legless', data: stampDiscarded(draftOf([], []).data, { ...approval, sessionId }) },
        { id: 'yesterday', data: stampDiscarded(draftOf([], []).data, { ...approval, sessionId, at: '2026-12-15T10:00:00Z' }) },
      ] }));
      const entry = { parked_at: null, customer: null, total_minor: null, by_method: {}, approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at };
      expect(closure.breakdowns.discarded_parked_sales).toEqual([
        { ...entry, draft_id: 'yesterday', discarded_at: '2026-12-15T10:00:00Z' }, { ...entry, draft_id: 'legless' },
        { ...entry, draft_id: 'nonarray', unreadable: true },
        { ...entry, draft_id: 'unreadable', total_minor: 750, unreadable: true },
      ]);
    });

    it('Z17: a discarded USD sale is named in USD and stays outside the EUR sums', async () => {
      const closure = await closeWith((sessionId) => ({ currency: 'EUR', drafts: [{ id: 'usd',
        data: stampDiscarded(draftOf([cash(sessionId)], [], 'usd').data, { ...approval, sessionId }) }] }));
      const foreign = { draft_id: 'usd', currency: 'USD', by_method: { cash: 500 } };
      expect(closure.breakdowns.other_currency_parked).toEqual([foreign]);
      expect(closure.breakdowns.discarded_parked_sales).toEqual([{ ...foreign, parked_at: null, customer: null, total_minor: null,
        approved_by: 'mgr', approved_by_name: null, discarded_at: approval.at }]);
      expect(closure.till_expected).toEqual({ cash: 10000 });
      expect(closure.breakdowns.payment_methods).toEqual({});
      expect(closure.period_sales_total_minor).toBe(0);
    });

    it('Z18: without a discarded sale the key is absent', async () => {
      const plain = await closeWith((id) => ({ drafts: [{ id: 'plain', ...draftOf([leg(id, 'cash', { amountMinor: 600 })], [], 'EUR') }] }), 600);
      expect(plain.breakdowns).not.toHaveProperty('discarded_parked_sales');
      const empty = await closeWith(() => ({}));
      expect(empty.breakdowns).not.toHaveProperty('discarded_parked_sales');
    });

    it('Z19: a discarded draft without an id is not listed even when this session took a leg', async () => {
      const closure = await closeWith((sessionId) => ({ drafts: [{ data: stampDiscarded(draftOf([cash(sessionId)], []).data, { ...approval, sessionId }) }] }), 500);
      expect(closure.breakdowns).not.toHaveProperty('discarded_parked_sales');
    });
  });

  it('K2: discarding a parked cash payment leaves the session Z figures unchanged', async () => {
    await ensureRegister(db.register_sessions, 'web');
    const opened = await openSession(db.register_sessions, input);
    const session = await closeSession(db.register_sessions, opened.id, { counted: { cash: 11000 } });
    const draft = draftOf([leg(session.id)], [], 'EUR');
    const write = (data: string) => writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
      counted: 11000, otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0', currency: 'EUR', drafts: [{ id: 'sale', data }] });
    const plain = (await write(draft.data)).toJSON();
    expect(plain).toMatchObject({ till_expected: { cash: 11000 }, breakdowns: { payment_methods: { cash: { sales_minor: 1000, refunds_minor: 0 } } }, period_sales_total_minor: 1000 });
    await db.remove();
    await openDatabase(`stamped${Math.random().toString(36).slice(2)}`);
    await ensureRegister(db.register_sessions, 'web');
    const stamped = await write(stampDiscarded(draft.data, { at: new Date().toISOString(), sessionId: session.id, approvedBy: 'manager' }));
    expect(stamped.till_expected.cash).toBe(plain.till_expected.cash);
    expect(stamped.breakdowns.payment_methods).toEqual(plain.breakdowns.payment_methods);
    expect(stamped.period_sales_total_minor).toBe(plain.period_sales_total_minor);
  });

  it('a closure leaves out a card leg the store could not capture', async () => {
    const closure = await closeWith((id) => {
      const order = roundedOrder(id);
      return { orders: [{ ...order, syncStatus: 'applied', payments: [...order.payments, { id: 'b', method: 'external', amountMinor: 700 }],
        warnings: [{ code: 'payment_capture_failed', clientPaymentId: 'b', paymentIntentId: 'pi_1', holdReleased: true }],
      }] };
    }, 1000);
    expect(closure.period_sales_total_minor).toBe(1000);
    expect(closure.till_expected).toEqual({ cash: 11000 });
    expect(closure.breakdowns.payment_methods).toEqual({ cash: { sales_minor: 1000, refunds_minor: 0 } });
    expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
  });

  it('W1 #1281: a parked draft\'s rounded leg taken in this session counts its rounding here', async () => {
    const closure = await closeWith((id) => ({ drafts: [draftOf([leg(id)], [{ paymentId: 'leg', minor: -2 }])] }), 1000);
    expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    expect(closure.period_sales_total_minor).toBe(1000);
  });

  it('W2 #1281: a parked draft\'s rounded leg taken in another session counts nothing here', async () => {
    const closure = await closeWith(() => ({ drafts: [draftOf([leg('another-session')], [{ paymentId: 'leg', minor: -2 }])] }));
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_sales_total_minor).toBe(0);
  });

  it('W3 #1281: the live sale\'s rounded leg taken in this session counts its rounding here', async () => {
    const closure = await closeWith((id) => ({ liveLegs: [leg(id)], liveRoundings: [{ paymentId: 'leg', minor: -2 }] }), 1000);
    expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
    expect(closure.period_sales_total_minor).toBe(1000);
  });

  it('W4 #1281: the live sale\'s rounded leg taken in another session counts nothing here', async () => {
    const closure = await closeWith(() => ({ liveLegs: [leg('another-session')], liveRoundings: [{ paymentId: 'leg', minor: -2 }] }));
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_sales_total_minor).toBe(0);
  });

  it('W5 #1281: a live +3 and a bound order\'s -2 in this session sum to 1', async () => {
    const closure = await closeWith((id) => ({
      orders: [roundedOrder(id)], liveLegs: [leg(id, 'live')], liveRoundings: [{ paymentId: 'live', minor: 3 }],
    }), 2000);
    expect(closure.breakdowns.cash_rounding_minor).toBe(1);
    expect(closure.period_sales_total_minor).toBe(2000);
  });

  it('W6 #1281: a parked entry naming a leg that is not taken (voided, or no such leg) counts nothing', async () => {
    const closure = await closeWith((id) => ({
      drafts: [draftOf([leg(id), leg(id, 'void', { status: 'voided' })], [{ paymentId: 'void', minor: -2 }, { paymentId: 'ghost', minor: 3 }])],
    }), 1000);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_sales_total_minor).toBe(1000);
  });

  it('W7 #1281: an unreadable draft counts nothing and does not throw', async () => {
    const closure = await closeWith(() => ({ drafts: [{ data: '{' }] }));
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_sales_total_minor).toBe(0);
  });

  it('W8 #1281: live roundings without live legs count nothing', async () => {
    const closure = await closeWith(() => ({ liveRoundings: [{ paymentId: 'leg', minor: -2 }] }));
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_sales_total_minor).toBe(0);
  });

  it('W9 #1281: a parked rounding counted on A\'s Z is not counted again when the sale finalizes in B', async () => {
    let a = '';
    const zA = await closeWith((id) => { a = id; return { drafts: [draftOf([leg(id)], [{ paymentId: 'leg', minor: -2 }])] }; }, 1000);
    expect(zA.breakdowns.cash_rounding_minor).toBe(-2);
    const zB = await closeWith((id) => ({ orders: [roundedOrder(id, a)] }));
    expect(zB.session_id).not.toBe(a);
    expect(zB.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(zB.period_sales_total_minor).toBe(0);
  });

  it('C16 (ADR-094 item 1, 2026-11-26): cash 10.00 here and card 0.01 in session B: the -2 write-off goes on the cash leg and counts on this Z, not B\'s', async () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1003, currency: 'EUR' } });
    const cashId = builder.addPayment({ method: 'cash', amountMinor: 1000, tenderedMinor: 1000, changeMinor: 0 });
    builder.addPayment({ method: 'external', amountMinor: 1 });
    expect(writeOffLeg(builder.getSnapshot())?.id).toBe(cashId);
    builder.addCashRounding({ paymentId: cashId, minor: -2 });
    const finalized = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
    const legsBy = (cashSession: string, cardSession: string): PosOrder => ({
      ...finalized, sessionId: cashSession,
      payments: finalized.payments.map((payment) => ({ ...payment, sessionId: payment.method === 'cash' ? cashSession : cardSession })),
    });
    let a = '';
    const zA = await closeWith((id) => { a = id; return { orders: [legsBy(id, 'session-b')] }; }, 1000);
    expect(zA.breakdowns.cash_rounding_minor).toBe(-2);
    const zB = await closeWith((id) => ({ orders: [legsBy(a, id)] }));
    expect(zB.breakdowns).not.toHaveProperty('cash_rounding_minor');
  });
});

describe('refund cash rounding on the Z (ADR-080 amendment 4)', () => {
  beforeEach(async () => { await ensureRegister(db.register_sessions, 'web'); });
  const open = () => openSession(db.register_sessions, { ...input, storeKey: 'store' });
  const float = input.countedFloatMinor;

  function sale(sessionId: string, rounding: number) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    const amount = rounding > 0 ? 1003 : 1002;
    const taken = amount + rounding;
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: taken, tenderedMinor: taken, changeMinor: 0 }, rounding ? { minor: rounding } : undefined);
    return { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } }), sessionId };
  }

  function refund(order: PosOrder, sessionId: string, version: 1 | 2, goodwill = 0): PosRefund {
    const { id: orderId, createdAt, taxMinor } = order;
    const id = `refund-${orderId}`, commandId = `command-${orderId}`, registerId = input.registerId;
    const rounding = order.cashRoundings?.[0]?.minor ?? 0;
    const totalMinor = order.payments[0].amountMinor + goodwill;
    const tax = { taxMinor, rates: [{ ratePpm: 100_000, netMinor: order.lines[0].unitPriceMinor - taxMinor, taxMinor }] };
    return { id, commandId, orderId, sessionId, registerId, createdAt, updatedAt: createdAt, status: 'applied', tax,
      result: { totalMinor, byMethod: { cash: totalMinor }, refunds: [{ id, paymentId: order.payments[0].id, totalMinor, state: 'applied' }] },
      envelope: { id: commandId, type: 'order.refund', version, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientRefundId: id, orderId, sessionId, registerId, createdAt, lines: [{ orderLineId: order.lines[0].id, quantity: 1, restock: true }],
          shippingMinor: 0, adjustmentMinor: version === 1 ? rounding + goodwill : goodwill, totalMinor, destination: 'cash', reason: 'Return',
          ...(version === 2 && rounding !== 0 ? { cashRoundingMinor: rounding } : {}) } } };
  }

  async function close(sessionId: string, orders: PosOrder[], refunds: PosRefund[], counted = float) {
    const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: counted } });
    return writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted,
      otherTenders: {}, movements: [], orders, refunds, softwareVersion: '1.0.0' });
  }

  function expectIdentity(closure: Awaited<ReturnType<typeof close>>, expectedNet: number, expectedTax: number) {
    const { breakdowns } = closure;
    const rates = Object.values(breakdowns.tax_rates as Record<string, { net_minor: number; tax_minor: number }>);
    const net = rates.reduce((sum, row) => sum + row.net_minor, 0);
    const gross = closure.period_sales_total_minor - closure.period_refunds_total_minor;
    const tax = rates.reduce((sum, row) => sum + row.tax_minor, 0);
    const rounding = Number(breakdowns.cash_rounding_minor ?? 0);
    expect(net).toBe(gross - tax - rounding);
    expect(net).toBe(expectedNet);
    expect(tax).toBe(expectedTax);
    expect(breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
    expect(breakdowns).not.toHaveProperty('refunds_tax_partial');
  }

  const signs = [{ rounding: -2, taken: 1000, net: 911 }, { rounding: 2, taken: 1005, net: 912 }];

  const adminRejection = { syncStatus: 'rejected', error: { code: 'platform_error', message: 'x', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } } as const;

  describe('refunds with a part still owed', () => {
    const owed = { paymentId: 'B', methodId: 'card', totalMinor: 400 };
    let order: PosOrder;
    let made: PosRefund;
    beforeEach(async () => {
      const { id } = await open();
      order = sale(id, 0);
      made = refund(order, id, 2);
      made.envelope.payload.totalMinor = 1000;
      made.envelope.payload.destination = 'original_method';
      made.result = { totalMinor: 600, byMethod: { card: 600 }, owed: [owed],
        refunds: [{ id: made.id, paymentId: 'A', totalMinor: 600, state: 'applied' }] };
    });

    it('counts a full card refund without an owed line', async () => {
      made.result = { totalMinor: 1000, byMethod: { card: 1000 }, refunds: [{ ...made.result!.refunds[0], totalMinor: 1000 }] };
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.till_expected).toEqual({ cash: float, card: -1000 });
      expect(closure.breakdowns).not.toHaveProperty('terminal_refunds_owed');
    });

    it('lowers card expected by the returned part and lists the rest as owed', async () => {
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.till_expected).toEqual({ cash: float, card: -600 });
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 400 });
    });

    it('counts each owed payment separately', async () => {
      made.result = { totalMinor: 500, byMethod: { card: 500 }, refunds: [{ ...made.result!.refunds[0], totalMinor: 500 }],
        owed: [{ ...owed, totalMinor: 300 }, { ...owed, paymentId: 'C', totalMinor: 200 }] };
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.till_expected).toEqual({ cash: float, card: -500 });
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 2, amount_minor: 500 });
    });

    it('puts both amounts only on the session that paid the late refund', async () => {
      const earlier = await close(made.sessionId, [], [{ ...made, status: 'pending' }]);
      expect(earlier.till_expected).toEqual({ cash: float });
      expect(earlier.breakdowns).not.toHaveProperty('terminal_refunds_owed');
      const later = await open();
      const closure = await close(later.id, [], [{ ...made, appliedSessionId: later.id }]);
      expect(closure.till_expected).toEqual({ cash: float, card: -600 });
      expect(closure.breakdowns.late_refunds).toMatchObject([{ by_method: { card: 600 }, amount_minor: 600 }]);
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 400 });
    });

    it('counts the full rounded cash refund without an owed line', async () => {
      const cash = refund(order, made.sessionId, 2);
      cash.envelope.payload.cashRoundingMinor = 2;
      const closure = await close(made.sessionId, [], [cash], float - 1002);
      expect(closure.till_expected).toEqual({ cash: float - 1002 });
      expect(closure.period_refunds_total_minor).toBe(1002);
      expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
      expect(closure.breakdowns).not.toHaveProperty('terminal_refunds_owed');
    });

    it('deducts the full tax and net but only the amount returned from the drawer', async () => {
      made.tax = { taxMinor: 200, rates: [{ ratePpm: 250_000, netMinor: 800, taxMinor: 200 }] };
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.breakdowns.tax_rates).toMatchObject({ '250000:': { net_minor: -800, tax_minor: -200 } });
      expect(closure.breakdowns.refunds_tax_minor).toBe(200);
      expect(closure.period_refunds_total_minor).toBe(600);
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 400 });
    });

    it('keeps the page refund on its gateway line and the owed part outside expected', async () => {
      made.result = { ...made.result!, byMethod: { stripe: 600 }, owed: [{ ...owed, methodId: 'stripe' }],
        pageMethods: { stripe: { methodId: 'stripe', name: 'Stripe', cash: false } } };
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.breakdowns.payment_methods).toEqual({ 'external:stripe': { sales_minor: 0, refunds_minor: 600, name: 'Stripe' } });
      expect(closure.till_expected).toEqual({ cash: float });
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 400 });
    });

    it('adds the terminal refund owed on the same sale', async () => {
      order.payments = [{ id: 'terminal', method: 'external', amountMinor: 1150, paidBackMinor: 150, paidBackKind: 'terminal_refund_owed' }];
      const closure = await close(made.sessionId, [order], [made]);
      expect(closure.till_expected.card).toBe(-600);
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 2, amount_minor: 550 });
    });

    it('excludes the returned and owed parts of an admin-rejected sale', async () => {
      const closure = await close(made.sessionId, [{ ...order, ...adminRejection }], [made]);
      expect(closure.till_expected).toEqual({ cash: float });
      expect(closure.period_refunds_total_minor).toBe(0);
      expect(closure.breakdowns).not.toHaveProperty('terminal_refunds_owed');
    });

    it('closes with malformed stored owed entries and counts only the valid amount', async () => {
      Object.assign(made.result!, { owed: [null, { ...owed, totalMinor: -100 }, owed] });
      const closure = await close(made.sessionId, [], [made]);
      expect(closure.breakdowns.terminal_refunds_owed).toEqual({ count: 1, amount_minor: 400 });
    });
  });

  it.each(['AR7: orderId', 'AR8: clientOrderId'])('%s links an own refund to the rejected sale and removes both from the Z', async (link) => {
    const session = await open();
    const order = { ...sale(session.id, 2), ...adminRejection };
    const made = refund(order, session.id, 2);
    if (link === 'AR8: clientOrderId') {
      made.orderId = made.envelope.payload.orderId = 'store-1';
      made.envelope.payload.clientOrderId = order.id;
    }
    const closure = await close(session.id, [order], [made]);
    expect(closure.till_expected.cash).toBe(float);
    expect(closure.period_refunds_total_minor).toBe(0);
    expect(closure.breakdowns.refund_count).toBe(0);
    expect(closure.breakdowns.refund_ids).toEqual([]);
    expect(closure.breakdowns).not.toHaveProperty('refunds_tax_minor');
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    for (const row of Object.values(closure.breakdowns.tax_rates ?? {})) {
      expect(row).toMatchObject({ net_minor: 0, tax_minor: 0, gross_minor: 0 });
    }
  });

  it('AR15: a refund linked only by the store order id the rejected sale left leaves the Z', async () => {
    const session = await open();
    const order = { ...sale(session.id, 2), ...adminRejection, error: { ...adminRejection.error, data: { ...adminRejection.error.data, orderId: 'store-9' } } };
    const made = refund(order, session.id, 2);
    made.orderId = made.envelope.payload.orderId = 'store-9';
    const closure = await close(session.id, [order], [made]);
    expect(closure.till_expected.cash).toBe(float);
    expect(closure.period_refunds_total_minor).toBe(0);
    expect(closure.breakdowns.refund_count).toBe(0);
    expect(closure.breakdowns.refund_ids).toEqual([]);
  });

  it('AR9: the standing refund beside a rejected sale and its refund still counts', async () => {
    const session = await open();
    const rejected = { ...sale(session.id, 2), ...adminRejection }, standing = sale(session.id, -2);
    const kept = refund(standing, session.id, 2);
    const closure = await close(session.id, [rejected, standing], [refund(rejected, session.id, 2), kept]);
    expect(closure.breakdowns.refund_count).toBe(1);
    expect(closure.period_refunds_total_minor).toBe(kept.result!.totalMinor);
  });

  it('AR10: a pending refund of a rejected sale remains listed', async () => {
    const session = await open();
    const order = { ...sale(session.id, 2), ...adminRejection };
    const made = refund(order, session.id, 2);
    const closure = await close(session.id, [order], [{ ...made, status: 'pending' }]);
    expect(closure.breakdowns.pending_refund_ids).toEqual([made.id]);
  });

  it.each(signs)('Z1: same-session full v2 refund nets $rounding rounding and returns the drawer to float', async ({ rounding, taken }) => {
    const { id } = await open();
    const order = sale(id, rounding);
    const closure = await close(id, [order], [refund(order, id, 2)]);
    expect(closure.period_sales_total_minor).toBe(taken);
    expect(closure.period_sales_total_minor).toBe(closure.period_refunds_total_minor);
    expect(closure.breakdowns.items_sold).toBe(1);
    expect(closure.till_expected.cash).toBe(float);
    expect(closure.variance.cash).toBe(0);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expectIdentity(closure, 0, 0);
  });

  it.each(signs)('Z2: a later session counts the opposite of the sale’s $rounding rounding', async ({ rounding, taken, net }) => {
    const first = await open();
    const order = sale(first.id, rounding);
    const saleClosure = await close(first.id, [order], [], float + taken);
    const second = await open();
    const closure = await close(second.id, [order], [refund(order, second.id, 2)], float - taken);
    expect(saleClosure.breakdowns.cash_rounding_minor).toBe(rounding);
    expect(saleClosure.period_sales_total_minor).toBe(taken);
    expect(saleClosure.period_refunds_total_minor).toBe(0);
    expectIdentity(saleClosure, net, 91);
    expect(closure.breakdowns.cash_rounding_minor).toBe(-rounding);
    expect(closure.period_sales_total_minor).toBe(0);
    expect(closure.period_refunds_total_minor).toBe(taken);
    expectIdentity(closure, -net, -91);
  });

  it.each(signs)('Z3: a v1 refund leaves $rounding rounding and flags its adjustment', async ({ rounding, taken }) => {
    const { id } = await open();
    const order = sale(id, rounding);
    const closure = await close(id, [order], [refund(order, id, 1)]);
    expect(closure.period_refunds_total_minor).toBe(taken);
    expect(closure.breakdowns).toMatchObject({ cash_rounding_minor: rounding, refunds_tax_partial: true });
  });

  it('Z3: mixed versions leave only the v1 sale’s rounding and partial tax flag', async () => {
    const { id } = await open();
    const down = sale(id, -2), up = sale(id, 2);
    const closure = await close(id, [down, up], [refund(down, id, 2), refund(up, id, 1)]);
    expect(closure.breakdowns).toMatchObject({ cash_rounding_minor: 2, refunds_tax_partial: true });
  });

  it('Z4: a v2 emptying refund nets the rounding but goodwill still flags partial tax', async () => {
    const { id } = await open();
    const order = sale(id, -2);
    const closure = await close(id, [order], [refund(order, id, 2, -10)], float + 10);
    expect(closure.period_refunds_total_minor).toBe(990);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.breakdowns.refunds_tax_partial).toBe(true);
    expect(closure.breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
  });

  it.each([1, 2] as const)('Z5: an unrounded refund has the same figures for version %i', async (version) => {
    const { id } = await open();
    const order = sale(id, 0);
    const closure = await close(id, [order], [refund(order, id, version)]);
    expect(closure).toMatchObject({ period_refunds_total_minor: 1002, period_sales_total_minor: 1002, till_expected: { cash: float } });
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expectIdentity(closure, 0, 0);
  });

  it.each(['pending', 'other session'])('Z6: a %s v2 refund does not net rounding', async (excluded) => {
    const { id } = await open();
    const order = sale(id, -2);
    const returned = refund(order, excluded === 'other session' ? 'other' : id, 2);
    if (excluded === 'pending') returned.status = 'pending';
    const closure = await close(id, [order], [returned], float + 1000);
    expect(closure.period_refunds_total_minor).toBe(0);
    expect(closure.breakdowns.cash_rounding_minor).toBe(-2);
  });

  it('Z-wire: rounding and refund totals use ISO amounts with or without a wire', async () => {
    const first = await open();
    const order = sale('previous-session', -2);
    const plain = await close(first.id, [], [refund(order, first.id, 2, -10)], float - 990);
    const second = await open();
    const returned = refund(order, second.id, 2, -10);
    const { payload } = returned.envelope;
    returned.envelope.wire = { ...payload, cashRoundingMinor: payload.cashRoundingMinor! * 100, adjustmentMinor: payload.adjustmentMinor * 100 } as unknown as OrderRefundWire;
    const wired = await close(second.id, [], [returned], float - 990);
    expect(plain.breakdowns.cash_rounding_minor).toBe(2);
    expect(plain.period_refunds_total_minor).toBe(990);
    expect(wired.breakdowns.cash_rounding_minor).toBe(plain.breakdowns.cash_rounding_minor);
    expect(wired.period_refunds_total_minor).toBe(plain.period_refunds_total_minor);
  });

  it('Z6: v1 ignores a stray cashRoundingMinor field', async () => {
    const { id } = await open();
    const order = sale(id, 2);
    const returned = refund(order, id, 1);
    returned.envelope.payload.cashRoundingMinor = 2;
    const closure = await close(id, [order], [returned]);
    expect(closure.period_refunds_total_minor).toBe(1005);
    expect(closure.breakdowns.cash_rounding_minor).toBe(2);
  });

  it.each(signs)('Z7: a v2 refund without a tax record still nets $rounding rounding', async ({ rounding }) => {
    const { id } = await open();
    const order = sale(id, rounding);
    const returned = refund(order, id, 2);
    delete returned.tax;
    const closure = await close(id, [order], [returned]);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.till_expected.cash).toBe(float);
    expect(closure.breakdowns.refunds_tax_partial).toBe(true);
  });

  it.each(signs)('Z8: a v2 refund paid back to card still nets $rounding rounding', async ({ rounding, taken }) => {
    const { id } = await open();
    const order = sale(id, rounding);
    const returned = refund(order, id, 2);
    returned.envelope.payload.destination = 'original_method';
    const result = returned.result!;
    result.byMethod = { card: result.totalMinor };
    result.refunds[0].paymentId = 'card-payment';
    const closure = await close(id, [order], [returned], float + taken);
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.period_refunds_total_minor).toBe(taken);
  });

  it('Z9: two rounded sales net only the rounding of their counted v2 refunds', async () => {
    const first = await open();
    const orders = [sale(first.id, -2), sale(first.id, -2)];
    const closure = await close(first.id, orders, orders.map((order) => refund(order, first.id, 2)));
    expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
    expect(closure.till_expected.cash).toBe(float);
    expectIdentity(closure, 0, 0);

    const second = await open();
    const down = sale(second.id, -2), up = sale(second.id, 2);
    const mixed = await close(second.id, [down, up], [refund(up, second.id, 2)], float + 1000);
    expect(mixed.breakdowns.cash_rounding_minor).toBe(-2);
  });

  // #1537 (ADR-080 amendment 5): a refund made on A whose applied answer lands while B is open counts on B.
  describe('late refunds (#1537), the combination table L1-L8', () => {
    it('AR11: an earlier rejected sale id excludes its late refund from the paying session', async () => {
      const earlier = await open();
      const order = { ...sale(earlier.id, 2), ...adminRejection };
      const made = refund(order, earlier.id, 2);
      await close(earlier.id, [order], [{ ...made, status: 'pending' }]);
      const later = await open();
      const session = await closeSession(db.register_sessions, later.id, { counted: { cash: float } });
      const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: float,
        otherTenders: {}, movements: [], orders: [], refunds: [{ ...made, appliedSessionId: later.id }], rejectedOrderIds: [order.id], softwareVersion: '1.0.0' });
      expect(closure.till_expected.cash).toBe(float);
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
    });

    const tenTimes = (minor: number) => ({ taxMinor: 91, rates: [{ ratePpm: 100_000, netMinor: minor - 91, taxMinor: 91 }] });
    function withAmounts(made: PosRefund, byMethod: Record<string, number>): PosRefund {
      const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, 0);
      made.result = { totalMinor, byMethod, refunds: [{ id: made.id, paymentId: 'payment', totalMinor, state: 'applied' }] };
      made.envelope.payload.totalMinor = totalMinor;
      return made;
    }
    // A takes the sale and closes with the refund still pending; B opens, takes its own sale (R = +2), and the refund's
    // applied answer lands while B is open (stamped with B unless `stamp` is false). B's cashier counts its drawer.
    async function lateOnB(saleRounding: number, make: (order: PosOrder, a: string) => PosRefund, stamp = true) {
      const a = await open();
      const order = sale(a.id, saleRounding);
      const taken = order.payments[0].amountMinor;
      const made = make(order, a.id);
      const atClose = await close(a.id, [order], [{ ...made, status: 'pending' }], float + taken);
      const b = await open();
      const own = sale(b.id, 2);
      const applied: PosRefund = { ...made, status: 'applied', ...(stamp ? { appliedSessionId: b.id } : {}) };
      const cashOut = applied.result!.byMethod.cash ?? 0;
      const closure = await close(b.id, [order, own], [applied], float + 1005 - (stamp ? cashOut : 0));
      return { a: a.id, b: b.id, atClose, closure, applied, order };
    }
    // B's own figures, as if the late refund were not there: one sale of 1005 (R = +2), tax 91, no refunds.
    function expectOwnFigures(closure: Awaited<ReturnType<typeof close>>) {
      expectIdentity(closure, 912, 91);
      expect(closure.period_refunds_total_minor).toBe(0);
      expect(closure.breakdowns.cash_rounding_minor).toBe(2);
      expect(closure.breakdowns.refund_count).toBe(0);
      expect(closure.breakdowns.refund_ids).toStrictEqual([]);
    }

    it('W10 notes both the cash and payment page parts of a paid refund', async () => {
      const session = await open();
      const made = refund(sale('earlier', 0), 'earlier', 2);
      made.result = { byMethod: { cash: 100, stripe: 150 }, totalMinor: 250, refunds: [],
        pageMethods: { stripe: { methodId: 'stripe', name: 'Stripe', cash: false } } };
      made.lateAnswer = { sessionId: session.id, answer: 'paid_out', by: '7', at: made.updatedAt };
      const z = await close(session.id, [], [made]);
      expect(z.breakdowns.noted_late_refunds).toMatchObject([{
        refund_id: made.id, amount_minor: 250, by_method: { cash: 100, 'external:stripe': 150 },
      }]);
    });

    it('O2 freezes the noted row even without a known origin number and preserves it on a repeat close', async () => {
      const session = await open();
      const made = refund(sale('earlier', 2), 'earlier', 2);
      made.lateAnswer = { sessionId: session.id, answer: 'paid_out', by: '7', at: made.updatedAt };
      const z = await close(session.id, [], [made]);
      const rows = z.breakdowns.noted_late_refunds as Record<string, unknown>[];
      expect(rows).toMatchObject([{ refund_id: made.id, session_id: 'earlier', answer: 'paid_out' }]);
      expect(rows[0]).not.toHaveProperty('closure_number');
      expect((await close(session.id, [], [])).breakdowns.noted_late_refunds).toEqual(rows);
    });

    describe('own-payment refunds on the Z (#1916)', () => {
      const webTax = { taxMinor: 100, rates: [{ ratePpm: 100_000, netMinor: 1000, taxMinor: 100 }] };

      function webRefund(sessionId: string, byMethod: Record<string, number>, own: number, tax: PosRefund['tax'], cashRoundingMinor = 0): PosRefund {
        const id = 'web-refund', commandId = 'web-command', orderId = 'web-order', registerId = input.registerId;
        const createdAt = '2026-12-07T12:00:00.000Z';
        const totalMinor = Object.values(byMethod).reduce((sum, amount) => sum + amount, own);
        return { id, commandId, orderId, registerId, sessionId, createdAt, updatedAt: createdAt, status: 'applied', ...(tax ? { tax } : {}),
          result: { totalMinor, byMethod, ...(own ? { ownPaymentMinor: own } : {}), refunds: [{ id, paymentId: 'web-payment', totalMinor, state: 'applied' }] },
          envelope: { id: commandId, type: 'order.refund', version: cashRoundingMinor ? 2 : 1, createdAt, deviceId: 'till', attempt: 1,
            payload: { clientRefundId: id, orderId, sessionId, registerId, createdAt, lines: [{ orderLineId: 'web-line', quantity: 1, restock: true }],
              shippingMinor: 0, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Return', ...(cashRoundingMinor ? { cashRoundingMinor } : {}) } } };
      }

      it('Z1: till-only counts the full refund and tax', async () => {
        const session = await open(), order = sale(session.id, 2);
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 1100 }, 0, webTax)], float + 1005 - 1100);
        expectIdentity(closure, -88, -9);
        expect(closure.period_refunds_total_minor).toBe(1100);
        expect(closure.breakdowns).toMatchObject({ refunds_tax_minor: 100, refund_count: 1 });
        expect(closure.breakdowns.refund_ids).toStrictEqual(['web-refund']);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z2: own-only is off the Z entirely', async () => {
        const session = await open(), order = sale(session.id, 2);
        const closure = await close(session.id, [order], [webRefund(session.id, {}, 1100, webTax)], float + 1005);
        expectIdentity(closure, 912, 91);
        expect(closure.period_refunds_total_minor).toBe(0);
        expect(closure.breakdowns).not.toHaveProperty('refunds_tax_minor');
        expect(closure.breakdowns).toMatchObject({ refund_count: 0, cash_rounding_minor: 2 });
        expect(closure.breakdowns.refund_ids).toStrictEqual([]);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z3: mixed counts only till money and its share of tax', async () => {
        const session = await open(), order = sale(session.id, 2);
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 300 }, 800, webTax)], float + 1005 - 300);
        expectIdentity(closure, 639, 64);
        expect(closure.period_refunds_total_minor).toBe(300);
        expect(closure.breakdowns).toMatchObject({ refunds_tax_minor: 27, refund_count: 1 });
        expect(closure.variance.cash).toBe(0);
      });

      it('Z4: a mixed refund apportions two rates', async () => {
        const session = await open(), order = sale(session.id, 2);
        const tax = { taxMinor: 150, rates: [webTax.rates[0], { code: 'PST', ratePpm: 50_000, netMinor: 1000, taxMinor: 50 }] };
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 1000 }, 1150, tax)], float + 1005 - 1000);
        expectIdentity(closure, -18, 21);
        expect(closure.breakdowns.tax_rates).toMatchObject({ '100000:': { net_minor: 447, tax_minor: 44 }, '50000:PST': { net_minor: -465, tax_minor: -23 } });
        expect(closure.breakdowns.refunds_tax_minor).toBe(70);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z5: a mixed v2 refund excludes rounding from the till weight', async () => {
        const session = await open(), order = sale(session.id, 2);
        const tax = { taxMinor: 100, rates: [{ ...webTax.rates[0], netMinor: 1002 }] };
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 300 }, 800, tax, -2)], float + 1005 - 300);
        expectIdentity(closure, 637, 64);
        expect(closure.period_refunds_total_minor).toBe(300);
        expect(closure.breakdowns).toMatchObject({ cash_rounding_minor: 4, refunds_tax_minor: 27 });
        expect(closureDrawerLedger(closure)).toMatchObject({ cashRefundsMinor: 300, expectedMinor: float + 1005 - 300 });
        expect(closure.variance.cash).toBe(0);
      });

      it('Z6: a late own-only refund does not appear on B', async () => {
        const { closure } = await lateOnB(0, (_order, sessionId) => ({ ...webRefund(sessionId, {}, 1100, webTax), status: 'pending' }));
        expectOwnFigures(closure);
        expect(closure.breakdowns).not.toHaveProperty('late_refunds');
        expect(closure.till_expected.cash).toBe(float + 1005);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z7: a late mixed refund lists only its till share on B', async () => {
        const { a: sessionId, closure } = await lateOnB(0, (_order, earlier) => ({ ...webRefund(earlier, { cash: 300 }, 800, webTax), status: 'pending' }));
        expectOwnFigures(closure);
        expect(closure.breakdowns.late_refunds).toStrictEqual([{ refund_id: 'web-refund', order_id: 'web-order', session_id: sessionId,
          by_method: { cash: 300 }, amount_minor: 300, tax_minor: 27, tax_rates: [{ rate_ppm: 100_000, net_minor: 273, tax_minor: 27 }] }]);
        expect(closureDrawerLedger(closure)).toMatchObject({ lateCashRefundsMinor: 300, cashRefundsMinor: 0, expectedMinor: float + 1005 - 300 });
        expect(closure.till_expected.cash).toBe(float + 1005 - 300);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z8: missing tax on an own-only refund does not mark the Z partial', async () => {
        const session = await open(), order = sale(session.id, 2);
        const closure = await close(session.id, [order], [webRefund(session.id, {}, 1100, undefined)], float + 1005);
        expectIdentity(closure, 912, 91);
        expect(closure.breakdowns.refund_count).toBe(0);
        expect(closure.variance.cash).toBe(0);
      });

      it('Z9: fractional rate net keeps the full tax and marks it partial', async () => {
        const session = await open(), order = sale(session.id, 2);
        const tax = { taxMinor: 100, rates: [{ ...webTax.rates[0], netMinor: 1000.5 }] };
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 300 }, 800, tax)], float + 1005 - 300);
        expect(closure.breakdowns).toMatchObject({ refunds_tax_partial: true, refunds_tax_minor: 100 });
        expect(closure.variance.cash).toBe(0);
      });

      it('Z10 (#2029): a mixed refund with no tax record marks the Z partial and adds no refund tax', async () => {
        const session = await open(), order = sale(session.id, 2);
        const closure = await close(session.id, [order], [webRefund(session.id, { cash: 300 }, 800, undefined)], float + 1005 - 300);
        expect(closure.breakdowns.refunds_tax_partial).toBe(true);
        expect(closure.period_refunds_total_minor).toBe(300);
        expect(closure.variance.cash).toBe(0);
        expect(closure.breakdowns.refunds_tax_minor ?? 0).toBe(0);
      });

      it('Z11 (#2029): a late mixed refund with no tax record is listed partial, with no tax', async () => {
        const { closure } = await lateOnB(0, (_order, earlier) => ({ ...webRefund(earlier, { cash: 300 }, 800, undefined), status: 'pending' }));
        const entries = closure.breakdowns.late_refunds as Array<Record<string, unknown>>;
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ by_method: { cash: 300 }, amount_minor: 300, tax_partial: true });
        expect(entries[0]).not.toHaveProperty('tax_minor');
        expect(entries[0]).not.toHaveProperty('tax_rates');
      });
    });

    it('L1: a late cash refund (R = 0) lowers B\'s expected cash, keeps B\'s own figures and lists its tax by rate', async () => {
      const { a, b, atClose, closure, applied, order } = await lateOnB(0, (order, a) => {
        const made = withAmounts(refund(order, a, 2), { cash: 1000 });
        made.tax = tenTimes(1000);
        return made;
      });
      expect(closure.till_expected.cash).toBe(float + 1005 - 1000);
      expect(closure.variance.cash).toBe(0);
      expectOwnFigures(closure);
      expect(closure.breakdowns.late_refunds).toStrictEqual([{
        refund_id: applied.id, order_id: order.id, session_id: a, by_method: { cash: 1000 }, amount_minor: 1000,
        tax_minor: 91, tax_rates: [{ rate_ppm: 100_000, net_minor: 909, tax_minor: 91 }],
      }]);
      expect(applied.sessionId).toBe(a);
      expect(applied.appliedSessionId).toBe(b);
      // Not counted on A: A's Z had it pending, and A's expected leaves the stamped refund out.
      expect(atClose.till_expected.cash).toBe(float + 1002);
      expect(atClose.breakdowns.pending_refund_ids).toStrictEqual([applied.id]);
      expect(deriveExpected({ session: { id: a, countedFloatMinor: float }, ledgerRowsBySession: [], movements: [], refunds: [applied] }))
        .toStrictEqual({ cash: float });
    });

    it('L2 (desk): a late v2 refund of 1005 (exact 1003, R = 2) leaves B\'s expected equal to its count', async () => {
      const { a, closure, applied } = await lateOnB(2, (order, a) => refund(order, a, 2));
      expect(applied.envelope.payload.cashRoundingMinor).toBe(2);
      expect(closure.counted.cash).toBe(float + 1005 - 1005);
      expect(closure.till_expected.cash).toBe(closure.counted.cash);
      expect(closure.variance.cash).toBe(0);
      expectOwnFigures(closure);
      expect(closure.breakdowns.late_refunds).toStrictEqual([{
        refund_id: applied.id, order_id: applied.orderId, session_id: a, by_method: { cash: 1005 }, amount_minor: 1005,
        tax_minor: 91, tax_rates: [{ rate_ppm: 100_000, net_minor: 912, tax_minor: 91 }], cash_rounding_minor: -2,
      }]);
    });

    it('L3: a refund applied while its own session is open counts there as today, unstamped', async () => {
      const { id } = await open();
      const order = sale(id, -2);
      const own = refund(order, id, 2);
      const closure = await close(id, [order], [own]);
      expect(own).not.toHaveProperty('appliedSessionId');
      expect(closure.period_refunds_total_minor).toBe(1000);
      expect(closure.till_expected.cash).toBe(float);
      expect(closure.breakdowns).not.toHaveProperty('cash_rounding_minor');
      expectIdentity(closure, 0, 0);
      expect(closure.breakdowns.refund_ids).toStrictEqual([own.id]);
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
    });

    it('L4: a late card refund lowers B\'s card expected and leaves its cash alone', async () => {
      const { closure } = await lateOnB(0, (order, a) => {
        const made = withAmounts(refund(order, a, 2), { card: 1000 });
        made.envelope.payload.destination = 'original_method';
        made.tax = tenTimes(1000);
        return made;
      });
      expect(closure.till_expected).toEqual({ cash: float + 1005, card: -1000 });
      expectOwnFigures(closure);
      const [entry] = closure.breakdowns.late_refunds as Array<Record<string, unknown>>;
      expect(entry).toMatchObject({ by_method: { card: 1000 }, amount_minor: 1000, tax_minor: 91 });
      expect(entry).not.toHaveProperty('cash_rounding_minor');
    });

    it('L5: an applied answer stored without openSessionId counts as today: not on B', async () => {
      const { closure, applied } = await lateOnB(0, (order, a) => withAmounts(refund(order, a, 2), { cash: 1000 }), false);
      expect(applied).not.toHaveProperty('appliedSessionId');
      expect(closure.till_expected.cash).toBe(float + 1005);
      expect(closure.variance.cash).toBe(0);
      expectOwnFigures(closure);
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
    });

    it('L6: a late split refund (cash 600 + card 400, v1, no tax) is partial tax with no rounding', async () => {
      const { closure } = await lateOnB(0, (order, a) => {
        const made = withAmounts(refund(order, a, 1), { cash: 600, card: 400 });
        delete made.tax;
        return made;
      });
      expect(closure.till_expected).toEqual({ cash: float + 1005 - 600, card: -400 });
      expect(closure.variance.cash).toBe(0);
      expectOwnFigures(closure);
      const [entry] = closure.breakdowns.late_refunds as Array<Record<string, unknown>>;
      expect(entry).toMatchObject({ by_method: { cash: 600, card: 400 }, amount_minor: 1000, tax_partial: true });
      expect(entry).not.toHaveProperty('cash_rounding_minor');
      expect(entry).not.toHaveProperty('tax_minor');
      expect(entry).not.toHaveProperty('tax_rates');
    });

    it('L7: a refund of A still pending at B\'s close changes nothing on either Z', async () => {
      const a = await open();
      const order = sale(a.id, 0);
      const pending: PosRefund = { ...withAmounts(refund(order, a.id, 2), { cash: 1000 }), status: 'pending' };
      const atClose = await close(a.id, [order], [pending], float + 1002);
      const b = await open();
      const closure = await close(b.id, [order, sale(b.id, 2)], [pending], float + 1005);
      expect(closure.till_expected.cash).toBe(float + 1005);
      expectOwnFigures(closure);
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
      expect(closure.breakdowns.pending_refund_ids).toStrictEqual([]);
      expect(atClose.breakdowns.pending_refund_ids).toStrictEqual([pending.id]);
      const storedA = (await db.closures.findOne(a.id).exec())!.toJSON();
      expect(storedA.breakdowns.pending_refund_ids).toStrictEqual([pending.id]);
    });

    it('L8: A\'s first Z, written after the stamp, leaves out its own refund stamped for B', async () => {
      const a = await open();
      const order = sale(a.id, 2);
      const stamped: PosRefund = { ...refund(order, a.id, 2), appliedSessionId: 'session-b' };
      expect(stamped.envelope.payload.cashRoundingMinor).toBe(2);
      expect(stamped.tax?.rates).toHaveLength(1);
      const closure = await close(a.id, [order], [stamped], float + 1005);
      expect(closure.till_expected.cash).toBe(float + 1005);
      expect(closure.variance.cash).toBe(0);
      expectOwnFigures(closure);
      expect(Object.values(closure.breakdowns.tax_rates as object)).toEqual([expect.objectContaining({ net_minor: 912, tax_minor: 91 })]);
      expect(closure.breakdowns).not.toHaveProperty('late_refunds');
      expect(closure.breakdowns).not.toHaveProperty('refunds_tax_partial');
    });
  });
});

describe('refund tax on the Z (ADR-097)', () => {
  const gst = { code: 'GST', ratePpm: 100_000 }, pst = { code: 'PST', ratePpm: 50_000 };
  const single = [{ id: 'A', quantity: 1, rate: gst }];
  const mixed = [{ id: 'A', quantity: 2, rate: gst }, { id: 'B', quantity: 1, rate: pst }];
  const fullTax = { taxMinor: 100, rates: [{ ...gst, netMinor: 1000, taxMinor: 100 }] };
  const storeLines = [{ id: 'A', quantity: 2, totalMinor: 2000, taxMinor: 200 }, { id: 'B', quantity: 1, totalMinor: 1000, taxMinor: 50 }];
  const request = [{ orderLineId: 'A', quantity: 1, restock: false }];

  async function closeSale(lines: typeof single, refund?: { tax?: PosRefund['tax']; adjustmentMinor?: number }) {
    await ensureRegister(db.register_sessions, 'web');
    const session = await openSession(db.register_sessions, input);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 100_000 } });
    for (const { id, quantity, rate } of lines) {
      builder.addLine({ productId: id, name: id, quantity, unitPrice: { amount: 1000, currency: 'EUR' }, taxRates: [rate] });
    }
    builder.addPayment({ method: 'cash', sessionId: session.id, amountMinor: builder.getSnapshot().totalMinor });
    const order = { ...finalizeOrder(builder.getSnapshot()), sessionId: session.id };
    const refunds: PosRefund[] = [];
    let counted = input.countedFloatMinor + order.totalMinor;
    if (refund) {
      const { tax, adjustmentMinor = 0 } = refund;
      const totalMinor = 1100 + adjustmentMinor, createdAt = order.createdAt;
      const { registerId } = input, sessionId = session.id, orderId = order.id;
      refunds.push({ id: 'refund', commandId: 'command', orderId, sessionId, registerId, createdAt, updatedAt: createdAt,
        status: 'applied', ...(tax ? { tax } : {}), result: { byMethod: { cash: totalMinor }, totalMinor, refunds: [] },
        envelope: { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
          payload: { clientRefundId: 'refund', orderId, sessionId, registerId, createdAt, lines: request, shippingMinor: 0,
            adjustmentMinor, totalMinor, destination: 'cash', reason: 'Return' } } });
      counted -= totalMinor;
    }
    const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted } });
    const { breakdowns } = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store',
      session: closed, counted, otherTenders: {}, movements: [], orders: [order], refunds, softwareVersion: '1.0.0' });
    const rates = breakdowns.tax_rates as Record<string, { net_minor: number; tax_minor: number; gross_minor: number }>;
    return { order, breakdowns, rates };
  }

  it('B1: a taxed sale fully refunded in the same session leaves its tax_rates row at 0', async () => {
    const { breakdowns, rates } = await closeSale(single, { tax: fullTax });
    expect(Object.keys(rates)).toEqual(['100000:GST']);
    expect(rates['100000:GST']).toMatchObject({ net_minor: 0, tax_minor: 0, gross_minor: 0 });
    expect(breakdowns.refunds_tax_minor).toBe(100);
    expect(breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
    expect(breakdowns).not.toHaveProperty('refunds_tax_partial');
  });

  it("B4: after a partial mixed-rate refund, the Z's per-rate table is the lines' own", async () => {
    const lines = storeLines.map((line, index) => ({ ...line, taxLines: [{ ...mixed[index].rate, amountMinor: line.taxMinor }] }));
    const { order, breakdowns, rates } = await closeSale(mixed, { tax: refundTaxOf({ lines, refunds: [], request }) });
    expect(rates['100000:GST']).toMatchObject({ net_minor: 1000, tax_minor: 100, gross_minor: 1100 });
    expect(rates['50000:PST']).toMatchObject({ net_minor: 1000, tax_minor: 50, gross_minor: 1050 });
    expect(breakdowns.refunds_tax_minor).toBe(100);
    expect(breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
    expect(breakdowns).not.toHaveProperty('refunds_tax_partial');
    expect(Object.values(rates).reduce((sum, row) => sum + row.tax_minor, 0) - Number(breakdowns.refunds_tax_unassigned_minor ?? 0))
      .toBe(order.taxMinor - Number(breakdowns.refunds_tax_minor));
  });

  it('B3: a refund with no rates adds to refunds_tax_unassigned_minor and sets refunds_tax_partial', async () => {
    const { breakdowns, rates } = await closeSale(single, { tax: { taxMinor: 100 } });
    expect(rates['100000:GST']).toMatchObject({ net_minor: 1000, tax_minor: 100, gross_minor: 1100 });
    expect(breakdowns).toMatchObject({ refunds_tax_minor: 100, refunds_tax_unassigned_minor: 100, refunds_tax_partial: true });
  });

  it('B8: on a partial mixed-rate refund with no rows, row tax minus unassigned equals sales tax minus refund tax', async () => {
    const tax = refundTaxOf({ lines: storeLines, refunds: [], orderTaxLines: [gst, pst], request });
    const { order, breakdowns, rates } = await closeSale(mixed, { tax });
    expect(breakdowns.refunds_tax_unassigned_minor).toBe(100);
    expect(Object.values(rates).reduce((sum, row) => sum + row.tax_minor, 0) - Number(breakdowns.refunds_tax_unassigned_minor))
      .toBe(order.taxMinor - Number(breakdowns.refunds_tax_minor));
  });

  it('B5: an adjustment or a refund with no tax sets refunds_tax_partial; a session with no refunds has none of the new keys', async () => {
    const adjusted = await closeSale(single, { tax: fullTax, adjustmentMinor: 200 });
    expect(adjusted.breakdowns.refunds_tax_partial).toBe(true);
    expect(adjusted.breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
    const legacy = await closeSale(single, {});
    expect(legacy.breakdowns.refunds_tax_partial).toBe(true);
    expect(legacy.breakdowns).not.toHaveProperty('refunds_tax_minor');
    const { breakdowns, rates } = await closeSale(single);
    expect(breakdowns).not.toHaveProperty('refunds_tax_partial');
    expect(breakdowns).not.toHaveProperty('refunds_tax_unassigned_minor');
    expect(breakdowns).not.toHaveProperty('refunds_tax_minor');
    expect(Object.keys(rates)).toEqual(['100000:GST']);
    expect(rates['100000:GST']).toMatchObject({ net_minor: 1000, tax_minor: 100, gross_minor: 1100 });
  });

  it('B9: a refund rate whose code matches no row takes the one row at its rate', async () => {
    const { rates } = await closeSale(single, { tax: { taxMinor: 100, rates: [{ ratePpm: 100_000, netMinor: 1000, taxMinor: 100 }] } });
    expect(Object.keys(rates)).toEqual(['100000:GST']);
    expect(rates['100000:GST'].tax_minor).toBe(0);
  });

  it('B10: a refund rate with no row at it becomes its own negative row', async () => {
    const { rates } = await closeSale(single, { tax: { taxMinor: 50, rates: [{ ...pst, netMinor: 1000, taxMinor: 50 }] } });
    expect(rates['50000:PST']).toMatchObject({ net_minor: -1000, tax_minor: -50, gross_minor: -1050 });
    expect(rates['100000:GST']).toMatchObject({ net_minor: 1000, tax_minor: 100, gross_minor: 1100 });
  });

  it('B11: with two rows at a rate and no code match, a refund rate becomes a new row', async () => {
    const lines = [{ id: 'A', quantity: 1, rate: gst }, { id: 'B', quantity: 1, rate: { code: 'HST', ratePpm: 100_000 } }];
    const { rates } = await closeSale(lines, { tax: { taxMinor: 100, rates: [{ code: 'XST', ratePpm: 100_000, netMinor: 1000, taxMinor: 100 }] } });
    expect(rates['100000:GST']).toMatchObject({ net_minor: 1000, tax_minor: 100 });
    expect(rates['100000:HST']).toMatchObject({ net_minor: 1000, tax_minor: 100 });
    expect(rates['100000:XST']).toMatchObject({ net_minor: -1000, tax_minor: -100 });
  });
});

describe('payments taken outside a session (no figure moves)', () => {
  const cashId = 'a0000000-0000-4000-8000-000000000001', restId = 'a0000000-0000-4000-8000-000000000002';
  const cardId = 'a0000000-0000-4000-8000-000000000003', stampedId = 'a0000000-0000-4000-8000-000000000004';
  // Taken before S1 opened: a parked one is listed, a completed one that no session counts is not.
  const takenAt = '2026-12-29T08:00:00.000Z', nine = '2026-12-29T09:00:00.000Z', ten = '2026-12-29T10:00:00.000Z', eleven = '2026-12-29T11:00:00.000Z';
  type Input = Partial<Parameters<typeof writeClosure>[0]>;
  const leg = (overrides: Partial<Payment> = {}) => ({ id: cashId, method: 'cash', amountMinor: 600, tenderedMinor: 600, changeMinor: 0,
    status: 'captured', takenAt, noSessionRegisterId: 'register', ...overrides }) as Payment;
  const card = (overrides: Partial<Payment> = {}) => leg({ id: cardId, method: 'external', tenderedMinor: undefined, changeMinor: undefined, ...overrides });
  /** The other part of the sale, taken in a session. */
  const rest = (sessionId: string, amountMinor = 400) => leg({ id: restId, amountMinor, tenderedMinor: amountMinor, takenAt: ten, sessionId, noSessionRegisterId: undefined });
  const draft = (payments: Payment[], extra = {}) => ({ id: 'sale', data: JSON.stringify({ payments, cashRoundings: [], currency: 'EUR', ...extra }) });
  function order(payments: Payment[], overrides: Partial<PosOrder> = {}): PosOrder {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
    const amount = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount, currency: 'EUR' } });
    return { ...finalizeOrder({ ...builder.getSnapshot(), payments, paidMinor: amount, balanceDueMinor: 0 }), saleId: 'sale', ...overrides };
  }
  async function open(registerId = 'register', openedAt = nine) {
    await ensureRegister(db.register_sessions, 'web');
    return (await openSession(db.register_sessions, { ...input, registerId, openedAt })).id;
  }
  async function close(id: string, extra: Input = {}) {
    const session = await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
    const { till_expected, breakdowns } = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
      counted: 10000, otherTenders: {}, movements: [], orders: [], currency: 'EUR', softwareVersion: '1.0.0', ...extra });
    return { expected: till_expected, list: breakdowns.taken_outside_session };
  }
  const row = (overrides = {}) => ({ payment_id: cashId, sale_id: 'sale', method: 'cash', amount_minor: 600, taken_at: takenAt, counted: false, ...overrides });

  it('NS1: a parked payment is on the next close, not counted', async () => {
    expect(await close(await open(), { drafts: [draft([leg()])] })).toEqual({ expected: { cash: 10000 }, list: [row()] });
  });

  it('NS2: completed in S2, it is on the close of S2, counted', async () => {
    expect(await close(await open())).toEqual({ expected: { cash: 10000 }, list: undefined });
    const s2 = await open('register', ten), sold = order([leg(), rest(s2)], { sessionId: s2 });
    expect(await close(s2, { orders: [sold], outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 11000 }, list: [row({ counted: true })] });
  });

  it('NS3: still parked when S2 closes, it is on that close, not counted', async () => {
    await close(await open());
    expect(await close(await open('register', ten), { drafts: [draft([leg()])] })).toEqual({ expected: { cash: 10000 }, list: [row()] });
  });

  it('NS4: listed at the close of S1 and completed in S2, it is listed again because S2 counts it', async () => {
    expect((await close(await open(), { drafts: [draft([leg()])] })).list).toEqual([row()]);
    const s2 = await open('register', ten), sold = order([leg(), rest(s2)], { sessionId: s2 });
    expect(await close(s2, { orders: [sold], outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 11000 }, list: [row({ counted: true })] });
  });

  it('NS5: a discarded sale keeps its payment on the list and says so', async () => {
    await close(await open());
    const s2 = await open('register', ten);
    const data = stampDiscarded(draft([leg()]).data, { at: ten, approvedBy: 'mgr', sessionId: s2 });
    expect(await close(s2, { drafts: [{ id: 'sale', data }] })).toEqual({ expected: { cash: 10000 }, list: [row({ discarded: true })] });
  });

  it('NS6: taken on R1, it is on the close of R1 and not on that of R2', async () => {
    const drafts = [draft([leg()])], r1 = await open('register'), r2 = await open('second');
    expect(await close(r2, { drafts })).toEqual({ expected: { cash: 10000 }, list: undefined });
    expect(await close(r1, { drafts })).toEqual({ expected: { cash: 10000 }, list: [row()] });
  });

  it('NS7: still parked after a close that listed it, it is not listed again', async () => {
    const drafts = [draft([leg()])];
    expect((await close(await open(), { drafts })).list).toEqual([row()]);
    expect(await close(await open('register', ten), { drafts })).toEqual({ expected: { cash: 10000 }, list: undefined });
  });

  it('NS8: a card payment is in the same list, parked and completed', async () => {
    const listed = row({ payment_id: cardId, method: 'external' });
    expect(await close(await open(), { drafts: [draft([card()])] })).toEqual({ expected: { cash: 10000 }, list: [listed] });
    const s2 = await open('register', ten), sold = order([card(), rest(s2)], { sessionId: s2 });
    expect(await close(s2, { orders: [sold], outsideSessionOrders: [sold] }))
      .toEqual({ expected: { cash: 10400, external: 600 }, list: [{ ...listed, counted: true }] });
  });

  it('NS9: a sale taken and completed with no session is on the next close, not counted', async () => {
    await close(await open());
    const sold = order([leg({ amountMinor: 1000, tenderedMinor: 1000, takenAt: nine })]);
    expect(await close(await open('register', ten), { outsideSessionOrders: [sold] }))
      .toEqual({ expected: { cash: 10000 }, list: [row({ amount_minor: 1000, taken_at: nine })] });
  });

  it('NS10: only marked payments are listed, by time', async () => {
    const s1 = await open();
    const payments = [leg({ takenAt: '2026-12-29T08:30:00.000Z' }), card({ amountMinor: 300 }), rest(s1, 100)];
    expect(await close(s1, { drafts: [draft(payments)] })).toEqual({ expected: { cash: 10100 }, list: [
      row({ payment_id: cardId, method: 'external', amount_minor: 300 }), row({ taken_at: '2026-12-29T08:30:00.000Z' })] });
  });

  it('NS11: taken on R1 and completed on R2, R2 lists it as counted and the next close of R1 as not counted', async () => {
    await close(await open('register'));
    const r2 = await open('second'), sold = order([leg({ takenAt: nine }), rest(r2)], { sessionId: r2 });
    expect(await close(r2, { orders: [sold], outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 11000 }, list: [row({ counted: true, taken_at: nine })] });
    expect(await close(await open('register', ten), { outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 10000 }, list: [row({ taken_at: nine })] });
  });

  it('NS15: lists what is left after money was paid back, and nothing once all of it was, or for a cancelled payment', async () => {
    const paidBack = (sold: PosOrder, amountMinor: number, paidBackMinor: number): PosOrder => ({ ...sold, payments: sold.payments.map((payment) =>
      payment.id === cashId ? { ...payment, amountMinor, paidBackMinor, paidBackKind: 'cash_returned' } : payment) });
    await close(await open());
    const drafts = (['voided', 'failed', 'pending'] as const).map((status) => ({ ...draft([card({ id: status, status })]), id: status }));
    expect(await close(await open('register', ten), { outsideSessionOrders: [paidBack(order([leg({ takenAt: nine })]), 0, 600)], drafts }))
      .toEqual({ expected: { cash: 10000 }, list: undefined });
    const s3 = await open('register', ten), partly = paidBack(order([leg(), rest(s3)], { sessionId: s3 }), 400, 200);
    expect(await close(s3, { orders: [partly], outsideSessionOrders: [partly] }))
      .toEqual({ expected: { cash: 10800 }, list: [row({ amount_minor: 400, counted: true })] });
  });

  it('NS16: an order completed before this register first opened is on no close of it', async () => {
    const sold = order([leg({ takenAt: '2026-12-28T08:00:00.000Z' })]), during = order([leg({ id: cardId, takenAt: nine })], { saleId: 'during' });
    const between = order([leg({ id: stampedId, takenAt: ten })], { saleId: 'between' });
    expect(await close(await open(), { outsideSessionOrders: [sold, during] }))
      .toEqual({ expected: { cash: 10000 }, list: [row({ payment_id: cardId, sale_id: 'during', taken_at: nine })] });
    expect(await close(await open('register', eleven), { outsideSessionOrders: [sold, during, between] }))
      .toEqual({ expected: { cash: 10000 }, list: [row({ payment_id: stampedId, sale_id: 'between', taken_at: ten })] });
    expect(await close(await open('register', eleven), { outsideSessionOrders: [sold, during, between] }))
      .toEqual({ expected: { cash: 10000 }, list: undefined });
  });

  it.each([
    ['taken over', 'superseded', 'register', ten, true], ['abandoned', 'abandoned', 'register', ten, true],
    ['the day before', 'superseded', 'register', '2026-12-28T10:00:00.000Z', false], ['another register', 'superseded', 'second', ten, false],
  ])('NS17: a payment completed after a session that ended without a report is named once: %s', async (_, status, endedRegister, paidAt, listed) => {
    const ended = await db.register_sessions.findOne(await open(endedRegister)).exec(true);
    await ended.incrementalPatch({ status: status as 'superseded' | 'abandoned' });
    const outsideSessionOrders = [order([leg({ takenAt: paidAt })])];
    const closeNext = async () => {
      const id = await open('register', eleven);
      return close(id, { outsideSessionOrders, registerSessions: await db.register_sessions.find().exec() });
    };
    expect(await closeNext()).toEqual({ expected: { cash: 10000 }, list: listed ? [row({ taken_at: paidAt })] : undefined });
    expect(await closeNext()).toEqual({ expected: { cash: 10000 }, list: undefined });
  });

  it.each<[string, Input]>([
    ['its draft', { drafts: [draft([leg()])] }], ['the live sale', { liveSaleId: 'sale', liveOutsideLegs: [leg()] }],
    ['a reopened copy', { drafts: [{ ...draft([leg({ id: cardId, reopened: true })]), id: 'refused' }] }],
  ])('one payment gives one row: the stored order wins over %s', async (_, copies) => {
    await close(await open());
    const s2 = await open('register', ten), sold = order([leg(), rest(s2)], { sessionId: s2 });
    expect(await close(s2, { orders: [sold], outsideSessionOrders: [sold], ...copies }))
      .toEqual({ expected: { cash: 11000 }, list: [row({ counted: true })] });
  });

  it('a live payment is listed on its sale; its saved copy answers when the app gives no live list', async () => {
    const drafts = [draft([leg({ id: stampedId })])];
    expect((await close(await open(), { drafts, liveSaleId: 'sale', liveOutsideLegs: [leg()] })).list).toEqual([row()]);
    expect((await close(await open('register', ten), { drafts, liveSaleId: 'sale' })).list).toEqual([row({ payment_id: stampedId })]);
  });

  it('names the currency only when it is not the closing report\'s', async () => {
    expect(await close(await open(), { drafts: [draft([leg()], { currency: 'usd' })] })).toEqual({ expected: { cash: 10000 }, list: [row({ currency: 'USD' })] });
  });

  // ADR-107: what completion writes on a payment the store is told was taken without a session.
  const told = (sold: PosOrder): PosOrder => ({ ...sold, payments: sold.payments.map((payment) => payment.noSessionRegisterId !== undefined && payment.sessionId === undefined
    ? { ...payment, sentWithoutSession: true as const } : payment) });
  const report = async (id: string) => (await db.closures.findOne(id).exec(true)).toMutableJSON();
  const toCheck = { syncStatus: 'applied' as const, warnings: [{ code: 'payment_capture_uncertain' as const, clientPaymentId: cardId, paymentIntentId: 'pi' }] };

  it('PW15: sales total, cash rounding and tax are those of the whole sale on one report', async () => {
    const s2 = await open(), builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1002, currency: 'EUR' } });
    builder.addPayment(leg(), { minor: -2 });
    builder.addPayment(rest(s2));
    const finalized = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true, paymentWithoutSession: 1 } });
    expect(finalized.payments.map((payment) => payment.sentWithoutSession)).toEqual([true, undefined]);
    const sold: PosOrder = { ...finalized, sessionId: s2 };
    expect((await close(s2, { orders: [sold], outsideSessionOrders: [sold] })).expected).toEqual({ cash: 10400 });
    const { period_sales_total_minor: sales, breakdowns } = await report(s2);
    const rates = Object.values(breakdowns.tax_rates as Record<string, { net_minor: number; tax_minor: number }>);
    const net = rates.reduce((sum, rate) => sum + rate.net_minor, 0), taxed = rates.reduce((sum, rate) => sum + rate.tax_minor, 0);
    expect([sales, breakdowns.cash_rounding_minor, net + taxed]).toEqual([1000, -2, 1002]);
    expect(sales - taxed - (breakdowns.cash_rounding_minor as number)).toBe(net);
  });

  it.each(['register', 'second'])('PW43: a sale refused on the report of S2 and completed again in S3, on %s, has its cash rounding once', async (register) => {
    const s2 = await open(), builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 100_000 } });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1002, currency: 'EUR' } });
    builder.addPayment(leg(), { minor: -2 });
    builder.addPayment(rest(s2));
    const finalized = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true, paymentWithoutSession: 1 } });
    const refused: PosOrder = { ...finalized, sessionId: s2, syncStatus: 'rejected' };
    await close(s2, { orders: [refused], outsideSessionOrders: [refused] });
    const s3 = await open(register), again: PosOrder = { ...finalized, id: 'again', sessionId: s3 };
    await close(s3, { orders: [again], outsideSessionOrders: [again] });
    const [two, three] = [await report(s2), await report(s3)];
    expect([two, three].map((z) => z.period_sales_total_minor)).toEqual([1000, 0]);
    expect([two, three].map((z) => z.breakdowns.cash_rounding_minor ?? 0)).toEqual([-2, 0]);
  });

  it('PW16: an uncertain card taken without a session is left out with its sale by the session that sold it', async () => {
    const s2 = await open(), sold = order([card(), rest(s2)], { sessionId: s2, ...toCheck });
    await close(s2, { orders: [told(sold)] });
    expect((await report(s2)).breakdowns.left_out).toEqual({ order_ids: [sold.id], payment_ids: [cardId] });
    expect((await report(s2)).period_sales_total_minor).toBe(400);
    expect((await report(s2)).breakdowns).not.toHaveProperty('taken_outside_session');
    const next = await open('register', ten), before = order([card(), rest(next)], { sessionId: next, ...toCheck });
    await close(next, { orders: [before] });
    expect((await report(next)).breakdowns.left_out).toEqual({ order_ids: [before.id], payment_ids: [cardId] });
  });

  it('PW17: a card to check taken without a session names the report that sold it, count and amount as before', async () => {
    const s1 = await open();
    await close(s1);
    const s2 = await open('register', ten), sold = order([card(), rest(s1)], { sessionId: s1, toCheckSessionId: s2, ...toCheck });
    await close(s2, { orders: [told(sold)] });
    expect((await report(s2)).breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 600,
      carried: [expect.objectContaining({ payment_id: cardId, session_id: s1, closure_number: 1, amount_minor: 600 })] });
    const s3 = await open('register', eleven);
    await close(s3, { orders: [{ ...sold, toCheckSessionId: s3 }] });
    expect((await report(s3)).breakdowns.cards_to_check).toMatchObject({ carried: [{ payment_id: cardId, session_id: s1 }] });
  });

  it('PW18: the open session that got the card to check from the store\'s answer lists it', async () => {
    const s2 = await open(), sold = told(order([card(), rest(s2)], { sessionId: s2, toCheckSessionId: s2, ...toCheck }));
    await close(s2, { orders: [sold] });
    expect((await report(s2)).breakdowns.cards_to_check).toEqual({ count: 1, amount_minor: 600 });
  });

  it.each([['before the first opening', {}], ['on another register', { noSessionRegisterId: 'second' }]])(
    'PW21: a payment sent without a session is listed by the session that sold it, taken %s', async (_, overrides) => {
      const s1 = await open(), sold = told(order([leg(overrides), rest(s1)], { sessionId: s1 }));
      expect(await close(s1, { orders: [sold], outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 10400 }, list: [row({ in_sales: true })] });
      expect((await report(s1)).period_sales_total_minor).toBe(1000);
    });

  it('PW22: a payment already in the sales total of an earlier report is not added to a later one', async () => {
    const s1 = await open(), first = told(order([leg(), rest(s1)], { sessionId: s1 }));
    expect((await close(s1, { orders: [first], outsideSessionOrders: [first] })).list).toEqual([row({ in_sales: true })]);
    const s2 = await open('register', ten), again = told(order([leg(), rest(s1)], { sessionId: s2 }));
    expect(await close(s2, { orders: [again], outsideSessionOrders: [again] })).toEqual({ expected: { cash: 10000 }, list: undefined });
    expect((await report(s2)).period_sales_total_minor).toBe(0);
  });

  it.each([['PW22: a payment an earlier report', 'register'], ['PW32: a payment a report of another register', 'second']])('%s only listed is listed again with its sale, and is in that sales total', async (_, registerId) => {
    expect((await close(await open(), { drafts: [draft([leg()])] })).list).toEqual([row()]);
    const s2 = await open(registerId, ten), sold = told(order([leg(), rest(s2)], { sessionId: s2 }));
    expect(await close(s2, { orders: [sold], outsideSessionOrders: [sold] })).toEqual({ expected: { cash: 10400 }, list: [row({ in_sales: true })] });
    expect((await report(s2)).period_sales_total_minor).toBe(1000);
  });
});
