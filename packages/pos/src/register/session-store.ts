/**
 * The register session's local write path: open, count, close, cash movements and the frozen
 * closure. Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c`.
 *
 * Everything here writes local-only collections (`schemas.ts`). WCPOS's outbox (`pending`,
 * `retryMovement`) moves to registers job c. A session's sales are the `pos_orders` documents
 * whose `sessionId` is the session's id, and their payments are its ledger rows, except non-cash
 * pay-page payments: the Z lists those by method, outside the drawer ledger.
 * A session's refunds are its applied `pos_refunds` records, when the app passes them (ADR-080 amendment 1). The frozen closure's money
 * breakdowns (`payment_methods`, `opening_float`, `movements`, `tax_rates`) are minor-unit
 * integers, the same convention as the closure row itself; `closure-document.ts` converts them
 * to the decimal strings its envelope carries.
 */
import type { RxCollection, RxError } from 'rxdb';
import { minorUnitDigits } from '@tallyui/core';
import { DEFAULT_TAX_ROUNDING } from '../tax/exact';
import { captureStates } from '../pos-order/capture-state';
import type { PosOrder } from '../pos-order/types';
import { adminRejectedOrderIds } from '../pos-order/admin-rejected';
import { markOtherSession } from '../pos-order/other-session';
import { replacedOrderIds } from '../pos-order/reopened';
import { countedSessionOf, countedTillPayments, drawerCountedPayments, excludedSale, paymentsToCheck, saleFigures, salePayments, tillPayments } from '../pos-order/till-payments';
import type { PosRefund } from '../refund/pos-refund';
import { readFresh } from '../rxdb';
import { discardedRecord, outsideSessionLegs, parkedCashRoundings, parkedCurrency, parkedTakenLegs } from '../order/order-drafts';
import { asTaken, heldByStoredOrder } from '../order/own-payments';
import { isTakenAt } from '../order/taken-at';
import type { CashRounding, Payment } from '../order/types';
import { cashReturnId, isCashReturnId } from './cash-return-id';
import { closureTenderChanges } from './closure-tender-changes';
import type { RegisterCommandCollection } from './register-commands';
import { closureFigures } from './closure-figures';
import { countEachSaleOnce, deriveExpected, heldPaymentsOf, inSalesElsewhere, ledgerPaymentIds, ledgerPayments, liveLedgerRows, pagePaymentRows, parkedLedgerRows, paymentLedgerRows, refundAmounts, refundOwedRows, refundsOfStandingSales, soldByClosure, soldOn, soldWithoutSession, terminalRefundsOwedRows, toCheckLedgerRows } from './expected';
import { closureRefunds, lateRefundRow, paymentMethodTotals } from './closure-payment-methods';
import { addSaleTax, lateCardPayments, taxRateKey } from './late-card-payments';
import { recordRegisterFact } from './facts';
import { splitPageRefunds } from './page-refunds';
import { refundOwnPaymentMinor, tillShareOfRefundTax } from './refund-till-share';
import { MAX_REASON_LENGTH } from './movement-input';
import { minorToDecimal } from './money';
import { countVariance } from './register-count.helpers';
import { advancePerpetual, markClosuresSwept, mintClosureNumber, mintUuid as uuid, readRegister, type RegisterHost } from './register-document';
import type { CashMovement, ClosedWithoutSale, Closure, RegisterSession } from './schemas';
import { sessionMoney } from './visiting-orders';

export type RegisterSessionCollection = RxCollection<RegisterSession>;
export type CashMovementCollection = RxCollection<CashMovement>;
export type ClosureCollection = RxCollection<Closure>;

export interface UnbookedPageSale {
  saleId: string; storeOrderId?: string; amountMinor: number; cashMinor: number; currency: string;
}

/** A held page sale is missing from the count. Its message can be shown to a cashier as it is. */
export class RegisterPageSaleNotBookedError extends Error {
  constructor(readonly sales?: UnbookedPageSale[]) {
    const amounts = sales?.map(({ currency, amountMinor, storeOrderId }) =>
      `${currency} ${minorToDecimal(amountMinor, minorUnitDigits(currency))}` + (storeOrderId ? ` (store order ${storeOrderId})` : ''));
    super(!amounts?.length
      ? "A sale paid on the store's page could not be added to this session. Wait a moment, then close again."
      : amounts.length === 1
        ? `A sale of ${amounts[0]}, paid on the store's page, cannot be added to this session. You can close the register without it.`
        : `${amounts.length} sales paid on the store's page cannot be added to this session: ${amounts.join(', ')}. You can close the register without them.`);
    this.name = 'RegisterPageSaleNotBookedError';
  }
}

export class RegisterSessionRequiredError extends Error {
  constructor() {
    super('register_session_not_open');
    this.name = 'RegisterSessionRequiredError';
  }
}

/** The session is closed, and a closed session is final: there's no server yet to refuse writes to it. */
export class RegisterSessionClosedError extends Error {
  constructor() {
    super('register_session_closed');
    this.name = 'RegisterSessionClosedError';
  }
}

/** A stored session status outside the known set (written by a later build); its message can be shown to a cashier as it is. */
export class RegisterNeedsUpgradeError extends Error {
  readonly code = 'REGISTER_NEEDS_UPGRADE';
  constructor() {
    super('This till has register data from a newer version of the app. Update the app to continue.');
    this.name = 'RegisterNeedsUpgradeError';
  }
}

/** Opening is refused while the register has a `conflict` session (ADR-078); its message can be shown to a cashier as it is. */
export class RegisterSessionConflictError extends Error {
  readonly code = 'REGISTER_SESSION_CONFLICT';
  /** `canTakeOver` false: the store cannot take over a register, so the message does not offer it. */
  constructor(canTakeOver = true) {
    super(canTakeOver ? 'This register is open on another till. Take it over or choose another register.'
      : 'This register is open on another till. Choose another register.');
    this.name = 'RegisterSessionConflictError';
  }
}

export class RegisterTakeOverError extends Error {
  constructor(readonly code: 'REGISTER_TAKEOVER_UNSUPPORTED' | 'REGISTER_TAKEOVER_PENDING') {
    super(code === 'REGISTER_TAKEOVER_UNSUPPORTED'
      ? 'This store cannot take over a register. Choose another register.'
      : 'Taking over this register is still waiting for the store.');
    this.name = 'RegisterTakeOverError';
  }
}

/** ADR-068 6a: movement amounts must be safe integers, positive for paid_in/paid_out and zero for no_sale. */
export class RegisterMovementAmountError extends Error {
  constructor(type: 'paid_in' | 'paid_out' | 'no_sale', amountMinor: number) {
    super(`movement_amount_invalid:${type}:${amountMinor}`);
    this.name = 'RegisterMovementAmountError';
  }
}

export class RegisterMovementReasonError extends Error {
  constructor() {
    super('movement_reason_invalid');
    this.name = 'RegisterMovementReasonError';
  }
}

export class RegisterMovementLinkedError extends Error {
  constructor() {
    super("This paid-out belongs to a cancelled payment, so it can't be undone.");
    this.name = 'RegisterMovementLinkedError';
  }
}

/**
 * The movement is recorded, on a session that closed while it was saved, and no closure is known
 * to count it, so it stays local on the till. The caller must not record it again; the server
 * refuses it once the closure exists (ADR-068 4). The message can be shown to a cashier as it is.
 */
export class RegisterMovementStrandedError extends Error {
  readonly id: string;
  readonly session_id: string;
  constructor(movement: { id: string; session_id: string }) {
    super('Recorded, but the session closed while saving. It may not be on this session\'s Z. Do not enter it again.');
    this.name = 'RegisterMovementStrandedError';
    this.id = movement.id;
    this.session_id = movement.session_id;
  }
}

/** Every move a session may make. `closed` and `abandoned` are terminal: nothing leaves them; everything else is refused.
 * No cashier move leaves `conflict` or `superseded`; the store's answers set them (ADR-078). */
const TRANSITIONS: Record<RegisterSession['status'], readonly RegisterSession['status'][]> = {
  open: ['counting', 'closed'],
  counting: ['open', 'closed'],
  closed: [],
  conflict: [],
  superseded: [],
  abandoned: [],
};

/** Whether this build knows the stored session status. */
export function isKnownSessionStatus(status: string): boolean {
  return Object.hasOwn(TRANSITIONS, status);
}

/**
 * The session as stored, by primary key, not a cached `findOne(id)`: a status write that skips that
 * query (a server sync) can't leave a live-session check stale (docs/rxdb/query-cache-reads.md). A
 * deleted document counts as missing.
 */
export async function readSession(sessions: RegisterSessionCollection, id: string) {
  const [stored] = await sessions.storageInstance.findDocumentsById([id], false);
  return stored;
}

/** The closure as stored, by primary key, not a cached `findOne(id)` (as `readSession`); `undefined` without `closures`. */
export async function readClosure(closures: ClosureCollection | undefined, id: string) {
  const [stored] = (await closures?.storageInstance.findDocumentsById([id], false)) ?? [];
  return stored;
}

async function requireLiveSession(sessions: RegisterSessionCollection, id: string) {
  const session = await readSession(sessions, id);
  if (!session) throw new RegisterSessionRequiredError();
  if (!isKnownSessionStatus(session.status)) throw new RegisterNeedsUpgradeError();
  if (session.status === 'closed') throw new RegisterSessionClosedError();
  if (session.status === 'abandoned') throw new RegisterSessionClosedError();
  return session;
}

export const openSessionSelector = { status: 'open' } as const;

/** The open session's id before a money action, or `RegisterSessionRequiredError`; `null` when sessions are off. */
export async function requireOpenSession(
  sessions: RegisterSessionCollection | undefined,
  registerId: string | null,
  enabled: boolean,
) {
  if (!enabled) return null;
  const session = await sessions?.findOne({ selector: { register_id: registerId ?? '', ...openSessionSelector } }).exec();
  if (!session) throw new RegisterSessionRequiredError();
  // This gate precedes money actions: a pre-action snapshot must not return after sync.
  await session.incrementalPatch({ server_expected: null, server_sales_count: null });
  return session.id;
}

// The one sanctioned way to set `PosOrder.sessionId`: verifies `sessionId` is live and returns
// the order stamped with it -- `finalizeOrder` is pure and never checks it. Refuses to re-stamp
// an order that already carries a different session's id.
export async function stampSession(order: PosOrder, sessionId: string, sessions: RegisterSessionCollection): Promise<PosOrder> {
  // Its money is in that closed session's closure (ADR-077), so it joins no session.
  if (order.countedInClosureOf !== undefined) return order;
  if (order.sessionId !== undefined && order.sessionId !== sessionId) throw new Error('session_already_stamped');
  const session = await requireLiveSession(sessions, sessionId);
  return markOtherSession({ ...order, sessionId: session.id });
}

/**
 * The orphan-stamp sweep (ADR-032, the #156 review). `stampSession`'s check and the app's insert
 * aren't atomic, so a close (a server close, which nothing local holds off) can land between them,
 * and the closure can freeze the session's orders before the insert lands: the order then carries
 * a closed session's `sessionId` but is on no Z. Each such order, whose session is closed and has
 * a closure that doesn't list it, becomes a late sale as `useSale` makes one: no `sessionId`,
 * `lateSessionId` set, and a `late-sale` fact. Never touched: the closure, an order it lists, an
 * order whose session has no closure yet, a late order and another register's orders. The decision
 * is made again on the stored order, so a repeat or concurrent sweep patches it once. Returns the
 * ids it patched.
 *
 * Bounded by `swept_closure_ids` on the register document (the #158 follow-ups): a closure already
 * in that set is never re-checked, so a repeat sweep with no new closure makes no `pos_orders`
 * query. The closure lists the "never touched" rules read still come from `readFresh`. Ids join
 * the set only after their orders are patched, so a crash in between just leaves that closure
 * unswept for the next run; the patch above is already idempotent.
 *
 * The bound alone leaves a hole: `writeClosure` can freeze a closure before an insert racing the
 * close lands, so a sweep run right after finds nothing there yet; marking that closure swept at
 * once would then hide the insert forever. So an id joins the set only once its closure is past
 * `SWEEP_GRACE_MS`; until then every sweep re-checks it (cheap: few closures are that recent).
 * `full` (the app-start sweep) ignores the set outright, so even a save that hangs past the grace
 * and lands after its closure is marked swept is still caught, on the next start.
 */
export const SWEEP_GRACE_MS = 10 * 60_000;

export async function sweepOrphanStamps({ sessions, closures, orders, registerId, register, storeKey, full = false }: {
  sessions: RegisterSessionCollection; closures: ClosureCollection; orders: RxCollection<PosOrder>; registerId: string;
  register: RegisterHost; storeKey: string;
  /** Ignores `swept_closure_ids` and checks every closure of this register: the app-start sweep. */
  full?: boolean;
}) {
  const closed = new Set((await readFresh(sessions, { selector: { register_id: registerId, status: 'closed' } })).map(({ id }) => id));
  const swept = new Set((await readRegister(register))?.stores[storeKey]?.registers?.[registerId]?.swept_closure_ids);
  const unswept = (await readFresh(closures, { selector: { register_id: registerId } }))
    .filter((closure) => closed.has(closure.session_id) && (full || !swept.has(closure.id)));
  const frozen = new Map(unswept.map((closure) => [closure.session_id, new Set(closure.order_ids)]));
  const patched: string[] = [];
  if (!frozen.size) return patched;
  for (const { id, sessionId, cashierRef } of await readFresh(orders, { selector: { sessionId: { $in: [...frozen.keys()] } } })) {
    if (!sessionId || frozen.get(sessionId)?.has(id) !== false) continue;
    let late = false;
    await (await orders.findOne(id).exec())?.incrementalModify((doc) => {
      late = doc.sessionId === sessionId && doc.lateSessionId === undefined;
      if (!late) return doc;
      delete doc.sessionId;
      return markOtherSession({ ...doc, lateSessionId: sessionId });
    });
    if (!late) continue;
    patched.push(id);
    try {
      // As `useSale`'s late path: the cashier by ref only, with no display name.
      recordRegisterFact({ kind: 'late-sale', orderId: id, sessionId, registerId, actor: { id: cashierRef ?? '', name: '' } });
    } catch {
      // The logger calls the app's sinks unguarded; the order is already patched.
    }
  }
  // Only a closure past the grace joins the set, and only once every one of this batch's orders is
  // patched: a crash before this write just leaves it unswept, and the next sweep re-checks it,
  // patching nothing twice.
  const now = Date.now();
  const markSwept = unswept.filter((closure) => now - new Date(closure.closed_at).getTime() >= SWEEP_GRACE_MS).map(({ id }) => id);
  if (markSwept.length) await markClosuresSwept(register, storeKey, registerId, markSwept);
  return patched;
}

/**
 * `yyyy-MM-dd` of a GMT instant in an IANA `timezone`, or in the device's own zone for
 * `'device'`. `Intl` rather than WCPOS's `date-fns`, so no dependency is added.
 */
export function businessDayOf(atGmt: string, timezone: string) {
  const at = new Date(atGmt.endsWith('Z') ? atGmt : `${atGmt}Z`);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone === 'device' ? undefined : timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}

/** Set once `openSession` has warned about a missing `storeKey`, so it warns once per module instance. */
let warnedNoStoreKey = false;

export class RegisterOpeningCountBelowHeldError extends Error {
  constructor() {
    super('The count is less than the cash taken before this session opened. Count the drawer again.');
    this.name = 'RegisterOpeningCountBelowHeldError';
  }
}

export function openSession(
  sessions: RegisterSessionCollection,
  input: {
    id?: string;
    registerId: string;
    expectedFloatMinor: number | null;
    countedFloatMinor: number;
    held?: { cashMinor: number; orderIds: readonly string[] };
    /** The cashier confirmed a count below the held cash, so the float is zero. */
    acceptBelowHeld?: boolean;
    /** The clock question the cashier opened past. */
    openingClock?: RegisterSession['opening_clock'];
    openedBy: string;
    /** The store's day, not the device's UTC day. */
    businessDay: { year: number; month: number; day: number };
    /** The moment the business day was taken from, as ISO UTC. Default: now. */
    openedAt?: string;
    /**
     * @deprecated when omitted. Omitting storeKey is deprecated: a session without one writes closures that count as
     * any store's. It becomes required at the next major.
     */
    storeKey?: string | null;
  },
) {
  if ((input.storeKey ?? null) === null && !warnedNoStoreKey) {
    let production = false;
    try {
      production = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV === 'production';
    } catch {
      // A host whose `process` getter throws is treated as not production.
    }
    if (!production) {
      warnedNoStoreKey = true;
      console.warn("[@tallyui/pos] openSession without storeKey is deprecated: its closures count as any store's. " +
        'Pass storeKey; it becomes required at the next major.');
    }
  }
  const { held, countedFloatMinor } = input;
  const heldCashMinor = held ? held.cashMinor : 0;
  if (!Number.isSafeInteger(heldCashMinor) || heldCashMinor < 0 ||
      (input.acceptBelowHeld ? !Number.isSafeInteger(countedFloatMinor) || countedFloatMinor < 0 : countedFloatMinor < heldCashMinor)) {
    return Promise.reject(new RegisterOpeningCountBelowHeldError());
  }
  const float = Math.max(0, countedFloatMinor - heldCashMinor);
  const { year, month, day } = input.businessDay;
  return sessions.insert({
    id: input.id ?? uuid(),
    register_id: input.registerId,
    store_key: input.storeKey ?? null,
    status: 'open',
    opened_at_gmt: input.openedAt ?? new Date().toISOString(),
    opened_by: input.openedBy,
    business_day: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    expected_float_minor: input.expectedFloatMinor,
    counted_float_minor: float,
    opening_counted_minor: heldCashMinor > 0 ? countedFloatMinor : null,
    opening_held_minor: heldCashMinor > 0 ? heldCashMinor : null,
    opening_held_order_ids: held && heldCashMinor > 0 ? [...held.orderIds] : null,
    opening_clock: input.openingClock ?? null,
    opening_variance_minor:
      input.expectedFloatMinor === null ? null : countVariance(float, input.expectedFloatMinor),
  });
}

async function transition(
  sessions: RegisterSessionCollection,
  id: string,
  status: RegisterSession['status'],
  extra: Partial<RegisterSession> = {},
) {
  const row = await sessions.findOne(id).exec();
  if (!row) throw new RegisterSessionRequiredError();
  // A repeat close is a no-op that returns the closed session unchanged, not an error: it is what
  // a retry after a lost response needs, and it must not overwrite the count, time or actor.
  if (row.status === 'closed' && status === 'closed') return row;
  const at = new Date().toISOString();
  // The guard runs again on the latest document, so a racing write can't slip past it.
  return row.incrementalModify((doc) => {
    if (!isKnownSessionStatus(doc.status)) throw new RegisterNeedsUpgradeError();
    if (doc.status === 'closed' && status === 'closed') return doc;
    if (doc.status === 'closed') throw new RegisterSessionClosedError();
    if (status === 'closed' && doc.opening_held_order_ids?.length && extra.closed_without === undefined) throw new RegisterPageSaleNotBookedError();
    if (!TRANSITIONS[doc.status].includes(status)) throw new Error(`invalid_session_transition:${doc.status}->${status}`);
    return {
      ...doc, ...extra,
      status,
      pending_status: status,
      status_at: at,
      ...(status === 'counting' ? { counting_started_at_gmt: at } : {}),
      ...(status === 'closed' ? { closed_at_gmt: at } : {}),
    };
  });
}

export const startCounting = (sessions: RegisterSessionCollection, id: string) => transition(sessions, id, 'counting');
export const backToSelling = (sessions: RegisterSessionCollection, id: string) => transition(sessions, id, 'open');

/**
 * Closes the session with its counted tenders (minor units); `timezone` dates a session opened
 * without a business day. `approvedBy`, the manager who approved the count, is written in the same
 * write as the close, and a repeat close keeps the first close's approver as it keeps its count.
 * `approval`, the store's opaque proof (ADR-082), is written to `approver_token` in the same
 * write; it never reaches the closure or its breakdowns. `note`, the cashier's note on the count, is
 * written with the count (blank is stored as null); a repeat close keeps the first close's note, as it keeps its count.
 */
export async function closeSession(
  sessions: RegisterSessionCollection,
  id: string,
  input: { counted: Record<string, number>; closedBy?: string; approvedBy?: string; approval?: string; timezone?: string; note?: string; closedWithout?: readonly ClosedWithoutSale[] },
) {
  const session = await sessions.findOne(id).exec();
  if (!session) throw new RegisterSessionRequiredError();
  return transition(sessions, id, 'closed', {
    business_day: session.business_day || businessDayOf(session.opened_at_gmt, input.timezone ?? 'device'),
    counted: input.counted,
    closed_by: input.closedBy ?? null,
    ...(input.closedWithout && { closed_without: input.closedWithout.length ? input.closedWithout : null }),
    count_note: input.note?.trim() || null,
    ...(input.approvedBy ? { approved_by: input.approvedBy } : {}),
    ...(input.approval ? { approver_token: input.approval } : {}),
    closure_id: id,
  });
}

/**
 * Records a movement on a session that is `open` or `counting`; a closed or missing one is refused.
 * A close that races the insert ends in `RegisterSessionClosedError` (removed) or
 * `RegisterMovementStrandedError` (kept; don't record it again).
 */
export async function recordMovement(
  sessions: RegisterSessionCollection,
  movements: CashMovementCollection,
  closures: ClosureCollection,
  input: { id?: string; sessionId: string; type: 'paid_in' | 'paid_out' | 'no_sale'; amountMinor: number; reason: string; actor: string },
) {
  if (
    !Number.isSafeInteger(input.amountMinor) ||
    ((input.type === 'paid_in' || input.type === 'paid_out') && input.amountMinor <= 0) ||
    (input.type === 'no_sale' && input.amountMinor !== 0)
  ) throw new RegisterMovementAmountError(input.type, input.amountMinor);
  const reasonLength = input.reason.trim().length;
  if (reasonLength === 0 || reasonLength > MAX_REASON_LENGTH) throw new RegisterMovementReasonError();
  await requireLiveSession(sessions, input.sessionId);
  const row = await movements.insert({
    id: input.id ?? uuid(),
    session_id: input.sessionId,
    type: input.type,
    amountMinor: input.amountMinor,
    reason: input.reason.trim(),
    created_by: input.actor,
    created_at_gmt: new Date().toISOString(),
  });
  // Not atomic with the check above, so a close can land between the check and the insert. Once
  // the insert has succeeded, the movement is recorded, and the store never deletes a cash record
  // it cannot prove is uncounted (ADR-032):
  // - a closure row that lists it counts it, so it's returned;
  // - a closure row that doesn't list it proves it uncounted, because a closure is frozen, so it's
  //   removed and refused, and the cashier records it again in the next session;
  // - with no closure row yet nothing is proven: `writeClosure` freezes the movements its caller
  //   collected, not this collection, and reserves that draft on the register document before
  //   inserting the row, so a caller's array or the reservation may already hold it. It's kept and
  //   flagged stranded: it stays local on the till; the server refuses it once the closure exists.
  // If the re-read or the lookup fails, the outcome is unknown, so it's returned as recorded.
  let counted: readonly string[] | undefined;
  try {
    const after = await readSession(sessions, input.sessionId);
    if (after?.status !== 'closed') return row;
    counted = (await closures.findOne(input.sessionId).exec())?.movement_ids;
  } catch {
    return row;
  }
  if (!counted) throw new RegisterMovementStrandedError(row);
  if (counted.includes(row.id)) return row;
  try {
    await row.remove();
  } catch {
    throw new RegisterMovementStrandedError(row);
  }
  throw new RegisterSessionClosedError();
}

export async function findCashReturn(
  movements: CashMovementCollection, sessions: RegisterSessionCollection, closures: ClosureCollection,
  commands: RegisterCommandCollection | undefined, paymentId: string,
): Promise<{ state: 'recorded'; row: CashMovement } | { state: 'unproven'; row?: CashMovement } | { state: 'free'; attempt: number }> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = cashReturnId(paymentId, attempt);
    const [row] = await movements.storageInstance.findDocumentsById([id], false);
    if (!row) {
      // A removed movement's command key cannot be sent again.
      if (commands && (await commands.storageInstance.findDocumentsById([`movement.record:${id}`], false)).length) continue;
      return { state: 'free', attempt };
    }
    if (row.voided_by) continue;
    if ((await readSession(sessions, row.session_id))?.status === 'closed') {
      const closure = await readClosure(closures, row.session_id);
      if (!closure) return { state: 'unproven', row };
      if (!closure.movement_ids.includes(id)) continue;
    }
    return { state: 'recorded', row };
  }
  return { state: 'unproven' };
}

/**
 * What this till knows of cash the register `noSessionRegisterId` took with no session (#3517): `named` by one of that
 * register's closing reports, so it is in a float; `closing` when a report that may name it is still to be written;
 * otherwise `not_named` when this register took it, and `other_register` when another one did.
 */
export async function noSessionCash(sessions: RegisterSessionCollection, closures: ClosureCollection,
  { paymentId, noSessionRegisterId, takenAt, registerId }: { paymentId: string; noSessionRegisterId: string; takenAt?: string; registerId: string },
) {
  const selector = { register_id: noSessionRegisterId };
  // The closing reports first: one written between the two reads then leaves its session closed with no report here, which is `closing`.
  const reports = await readFresh(closures, { selector });
  if (reports.some((report) => closureFigures(report).takenOutsideSession.some((entry) => entry.paymentId === paymentId))) return 'named' as const;
  if (noSessionRegisterId !== registerId) return 'other_register' as const;
  const reported = new Set(reports.map(({ id }) => id));
  const closed = await readFresh(sessions, { selector: { ...selector, status: 'closed' } });
  // A time that can't be read counts as after the payment: waiting is safe, a void with no pay-out is not.
  return closed.some(({ id, closed_at_gmt }) => !reported.has(id) && !(Date.parse(closed_at_gmt ?? '') < Date.parse(takenAt ?? '')))
    ? 'closing' as const : 'not_named' as const;
}

/** `takenIn` is the session that took the cash; `null` is cash with no session that a closing report named (`noSessionCash`). */
export async function recordCashReturn(
  sessions: RegisterSessionCollection, movements: CashMovementCollection, closures: ClosureCollection,
  commands: RegisterCommandCollection | undefined, orders: RxCollection<PosOrder> | null,
  input: { saleId: string; paymentId: string; takenIn: string | null; takenAt?: string; sessionId: string; amountMinor: number; reason: string; actor: string },
): Promise<{ row: CashMovement; isNew: boolean } | 'same_session' | 'still_open' | 'unknown_session' | 'closing' | 'nothing_to_record' | 'unproven' | 'sale_finished'> {
  if (input.takenIn === input.sessionId) return 'same_session';
  const found = await findCashReturn(movements, sessions, closures, commands, input.paymentId);
  if (found.state === 'recorded') return { row: found.row, isNew: false };
  if (found.state === 'unproven') return 'unproven';
  if (orders) {
    const stored = await readFresh(orders, { selector: { saleId: input.saleId } });
    if (stored.some(order => order.payments.some(payment =>
      payment.id === input.paymentId ||
      (input.takenAt !== undefined && asTaken(payment).method === 'cash' && payment.takenAt === input.takenAt)
    ))) return 'sale_finished';
  }

  if (input.takenIn !== null) {
    const taken = await readSession(sessions, input.takenIn);
    if (taken?.status === 'open' || taken?.status === 'counting' || taken?.status === 'conflict') return 'still_open';
    if (taken?.status !== 'closed') return 'unknown_session';
    const closure = await readClosure(closures, input.takenIn);
    if (!closure) return 'closing';
    const held = closure.breakdowns.held_payments;
    if (Array.isArray(held)) {
      if (!held.some(entry => entry?.clientPaymentId === input.paymentId)) return orders ? 'nothing_to_record' : 'unproven';
    } else if (input.takenAt && Date.parse(input.takenAt) > Date.parse(closure.closed_at)) {
      return orders ? 'nothing_to_record' : 'unproven';
    }
  }

  try {
    const row = await recordMovement(sessions, movements, closures, {
      ...input, type: 'paid_out', id: cashReturnId(input.paymentId, found.attempt),
    });
    return { row, isNew: true };
  } catch (error) {
    if ((error as RxError)?.code !== 'CONFLICT') throw error;
    const winner = await findCashReturn(movements, sessions, closures, commands, input.paymentId);
    return winner.state === 'recorded' ? { row: winner.row, isNew: false } : 'unproven';
  }
}

/**
 * Reverses a movement with a `void` row while its session is live; repeated or concurrent calls
 * share one reversal. A close that races the writes ends in `RegisterMovementStrandedError` (kept;
 * don't void it again). Without `closures`, nothing can prove the reversal counted, so a re-read
 * that finds the session closed always ends in `RegisterMovementStrandedError`.
 */
export async function voidMovement(
  sessions: RegisterSessionCollection, movements: CashMovementCollection, movementId: string, actor: string,
  closures?: ClosureCollection,
) {
  if (isCashReturnId(movementId)) throw new RegisterMovementLinkedError();
  const row = await movements.findOne(movementId).exec();
  if (!row || row.type === 'void') throw new Error('invalid_void_target');
  await requireLiveSession(sessions, row.session_id);
  // Repeated Undo taps share one durable reversal: the target's voided_by names it.
  const id = uuid();
  const claimed = await row.incrementalModify((doc) => {
    doc.voided_by ??= id;
    return doc;
  });
  const reversalId = claimed.voided_by!;
  const existing = await movements.findOne(reversalId).exec();
  const reversal =
    existing ??
    (await movements.incrementalUpsert({
      id: reversalId,
      session_id: row.session_id,
      type: 'void',
      amountMinor: row.amountMinor,
      reason: row.reason,
      created_by: actor,
      created_at_gmt: new Date().toISOString(),
      voids: row.id,
    }));
  // Not atomic with the check above either (the #156 review): a close can land between the check
  // and the writes. As in `recordMovement`, once written the reversal is recorded, and it's never
  // deleted here, because deleting it would leave its target claimed by a missing reversal:
  // - a closure row that lists it counts it, so it's returned;
  // - a closure row that doesn't list it, or no closure row yet, leaves it uncounted or unproven,
  //   so it's kept locally and flagged stranded; the server refuses it once the closure exists.
  // If the re-read or the lookup fails, the outcome is unknown, so it's returned as recorded.
  let counted: readonly string[] | undefined;
  try {
    const after = await readSession(sessions, row.session_id);
    if (after?.status !== 'closed') return reversal;
    counted = (await readClosure(closures, row.session_id))?.movement_ids;
  } catch {
    return reversal;
  }
  if (counted?.includes(reversal.id)) return reversal;
  throw new RegisterMovementStrandedError(reversal);
}

/**
 * Freezes a closed session's figures into its closure, once. The draft is reserved on the register
 * document with its number (`mintClosureNumber`), so a failed insert or a restarted till reuses the
 * same snapshot and number, and its period reaches the perpetual totals exactly once.
 * Only a closed session (`closed` with `closed_at_gmt`) has a closure, and a closed session is
 * final, so its existing closure is returned as it was frozen. Orders the server rejected still
 * count in the drawer, because the cash was taken, until a finalized successor carries their payments (ADR-077 R5 amended).
 * A sale an admin rejected (TALLY_ADMIN_REJECTED) does not count, and neither do its till refunds (front desk item 6).
 * A refund still pending at close is not counted, and the Z lists it. A late refund (made in an earlier session, applied
 * while this one was open) counts in this drawer's expected cash and is listed on its own (#1537).
 */
export async function writeClosure({
  closures,
  register,
  storeKey,
  session,
  counted,
  otherTenders,
  movements,
  orders,
  decidedOrders,
  drafts,
  currency,
  liveSaleId,
  liveLegs,
  liveRoundings,
  outsideSessionOrders = [],
  otherSessionOrders = [],
  registerSessions = [],
  liveOutsideLegs,
  refunds,
  refundedOrders = [],
  rejectedOrderIds,
  refusedOrders,
  tillExpected,
  labels,
  resolveCashierName,
  softwareVersion,
  timezone = 'device',
}: {
  closures: ClosureCollection;
  /** The register document's host (`register_sessions`). */
  register: RegisterHost;
  storeKey: string;
  session: RegisterSession;
  /** Counted cash, minor units. */
  counted: number;
  otherTenders: Record<string, number>;
  movements: readonly CashMovement[];
  /** Any `pos_orders`; those whose `sessionId` is this session's are counted; those whose `toCheckSessionId` is this session's count in its cards to check only. */
  orders: readonly PosOrder[];
  /** Orders of any session whose card payments got an answer after the sale (`captureChangedAt`): the late card payments of earlier Zs are found in these. */
  decidedOrders?: readonly PosOrder[];
  /**
   * `order_drafts` documents: a parked sale's legs taken in this session count here (S3); the document's `customerName`, `total` and `parkedAt` name a discarded one on the Z. Optional here only because
   * `useRegisterSession`, the real caller, always passes it and `liveLegs`; any other caller must pass both, or cash taken
   * in this session but not yet on an order is missing from its Z.
   */
  drafts?: readonly { id?: string; data?: unknown; customerName?: string; total?: number; parkedAt?: string }[];
  currency?: string;
  /** The live sale's id (`registerView().saleId`): a draft with this id counts nothing while the live sale counts (U3 (a)); a stored order of this session with this `saleId` counts instead of both. */
  liveSaleId?: string;
  /** The live sale's taken legs (`useSale`'s `registerView().takenLegs`, S3): those taken in this session count here. See `drafts`. */
  liveLegs?: readonly Payment[];
  /** The live sale's cash rounding entries (`registerView().cashRoundings`, #1281): one on a `liveLegs` leg taken in this session counts here. */
  liveRoundings?: readonly CashRounding[];
  /** Orders of any session holding payments taken with no session known (`noSessionTakenAt`), for the Z's list of them only. */
  outsideSessionOrders?: readonly PosOrder[];
  /** Orders holding another session's payments (`otherSessionTakenAt`): those sold elsewhere with a payment of this session count here for that money only. */
  otherSessionOrders?: readonly PosOrder[];
  /** This register's session rows on this till, for the first opening the outside-session list reaches back to. */
  registerSessions?: readonly RegisterSession[];
  /** The live sale's payments taken with no session known (`registerView().outsideSessionLegs`), for the same list. Left out, the sale's saved copy answers. */
  liveOutsideLegs?: readonly Payment[];
  /** `pos_refunds` rows; only the applied ones this session counts are counted (ADR-080 amendments 1 and 5). */
  refunds?: readonly PosRefund[];
  refundedOrders?: readonly PosOrder[];
  /** Ids of admin-rejected sales from any session (item 6): a refund of one leaves this Z. The admin-rejected sales among orders are added. */
  rejectedOrderIds?: readonly string[];
  /** The refused orders of any session: they only link a sale's orders (`replacedOrderIds`), and count nothing. */
  refusedOrders?: readonly PosOrder[];
  tillExpected?: Record<string, number>;
  labels?: { register_name: string; closed_by_name: string; opened_by_name?: string; approved_by_name?: string };
  resolveCashierName?: (id: string) => string;
  /** The app's version, stamped on the closure. */
  softwareVersion: string;
  timezone?: string;
}) {
  // Before anything is minted: an open session never reserves a closure number.
  if (session.status !== 'closed' || !session.closed_at_gmt) throw new Error('register_session_not_closed');
  const existing = await closures.findOne(session.id).exec();
  if (existing) {
    await advancePerpetual(register, storeKey, session.register_id, {
      salesMinor: existing.period_sales_total_minor,
      refundsMinor: existing.period_refunds_total_minor,
      closureId: existing.id,
    });
    return existing;
  }
  const own = orders.filter((order) => order.sessionId === session.id);
  // `own` and `bound` are this session's sales; `money` is every order its payments are on.
  // An order read twice (carried here and visiting) is taken from `orders`, so every figure reads one copy of it.
  const given = new Map(orders.map((order) => [order.id, order]));
  const { visiting, money } = sessionMoney(session.id, own, otherSessionOrders.map((order) => given.get(order.id) ?? order), refusedOrders);
  const known = [...new Map([...visiting, ...orders].map((order) => [order.id, order])).values()];
  const rejected = new Set([...adminRejectedOrderIds(known), ...(rejectedOrderIds ?? [])]);
  const knownOrders = [...orders, ...refundedOrders];
  const standing = refundsOfStandingSales(refunds ?? [], rejected, knownOrders);
  const { refunds: standingRefunds, pageRefundRows } = splitPageRefunds(standing, knownOrders);
  const pageMinorByRefund = new Map<string, number>();
  for (const row of pageRefundRows) {
    pageMinorByRefund.set(row.refund_id, (pageMinorByRefund.get(row.refund_id) ?? 0) + row.amountMinor);
  }
  const replaced = replacedOrderIds(own, refusedOrders); // For the sales: an order carried or visiting here takes none out.
  const replacedForChecks = replacedOrderIds(known, refusedOrders); // For the cards to check: a carried order counts too. A safeguard: a refused order has no card to check.
  const bound = own.filter((order) => !replaced.has(order.id));
  const visitingIds = new Set(visiting.map((order) => order.id));
  const toCheck = toCheckLedgerRows(known.filter((order) => !replacedForChecks.has(order.id) && (order.sessionId === session.id || order.toCheckSessionId === session.id || visitingIds.has(order.id))))
    .filter((row) => row.session_id === session.id);
  let allClosures: readonly Closure[] | undefined;
  const readAll = async () => (allClosures ??= await readFresh(closures, { selector: {} }));
  const takenOver = orders.filter((order) => order.toCheckSessionId === session.id && !replacedForChecks.has(order.id));
  const soldBy = soldByClosure(takenOver.some((order) => paymentsToCheck(order).some((payment) => payment.sentWithoutSession)) ? await readAll() : []);
  const carried = [];
  for (const order of takenOver) {
    for (const payment of paymentsToCheck(order)) {
      // A reminder names the report that sold the payment, as `carryUncheckedCards` does.
      const own = soldOn(payment, soldBy) ?? payment.sessionId ?? order.sessionId;
      if (!own || own === session.id) continue;
      const origin = await readClosure(closures, own);
      carried.push({ order_id: order.id, payment_id: payment.id, session_id: own,
        ...(origin ? { closure_number: origin.number, closed_at: origin.closed_at } : {}), amount_minor: payment.amountMinor });
    }
  }
  const owed = terminalRefundsOwedRows(money)
    .concat(refundOwedRows(standing))
    .filter((row) => row.session_id === session.id);
  // #1537, Front desk 30 Nov: "the cash leaves B's drawer, so B counts it." A late refund is in till_expected (deriveExpected
  // counts it) and in breakdowns.late_refunds with its own tax by rate and rounding, but out of this Z's tax_rates,
  // cash_rounding_minor, period_refunds_total_minor and the refund lists, which stay this session's own refunds.
  const { countedRefunds, lateRefunds } = closureRefunds(standingRefunds, pageRefundRows, session.id);
  // S3: a leg counts in the session that took it, here or on another session's Z, never on both.
  const countedSale = countEachSaleOnce({ sessionId: session.id, currency, orders: known, drafts: drafts ?? [], liveSaleId, liveLegs: liveLegs ?? [], liveRoundings: liveRoundings ?? [] });
  // Information only: these parked amounts are in no tender sum.
  const other_currency_parked = countedSale.otherCurrencyDrafts.flatMap(({ id, data }) => {
    const legs = parkedTakenLegs(data).filter((leg) => leg.sessionId === session.id);
    const byMethod = new Map<string, number>();
    for (const { method, amountMinor } of legs) byMethod.set(method, (byMethod.get(method) ?? 0) + amountMinor);
    return legs.length ? [{ draft_id: id ?? '', currency: parkedCurrency(data)!.toUpperCase(), by_method: Object.fromEntries(byMethod) }] : [];
  });
  // The Z names every discard a manager approved in this session, even when an order already holds the sale.
  const countedDrafts = [...countedSale.drafts, ...countedSale.otherCurrencyDrafts];
  const countedIds = new Set(countedDrafts.map((draft) => draft.id));
  const leftOut = (drafts ?? []).filter(({ id }) => typeof id === 'string' && id !== liveSaleId && !countedIds.has(id));
  const discarded_parked_sales = [...countedDrafts, ...leftOut].flatMap((draft) => {
    const discard = discardedRecord(draft.data);
    if (!discard || !draft.id) return [];
    const all = countedIds.has(draft.id) ? parkedTakenLegs(draft.data) : [];
    const here = all.filter((leg) => leg.sessionId === session.id);
    if (!here.length && discard.sessionId !== session.id) return [];
    const draftCurrency = currency && parkedCurrency(draft.data)?.toUpperCase();
    const byMethod = new Map<string, number>();
    for (const { method, amountMinor } of here) byMethod.set(method, (byMethod.get(method) ?? 0) + amountMinor);
    let unreadable: boolean;
    try { unreadable = !Array.isArray(JSON.parse(String(draft.data)).payments); } catch { unreadable = true; }
    return [{
      draft_id: draft.id, parked_at: draft.parkedAt ?? null, customer: draft.customerName || null,
      total_minor: Number.isInteger(draft.total) ? draft.total : null, by_method: Object.fromEntries(byMethod),
      approved_by: discard.approvedBy, approved_by_name: discard.approvedByName ?? null, discarded_at: discard.at,
      ...(discard.cash && Number.isInteger(discard.cash.givenBackMinor) && discard.cash.givenBackMinor > 0 ? { cash_given_back_minor: discard.cash.givenBackMinor } : {}),
      ...(discard.cash && Number.isInteger(discard.cash.keptMinor) && discard.cash.keptMinor > 0 ? { cash_kept_minor: discard.cash.keptMinor } : {}),
      ...(discard.reason ? { reason: discard.reason } : {}), ...(unreadable ? { unreadable: true } : {}),
      ...(draftCurrency && draftCurrency !== currency?.toUpperCase() ? { currency: draftCurrency } : {}),
    }];
  }).sort((left, right) => left.discarded_at.localeCompare(right.discarded_at) || left.draft_id.localeCompare(right.draft_id));
  const taken_outside_session = await takenOutsideSession({
    closures, session, registerSessions, currency, orders, refusedOrders, outsideSessionOrders, drafts: drafts ?? [], liveSaleId, liveOutsideLegs, bound,
    counted: ledgerPaymentIds(session.id, countedSale, money),
  });
  const rows = [...paymentLedgerRows(money), ...parkedLedgerRows(countedSale.drafts), ...liveLedgerRows(countedSale.liveLegs)]
    .filter((row) => row.session_id === session.id);
  const pageRows = pagePaymentRows(money.filter((order) => order.sessionId === session.id));
  const tenderChanges = closureTenderChanges(known, session.id, currency, replacedForChecks);
  const entries = movements.filter((row) => row.session_id === session.id);
  const till_expected =
    tillExpected ??
    deriveExpected({
      session: { id: session.id, countedFloatMinor: session.counted_float_minor },
      movements: entries,
      ledgerRowsBySession: rows,
      refunds: standingRefunds,
    });
  const counts = { cash: counted, ...otherTenders };
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const payment_methods = paymentMethodTotals({ sessionId: session.id, rows, pageRows, refunds: standingRefunds, pageRefundRows });
  const pageRefundMinor = sum(pageRefundRows.filter((row) => row.session_id === session.id && !row.late).map((row) => row.amountMinor));
  // Rows are keyed by code plus rate (desk ruling: "name plus rate"), never merging taxes at the same rate; two WooCommerce
  // rate ids that share a code and a rate, split on the receipt, are one row here. Each line is in the mode
  // its receipt rounded it in (`taxedLinesFor`). Each order is split by the
  // tax rounding it recorded (#287); absent is the default, today's split.
  const taxRates = new Map<string, { ratePpm: number; code?: string; net_minor: number; tax_minor: number }>();
  const roundings = new Set<string>();
  const left_out = { order_ids: [] as string[], payment_ids: [] as string[] };
  const transactions = bound.filter((order) => {
    const counts = saleFigures(order).counts;
    if (!counts && !excludedSale(order)) left_out.order_ids.push(order.id);
    const states = captureStates(order);
    for (const payment of tillPayments(order.payments)) {
      const state = states.get(payment.id)?.state;
      // A payment left out of a sales total follows its own session; the sale left out (`order_ids`) follows the sale's.
      if ((payment.sessionId ?? order.sessionId) === session.id && (state === 'uncertain' || state === 'failed')) {
        left_out.payment_ids.push(payment.id);
      }
    }
    return counts;
  });
  // The money this report holds of sales of other sessions, so that a later answer about a card corrects it once (`lateCardPayments`).
  const payments_of_other_sales: { order_id: string; payment_id: string; amount_minor: number }[] = [];
  for (const order of money.filter(({ id }) => visitingIds.has(id))) {
    const states = captureStates(order), countedIds = new Set(ledgerPayments(order).map(({ id }) => id));
    for (const payment of tillPayments(order.payments).filter((payment) => countedSessionOf(order, payment) === session.id)) {
      const state = states.get(payment.id)?.state, unpaid = state === 'uncertain' || state === 'failed';
      if (unpaid) left_out.payment_ids.push(payment.id);
      if (unpaid || countedIds.has(payment.id)) payments_of_other_sales.push({ order_id: order.id, payment_id: payment.id, amount_minor: unpaid ? 0 : payment.amountMinor });
    }
  }
  // The lists are read one after the other, so use one copy per Z to avoid listing a payment as both open and decided.
  const ordersById = new Map(known.map(order => [order.id, order]));
  const late_card_payments = decidedOrders?.length
    ? lateCardPayments(decidedOrders.map(order => ordersById.get(order.id) ?? order),
      await readFresh(closures, { selector: {} }), session, currency) : undefined;
  const discounts = transactions.flatMap(({ display }) => display ? [display.discountMinor] : []);
  for (const order of transactions) {
    // Grouped by the rule applied: a `custom` sale used the default figures, so it joins the default's group.
    const recorded = order.taxRounding ?? DEFAULT_TAX_ROUNDING;
    const rounding = recorded.granularity === 'custom' ? DEFAULT_TAX_ROUNDING : recorded;
    roundings.add(rounding.granularity === 'woocommerce' ? `woocommerce ${rounding.roundAtSubtotal}` : `${rounding.granularity} ${rounding.mode}`);
    addSaleTax(taxRates, order);
  }
  let refundTaxMinor = 0, refundTaxUnassignedMinor = 0, refundTaxPartial = false;
  // #1916: an own-only refund is off the Z; a mixed one counts only the till's share of its tax (largest remainders).
  for (const refund of countedRefunds) {
    const { envelope } = refund;
    const tillMinor = sum(refundAmounts(refund).map(([, amount]) => amount)) + (pageMinorByRefund.get(refund.id) ?? 0);
    const { tax, exact } = tillShareOfRefundTax(refund.tax, { tillMinor,
      roundingMinor: envelope.version >= 2 ? envelope.payload.cashRoundingMinor ?? 0 : 0, ownMinor: refundOwnPaymentMinor(refund) });
    if (!exact || !tax || envelope.payload.adjustmentMinor !== 0) refundTaxPartial = true;
    if (!tax) continue;
    refundTaxMinor += tax.taxMinor;
    let unassigned = tax.taxMinor;
    // ADR-097: a refund's tax comes off the rate it was charged at, in the session the refund was made.
    for (const rate of tax.rates ?? []) {
      let row = taxRates.get(taxRateKey(rate.code, rate.ratePpm));
      if (!row) {
        const matches = [...taxRates.values()].filter((entry) => entry.ratePpm === rate.ratePpm);
        row = matches.length === 1 ? matches[0] : { ratePpm: rate.ratePpm, code: rate.code, net_minor: 0, tax_minor: 0 };
      }
      taxRates.set(taxRateKey(row.code, row.ratePpm), { ...row, net_minor: row.net_minor - rate.netMinor, tax_minor: row.tax_minor - rate.taxMinor });
      unassigned -= rate.taxMinor;
    }
    refundTaxUnassignedMinor += unassigned;
    if (unassigned !== 0) refundTaxPartial = true;
  }
  const unsynced = bound.filter((order) => order.syncStatus === 'pending');
  const refundedCashRoundingMinor = sum(countedRefunds.map(({ envelope }) =>
    envelope.version >= 2 ? envelope.payload.cashRoundingMinor ?? 0 : 0));
  // ADR-094: an order's rounding counts as its leg's money does (S3): a till leg, in the session that took it, whatever session sold the order.
  // A parked or live sale's entries count by the same rule, against that sale's own taken legs (#1281).
  // ADR-107: a payment sent without a session is in one report, and so is its rounding: not here when another closure sold it.
  const soldElsewhere = bound.some((order) => order.cashRoundings?.some((entry) => order.payments.some((leg) => leg.id === entry.paymentId && leg.sentWithoutSession)))
    ? inSalesElsewhere(session.id, await readAll()) : undefined;
  // Such a payment is sold by the order's own session, so its rounding stays with `bound` also when a sale elsewhere replaced the order.
  const moneyIds = new Set(money.map(({ id }) => id)), boundIds = new Set(bound.map(({ id }) => id));
  const cashRoundingMinor = sum([...new Set([...bound, ...money])].flatMap((order) => {
    const legs = new Map(countedTillPayments(order).map((payment) => [payment.id, payment]));
    return (order.cashRoundings ?? []).filter((entry) => {
      const leg = legs.get(entry.paymentId);
      return leg !== undefined && (leg.sentWithoutSession ? boundIds : moneyIds).has(order.id) && (leg.sessionId ?? order.sessionId) === session.id && !(leg.sentWithoutSession && soldElsewhere?.has(leg.id));
    }).map((entry) => entry.minor);
  })) + sum([
    ...countedSale.drafts.map((row) => ({ legs: parkedTakenLegs(row.data), entries: parkedCashRoundings(row.data) })),
    { legs: countedSale.liveLegs, entries: countedSale.liveRoundings },
  ].flatMap(({ legs, entries }) => entries
    .filter((entry) => legs.some((leg) => leg.id === entry.paymentId && leg.sessionId === session.id))
    .map((entry) => entry.minor))) - refundedCashRoundingMinor;
  const late_refunds = lateRefunds.map((refund) => lateRefundRow(refund, pageRefundRows));
  const noted_late_refunds = [];
  const noted = splitPageRefunds((refunds ?? []).filter(({ lateAnswer }) => lateAnswer?.sessionId === session.id
    && (lateAnswer.answer === 'paid_out' || lateAnswer.answer === 'no_cash')), knownOrders);
  for (const refund of noted.refunds) {
    const answer = refund.lateAnswer!;
    const origin = await readClosure(closures, refund.sessionId);
    noted_late_refunds.push({
      ...lateRefundRow(refund, noted.pageRefundRows), answer: answer.answer, answered_by: answer.by, answered_at: answer.at,
      ...(origin ? { closure_number: origin.number } : {}),
    });
  }
  // A retry may have booked the sale between confirmation and the close.
  const held_out_sales = (session.closed_without ?? [])
    .filter(({ sale_id }) => !orders.some((order) => order.id === sale_id && order.sessionId === session.id))
    .map((sale) => ({
      ...sale, reason: 'not_booked', confirmed_by: session.approved_by ?? session.closed_by,
      confirmed_by_name: (session.approved_by ? labels?.approved_by_name : labels?.closed_by_name) ?? '',
      confirmed_at: session.closed_at_gmt,
    }));
  // Explain held cash missing from sales without adding it to expected cash.
  const held = session.opening_held_minor ?? 0;
  let heldNotInSales = Math.min(held, session.opening_counted_minor ?? held) - sum(held_out_sales.map((sale) => sale.cash_minor));
  const missingCashIds: string[] = [];
  for (const id of session.opening_held_order_ids ?? []) {
    if (held_out_sales.some((sale) => sale.sale_id === id)) continue;
    const sale = orders.find((order) => order.id === id && order.sessionId === session.id);
    const cash = sale ? sum(drawerCountedPayments(sale).filter((leg) => leg.method === 'cash').map((leg) => leg.amountMinor)) : 0;
    heldNotInSales -= cash;
    if (!cash) missingCashIds.push(id);
  }
  const draft: Closure = {
    id: session.id,
    session_id: session.id,
    register_id: session.register_id,
    store_key: session.store_key ?? null,
    number: 0,
    opened_at: session.opened_at_gmt,
    business_day: session.business_day || businessDayOf(session.opened_at_gmt, timezone),
    closed_by: session.closed_by ?? null,
    closed_at: session.closed_at_gmt!,
    till_expected,
    expected: till_expected,
    counted: counts,
    variance: Object.fromEntries(
      Object.entries(counts).map(([method, value]) => [method, countVariance(value, Object.hasOwn(till_expected, method) ? till_expected[method] : 0)]),
    ),
    // A payment sent without a session is in no tender row, but its sale is this session's (ADR-107).
    period_sales_total_minor: sum([...rows, ...pageRows].map((row) => row.amountMinor))
      + sum(taken_outside_session.map((row) => (row.in_sales ? row.amount_minor : 0))),
    period_refunds_total_minor: pageRefundMinor + sum(countedRefunds.flatMap((refund) => refundAmounts(refund).map(([, amount]) => amount))),
    perpetual_sales_total_minor: 0,
    perpetual_refunds_total_minor: 0,
    unsynced_count: unsynced.length,
    unsynced_total_minor: sum(unsynced.flatMap((order) => salePayments(order.payments).map((payment) => payment.amountMinor))),
    software_version: softwareVersion,
    printed_at: null,
    print_count: 0,
    breakdowns: {
      ...labels,
      opened_by: session.opened_by ?? null,
      approved_by: session.approved_by ?? null,
      // v2's key; the Z shows it when it is not blank.
      ...(session.count_note?.trim() ? { variance_note: session.count_note } : {}),
      payment_methods,
      held_payments: heldPaymentsOf(session.id, countedSale, money),
      left_out,
      ...(payments_of_other_sales.length ? { payments_of_other_sales } : {}),
      ...(late_card_payments ? { late_card_payments } : {}),
      ...(held_out_sales.length ? { held_out_sales } : {}),
      ...(heldNotInSales > 0 ? { held_cash_not_in_sales: { amount_minor: heldNotInSales, order_ids: missingCashIds } } : {}),
      ...(other_currency_parked.length ? { other_currency_parked } : {}),
      // U6 (desk ruling 16 Dec): each discarded parked sale this Z holds money of, and each this session discarded, named; information only, its legs are already in the tenders.
      ...(discarded_parked_sales.length ? { discarded_parked_sales } : {}),
      // Payments taken while the till knew no open session, named; the ones with `in_sales` are in the sales total and in no tender.
      ...(taken_outside_session.length ? { taken_outside_session } : {}),
      // Changes of payment method, named only: each amount is already under the method its payment has.
      ...(tenderChanges.confirmed.length ? { tender_corrections: tenderChanges.confirmed } : {}),
      ...(tenderChanges.unconfirmed.length ? { tender_corrections_unconfirmed: tenderChanges.unconfirmed } : {}),
      tax_rates: Object.fromEntries(
        [...taxRates.values()].sort((a, b) => a.ratePpm - b.ratePpm || ((a.code ?? '') < (b.code ?? '') ? -1 : (a.code ?? '') > (b.code ?? '') ? 1 : 0)).map(({ ratePpm, code, net_minor, tax_minor }) => [ // Numeric keys sorted automatically; identity keys need an explicit sort.
          taxRateKey(code, ratePpm), { name: `Tax ${ratePpm / 10000}%${[...taxRates.values()].filter((row) => row.ratePpm === ratePpm).length > 1 && code ? ` (${code})` : ''}`, rate_ppm: ratePpm, ...(code ? { code } : {}), net_minor, tax_minor, gross_minor: net_minor + tax_minor },
        ]),
      ),
      // The session's sales used more than one tax rounding (#287): the Z report says so.
      ...(roundings.size > 1 ? { tax_rounding_mixed: true } : {}),
      // A reopened sale's tax rates are its whole order's, including tax on what was paid earlier in the store (ADR-090 ruling 38).
      ...(bound.some((order) => salePayments(order.payments).length < order.payments.length) ? { tax_includes_store_paid: true } : {}),
      // ADR-094: sale rounding is in period_sales_total_minor, in no tax_rates row; a v2 refund's handed-back rounding comes off (ADR-080 amendment 4).
      ...(cashRoundingMinor !== 0 ? { cash_rounding_minor: cashRoundingMinor } : {}),
      // ADR-097: refund tax with no rate is its own figure; the Z says when refund tax is not all by rate.
      ...(refundTaxMinor !== 0 ? { refunds_tax_minor: refundTaxMinor } : {}),
      ...(refundTaxUnassignedMinor !== 0 ? { refunds_tax_unassigned_minor: refundTaxUnassignedMinor } : {}),
      ...(refundTaxPartial ? { refunds_tax_partial: true } : {}),
      // #1537: late refunds paid out from this drawer, each with its own tax by rate and rounding.
      ...(late_refunds.length > 0 ? { late_refunds } : {}),
      ...(noted_late_refunds.length ? { noted_late_refunds } : {}),
      // #1741 ruling 2, state table row 1: freeze the card legs still to check at close.
      ...(toCheck.length > 0 ? { cards_to_check: {
        count: toCheck.length, amount_minor: toCheck.reduce((sum, row) => sum + row.amountMinor, 0),
        ...(carried.length ? { carried } : {}),
      } } : {}),
      // Freeze terminal refunds and parts still owed by the store at close, apart from cards to check.
      ...(owed.length > 0 ? { terminal_refunds_owed: { count: owed.length, amount_minor: owed.reduce((sum, row) => sum + row.amountMinor, 0) } } : {}),
      opening_float: {
        expected_minor: session.expected_float_minor ?? null,
        counted_minor: session.counted_float_minor,
        variance_minor: session.opening_variance_minor ?? null,
        ...(session.opening_counted_minor != null && { drawer_count_minor: session.opening_counted_minor }),
        ...(session.opening_held_minor != null && { held_minor: session.opening_held_minor }),
      },
      movements: entries.map(({ id, type, amountMinor, reason, voids, voided_by, created_at_gmt, created_by }) => ({
        id, type, amountMinor, reason, voids: voids ?? null, created_at_gmt, created_by: created_by ?? null, voided_by: voided_by ?? null,
      })),
      transaction_count: transactions.length,
      // TallyUI#2458: count lines with unitPriceMinor >= 0; a reopened store order counts every such line, as in v2.
      items_sold: sum(transactions.flatMap(({ lines }) => lines.filter((line) => line.unitPriceMinor >= 0).map((line) => line.quantity))),
      ...(discounts.length === transactions.length ? {
        // Sum display.discountMinor; omit when any order lacks display.
        discount_minor: sum(discounts),
        // Count positive display.discountMinor values; omit when any order lacks display.
        discount_count: discounts.filter((amount) => amount > 0).length,
      } : {}),
      refund_count: countedRefunds.length,
      ...(refunds !== undefined ? {
        refund_ids: countedRefunds.map((refund) => refund.id),
        pending_refund_ids: refunds.filter((refund) => refund.status === 'pending' && refund.sessionId === session.id).map((refund) => refund.id),
      } : {}),
      cashiers: [...new Set(bound.map((order) => order.cashierRef ?? '').filter(Boolean))].map((id) => ({
        id,
        name: resolveCashierName?.(id) || id,
      })),
    },
    order_ids: bound.map((order) => order.id),
    movement_ids: entries.map((row) => row.id),
  };
  // Reserve the snapshot in the same atomic document write as its number. A failed insert
  // or restarted till reuses this exact snapshot.
  await mintClosureNumber(register, storeKey, session.register_id, draft);
  const reserved = (await readRegister(register))!.stores[storeKey].registers![session.register_id].closure_reservation!.row;
  let row;
  try {
    row = await closures.insert({ ...reserved, order_ids: [...reserved.order_ids], movement_ids: [...reserved.movement_ids] });
  } catch (error) {
    const winner = await closures.findOne(reserved.id).exec();
    if (!winner) throw error;
    row = winner;
  }
  await advancePerpetual(register, storeKey, session.register_id, {
    salesMinor: row.period_sales_total_minor,
    refundsMinor: row.period_refunds_total_minor,
    closureId: row.id,
  });
  return row;
}

/**
 * The payments marked as taken with no session known, for the Z to name. One payment gives one row: a stored order
 * answers for it, then its draft, then the live sale. One this Z counts is always named; any other only by the register
 * that took it, and once: not when an earlier Z of that register named it. A completed sale's uncounted payment taken
 * before the register's first opening this till knows (its earlier Zs', this session's, or that of a session row that
 * ended with no Z: taken over or abandoned) is on no Z. A payment sent without a session, of a sale this session
 * completed, is always named, with `in_sales`, unless an earlier Z of any register has it with `in_sales`: the sales
 * total takes its amount from here, so it holds the sale once (`soldWithoutSession`).
 */
async function takenOutsideSession({ closures, session, registerSessions, currency, orders, refusedOrders, outsideSessionOrders, drafts, liveSaleId, liveOutsideLegs, bound, counted }: {
  closures: ClosureCollection; session: RegisterSession; registerSessions: readonly RegisterSession[]; currency?: string; orders: readonly PosOrder[]; refusedOrders?: readonly PosOrder[]; outsideSessionOrders: readonly PosOrder[];
  drafts: readonly { id?: string; data?: unknown }[]; liveSaleId?: string; liveOutsideLegs?: readonly Payment[];
  bound: readonly PosOrder[]; counted: ReadonlySet<string>;
}) {
  const sells = soldWithoutSession(session.id, bound, counted, []);
  const inSales = soldWithoutSession(session.id, bound, counted, sells.size ? await readFresh(closures, { selector: {} }) : []);
  const known = [...new Map([...outsideSessionOrders, ...orders].map((order) => [order.id, order])).values()];
  const replaced = replacedOrderIds(known, refusedOrders);
  const stored = known.flatMap((order) => order.payments.map((payment) => ({ ...payment, saleId: order.saleId })));
  const storedIds = new Set(stored.map((payment) => payment.id));
  const found = new Map<string, { registerId: string; completed: boolean; row: {
    payment_id: string; sale_id: string; method: string; amount_minor: number; taken_at: string; counted: boolean; in_sales?: true; discarded?: true; currency?: string } }>();
  const add = (payments: readonly Pick<Payment, 'id' | 'method' | 'amountMinor' | 'takenAt' | 'noSessionRegisterId'>[], sale_id: string, saleCurrency: string | undefined, kind: { completed?: true; discarded?: true }) => {
    const other = currency && saleCurrency?.toUpperCase();
    for (const { id, method, amountMinor, takenAt, noSessionRegisterId } of payments) {
      if (noSessionRegisterId === undefined || !isTakenAt(takenAt) || found.has(id)) continue;
      found.set(id, { registerId: noSessionRegisterId, completed: !!kind.completed, row: {
        payment_id: id, sale_id, method, amount_minor: amountMinor, taken_at: takenAt, counted: counted.has(id),
        ...(sells.has(id) ? { in_sales: true } : {}),
        ...(kind.discarded ? { discarded: true } : {}), ...(other && other !== currency?.toUpperCase() ? { currency: other } : {}),
      } });
    }
  };
  const notStored = (legs: readonly Payment[], saleId: string) => ledgerPayments({ payments: legs
    .filter((leg) => !storedIds.has(leg.id) && !heldByStoredOrder(leg, stored.filter((payment) => payment.saleId === saleId))) });
  // This Z's own orders come first, so a payment it counts is named even when another order replaced its order later.
  for (const order of [...bound, ...known.filter((order) => !replaced.has(order.id))]) {
    add(ledgerPayments(order), order.saleId ?? order.id, order.currency, { completed: true });
  }
  for (const { id, data } of drafts) {
    if (!id || (id === liveSaleId && liveOutsideLegs)) continue;
    add(notStored(parkedTakenLegs(data, outsideSessionLegs), id), id, parkedCurrency(data), discardedRecord(data) ? { discarded: true } : {});
  }
  if (liveSaleId) add(notStored(liveOutsideLegs ?? [], liveSaleId), liveSaleId, undefined, {});
  const uncounted = [...found.values()].filter(({ registerId, row }) => !row.counted && (row.in_sales || registerId === session.register_id));
  const earlier = uncounted.length ? (await readFresh(closures, { selector: { register_id: session.register_id } })).filter(({ id }) => id !== session.id) : [];
  const listed = earlier.flatMap((closure) => closureFigures(closure).takenOutsideSession);
  const named = new Set(listed.map(({ paymentId }) => paymentId));
  const rows = registerSessions.filter((row) => row.register_id === session.register_id);
  const firstOpening = Math.min(...[session.opened_at_gmt, ...rows.map((row) => row.opened_at_gmt), ...earlier.map((closure) => closure.opened_at)].map((at) => Date.parse(at)).filter(Number.isFinite));
  const here = uncounted.filter(({ completed, row }) => (row.in_sales ? inSales.has(row.payment_id)
    : !named.has(row.payment_id) && (!completed || Date.parse(row.taken_at) >= firstOpening)));
  return [...[...found.values()].filter(({ row }) => row.counted), ...here].map(({ row }) => row)
    .sort((left, right) => left.taken_at.localeCompare(right.taken_at) || left.payment_id.localeCompare(right.payment_id));
}
