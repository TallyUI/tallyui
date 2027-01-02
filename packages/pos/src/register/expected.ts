/**
 * What the register should hold at close, per tender method: the session's cash float plus
 * captured payments and cash movements — never what the cashier counts. Port provenance
 * (ADR-032 amendment 1): WCPOS `next` `3b5331b5c`.
 *
 * Refunds come from the till's applied `pos_refunds`, counted in the record's own `sessionId`
 * (ADR-080 amendment 1), by the server's rule, or in its `appliedSessionId` when the applied answer landed while
 * another session was open: that session's drawer handed the money over (ADR-080 amendment 5, #1537). WCPOS's `attributeRefunds` fallbacks (allocations,
 * `refunded_amount`) are not ported: the store attributes each refund to a tender in `byMethod`.
 * A refund's ownPaymentMinor (#1914), the store's own payment refunded outside the till, is never a tender and never counted.
 */
import { type CommandError, type RegisterHeldPayment, legMethodId } from '@tallyui/core';
import { parkedCurrency, parkedTakenLegs } from '../order/order-drafts';
import { draftWithoutStoredPayments, ownDraftPayments, ownPayments, withoutStoredPayments } from '../order/own-payments';
import { isTakenAt } from '../order/taken-at';
import type { CashRounding, Payment } from '../order/types';
import { sentPayments } from '../pos-order/pay-back';
import { storeOrderLeft } from '../pos-order/store-order-left';
import { countedSessionOf, drawerCountedPayments, paymentsToCheck, zCountedPayments } from '../pos-order/till-payments';
import type { PosOrder, PosOrderPayment, PosOrderStoreSettlement } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { closureFigures } from './closure-figures';
import type { PageRefundRow } from './page-refunds';
import type { Closure } from './schemas';

/**
 * One sale counts once (U3 (a), Front desk 2026-12-16): its stored order first, then the live sale, then its draft.
 * The sale id joins them: a stored order's `saleId`, the live sale's id and a draft document's `id`. Only stored orders
 * bound to `sessionId`, or holding a payment that counts in it, with a string `saleId` take precedence, and only over a sale without a payment of its own (`ownPayments`):
 * a copy that took money the stored orders do not hold counts, without the payments they do hold and those payments' cash roundings. An order given without `payments` always takes precedence.
 * A draft or a live sale without an id counts as before.
 * Per the 16 Dec ruling, a parked sale in another currency stays off the session's tender sums.
 */
export function countEachSaleOnce<D extends { id?: string; data?: unknown }>(input: {
  sessionId: string;
  currency?: string;
  orders: readonly (Pick<PosOrder, 'saleId' | 'sessionId'> & Partial<Pick<PosOrder, 'payments'>>)[];
  drafts: readonly D[];
  liveSaleId?: string;
  liveLegs: readonly Payment[];
  liveRoundings: readonly CashRounding[];
}): { drafts: D[]; otherCurrencyDrafts: D[]; liveLegs: Payment[]; liveRoundings: CashRounding[] } {
  // By sale id, the payments its stored orders hold; null when one came without them.
  const stored = new Map<string, PosOrderPayment[] | null>();
  for (const order of input.orders) {
    const { sessionId, saleId, payments } = order;
    if (typeof saleId !== 'string') continue;
    if (sessionId !== input.sessionId && !payments?.some((payment) => countedSessionOf(order, payment) === input.sessionId)) continue;
    const held = stored.get(saleId);
    stored.set(saleId, payments && held !== null ? [...held ?? [], ...payments] : null);
  }
  const heldFor = (saleId: string | undefined) => typeof saleId === 'string' ? stored.get(saleId) : undefined;
  const countedByOrder = (saleId: string | undefined, own: (held: PosOrderPayment[]) => Payment[]) => {
    const held = heldFor(saleId);
    return held === null || (held !== undefined && !own(held).length);
  };
  const storedLive = countedByOrder(input.liveSaleId, (held) => ownPayments(input.liveLegs, held));
  const liveLegs = storedLive ? [] : withoutStoredPayments(input.liveLegs, heldFor(input.liveSaleId) ?? []);
  const leftOut = new Set(input.liveLegs.filter((leg) => !liveLegs.includes(leg)).map((leg) => leg.id));
  const currency = typeof input.currency === 'string' && input.currency.toUpperCase();
  const drafts: D[] = [], otherCurrencyDrafts: D[] = [];
  for (const row of input.drafts) {
    if (typeof row.id === 'string' && (row.id === input.liveSaleId || countedByOrder(row.id, (held) => ownDraftPayments(row.data, held)))) continue;
    const held = heldFor(row.id), draft = held ? draftWithoutStoredPayments(row, held) : row;
    const draftCurrency = currency && parkedCurrency(draft.data);
    (draftCurrency && draftCurrency.toUpperCase() !== currency ? otherCurrencyDrafts : drafts).push(draft);
  }
  return {
    drafts, otherCurrencyDrafts, liveLegs,
    liveRoundings: storedLive ? [] : input.liveRoundings.filter((entry) => !leftOut.has(entry.paymentId)),
  };
}

export type RefundRow = Pick<PosRefund, 'id' | 'sessionId' | 'appliedSessionId' | 'status' | 'result'>;

/** The session an applied refund counts on: the one open when its applied answer landed, else its own (#1537). */
export function refundCountingSession(refund: RefundRow): string {
  return refund.appliedSessionId ?? refund.sessionId;
}
/** Front desk, 4 Dec 2026 (item 6): a till refund of an admin-rejected sale leaves the Z with the sale. It is matched by the
 * refund's `clientOrderId` (its local id) or its `orderId` (a store order id the sale is known by; see `adminRejectedOrderIds`). A stored row without a readable envelope is matched by orderId only. */
export function refundsOfStandingSales<R extends Pick<PosRefund, 'orderId' | 'envelope'>>(
  refunds: readonly R[], rejectedOrderIds: ReadonlySet<string>, orders: readonly PosOrder[] = [],
): R[] {
  const rejected = new Set(rejectedOrderIds);
  for (const order of orders) {
    if (rejectedOrderIds.has(order.id) && order.serverRefs && order.payments.some((leg) => leg.orderPayAttemptId !== undefined)) {
      rejected.add(order.serverRefs.orderId);
    }
  }
  return refunds.filter((refund) => {
    const clientOrderId = (refund.envelope as { payload?: { clientOrderId?: unknown } } | undefined)?.payload?.clientOrderId;
    return !rejected.has(refund.orderId) && (typeof clientOrderId !== 'string' || !rejected.has(clientOrderId));
  });
}

export function refundAmounts(refund: RefundRow): Array<[string, number]> {
  const result = refund.result;
  if (typeof result !== 'object' || result === null ||
    (Object.getPrototypeOf(result) !== Object.prototype && Object.getPrototypeOf(result) !== null)) return [];
  const byMethod = result.byMethod;
  if (typeof byMethod !== 'object' || byMethod === null ||
    (Object.getPrototypeOf(byMethod) !== Object.prototype && Object.getPrototypeOf(byMethod) !== null)) return [];
  return Object.entries(byMethod).filter(([method, amount]) => method.length > 0 && Number.isSafeInteger(amount) && amount >= 0);
}

/** `session_id`, `kind`, `method_id`, `status` kept as WCPOS names them; money is TallyUI's integer-minor-units convention. */
export type LedgerRow = {
  session_id?: string | null;
  kind: string;
  method_id: string;
  status: string;
  amountMinor: number;
};

/**
 * The ledger rows of these orders' payments. Each payment is captured, and a cash payment's amount is already net of change.
 * Earlier store money and non-cash page payments stay off the drawer ledger.
 * A payment stamped with the session that took it counts there, else in its order's (S3), and one sent without a session in none.
 */
export function paymentLedgerRows<P extends { id?: string; method: string; amountMinor: number; paidBackMinor?: number; storePaymentId?: string; sessionId?: string; sentWithoutSession?: true }>(
  orders: readonly { sessionId?: string; payments: readonly P[]; storeSettlement?: TillOrder['storeSettlement']; syncStatus?: string; error?: CommandError; warnings?: unknown }[],
): LedgerRow[] {
  // uvp, ruling Q6: a leg paid back to zero stays on the order but is not a ledger row.
  return orders.flatMap((order) => ledgerPayments(order).map((payment) => ({
    session_id: countedSessionOf(order, payment), kind: payment.method === 'cash' ? 'cash' : 'other', method_id: payment.method,
    status: 'captured', amountMinor: payment.amountMinor,
  })));
}

/** The payments behind an order's ledger rows, each with what still counts of it. */
export function ledgerPayments<P extends TillLeg>(order: Parameters<typeof paymentLedgerRows<P>>[0][number]) {
  return sentPayments(drawerCountedPayments(order));
}

/** The ids of the payments behind this session's ledger rows: its orders', its parked sales' and the live sale's. Pass the orders after removing replacements. */
export function ledgerPaymentIds(sessionId: string, sale: ReturnType<typeof countEachSaleOnce>, orders: readonly PosOrder[]): Set<string> {
  const held = ledgerPayments({ payments: [...sale.drafts.flatMap((draft) => parkedTakenLegs(draft.data)), ...sale.liveLegs] });
  return new Set([
    ...held.filter((payment) => payment.sessionId === sessionId),
    ...orders.flatMap((order) => ledgerPayments(order).filter((payment) => countedSessionOf(order, payment) === sessionId)),
  ].map((payment) => payment.id));
}

/** By payment id, the closure, of any register, that has the payment in its sales total (`in_sales`, ADR-107); the first one wins. */
export function soldByClosure(closures: readonly Closure[]): Map<string, string> {
  const sold = new Map<string, string>();
  for (const closure of closures) for (const { inSales, paymentId } of closureFigures(closure).takenOutsideSession) {
    if (inSales && !sold.has(paymentId)) sold.set(paymentId, closure.id);
  }
  return sold;
}

/**
 * The closure that sold a payment sent without a session, from `soldByClosure`; undefined for any other payment. A correction
 * follows it before the order's session: a sale completed again has the second sale's session, whose report never sold the payment.
 */
export function soldOn(payment: Pick<PosOrderPayment, 'id' | 'sessionId' | 'sentWithoutSession'>, sold: ReadonlyMap<string, string>): string | undefined {
  return payment.sentWithoutSession && payment.sessionId === undefined ? sold.get(payment.id) : undefined;
}

/** The ids of the payments that another session's closure, of any register, has in its sales total (`in_sales`, ADR-107). */
export function inSalesElsewhere(sessionId: string, closures: readonly Closure[]): Set<string> {
  return new Set(soldByClosure(closures.filter((closure) => closure.id !== sessionId)).keys());
}

/**
 * The session's captured payments sent without a session (ADR-107), by id: in its sales total and in no tender, on its report and on the
 * panel, unless another report has them with `in_sales`. Pass the orders after removing replacements, and `ledgerPaymentIds` as `counted`.
 */
export function soldWithoutSession(sessionId: string, orders: readonly PosOrder[], counted: ReadonlySet<string>, closures: readonly Closure[]): Map<string, number> {
  const elsewhere = inSalesElsewhere(sessionId, closures);
  const sold = new Map<string, number>();
  for (const { id, amountMinor, takenAt, noSessionRegisterId, sentWithoutSession } of orders.flatMap((order) => ledgerPayments(order))) {
    if (sentWithoutSession && noSessionRegisterId !== undefined && isTakenAt(takenAt) && !counted.has(id) && !elsewhere.has(id) && !sold.has(id)) sold.set(id, amountMinor);
  }
  return sold;
}

/** Payments counted in this session without a store order. Pass the session's orders after removing replacements. */
export function heldPaymentsOf(sessionId: string, sale: ReturnType<typeof countEachSaleOnce>, orders: readonly PosOrder[]): RegisterHeldPayment[] {
  const held: RegisterHeldPayment[] = [];
  const legs = [...sale.drafts.flatMap((draft) => parkedTakenLegs(draft.data)), ...sale.liveLegs];
  for (const payment of ledgerPayments({ payments: legs })) {
    if (payment.sessionId === sessionId) held.push({ clientPaymentId: payment.id, method: payment.method, amountMinor: payment.amountMinor });
  }
  for (const order of orders) {
    if (order.syncStatus !== 'rejected') continue;
    const onStore = sentPayments(order.payments).slice(0, storeOrderLeft(order)?.recorded ?? 0);
    for (const payment of ledgerPayments(order)) {
      if (countedSessionOf(order, payment) !== sessionId || payment.orderPayAttemptId !== undefined || onStore.includes(payment)) continue;
      held.push({ clientPaymentId: payment.id, method: payment.method, amountMinor: payment.amountMinor });
    }
  }
  return held;
}

/** Page cash joins drawer cash. Other page keys always include a colon to separate them from till tenders. */
export function takingsKey(leg: { method: string; methodId?: string; orderPayAttemptId?: string }): string {
  if (leg.orderPayAttemptId === undefined) return legMethodId(leg);
  return leg.method === 'cash' ? 'cash' : `${leg.method}:${leg.methodId ?? ''}`;
}

/** Use the stored page title so the report and Z agree even if the host renames the gateway. */
export function pageTenderName(leg: { method: string; methodId?: string; reference?: string }): string {
  return leg.reference || leg.methodId || leg.method;
}

/** Page takings outside the drawer ledger, in the order's session. */
export function pagePaymentRows(orders: readonly PosOrder[]): (LedgerRow & { name: string })[] {
  return orders.flatMap((order) => sentPayments(zCountedPayments(order))
    .filter((leg) => leg.orderPayAttemptId !== undefined && leg.method !== 'cash')
    .map((leg) => ({
      session_id: order.sessionId, kind: 'other', method_id: takingsKey(leg), status: 'captured',
      amountMinor: leg.amountMinor, name: pageTenderName(leg),
    })));
}

/** Each uncertain leg belongs to exactly one session: the one it was carried to (to-check part B), else the one that took it, else (`sentWithoutSession`) the one that sold it: a reminder, in no figure. */
export function toCheckLedgerRows(orders: readonly (Parameters<typeof paymentLedgerRows>[0][number] & { toCheckSessionId?: string })[]): LedgerRow[] {
  return orders.flatMap((order) => paymentsToCheck(order).map((payment) => ({
    session_id: order.toCheckSessionId ?? payment.sessionId ?? order.sessionId, kind: payment.method === 'cash' ? 'cash' : 'other', method_id: payment.method, status: 'capture_uncertain', amountMinor: payment.amountMinor,
  })));
}

/** uvp (desk ruling Q11, 5 Dec 2026): each till leg paid back as `terminal_refund_owed`, in the session that took it (else its order's). Information only: nothing prompts a payout, and no figure uses it, so one sent without a session is kept by the session that sold it. */
export function terminalRefundsOwedRows(orders: readonly { sessionId?: string; payments: readonly { method: string; sessionId?: string; paidBackMinor?: number; paidBackKind?: string }[] }[]): LedgerRow[] {
  return orders.flatMap((order) => order.payments.flatMap((leg) => leg.paidBackKind === 'terminal_refund_owed' && leg.paidBackMinor !== undefined && leg.paidBackMinor > 0 ? [{
    session_id: leg.sessionId ?? order.sessionId, kind: 'other', method_id: leg.method, status: 'refund_owed', amountMinor: leg.paidBackMinor,
  }] : []));
}

export function refundOwedRows(refunds: readonly RefundRow[]): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const refund of refunds) {
    const owed = refund.result?.owed;
    if (refund.status !== 'applied' || !Array.isArray(owed)) continue;
    for (const part of owed) {
      if (!Number.isSafeInteger(part?.totalMinor) || part.totalMinor <= 0) continue;
      rows.push({ session_id: refundCountingSession(refund), kind: 'other', method_id: part.methodId,
        status: 'refund_owed', amountMinor: part.totalMinor });
    }
  }
  return rows;
}

/** S3: the ledger rows of the live sale's taken legs (`useSale`'s `registerView().takenLegs`), each in the session that took it. */
export function liveLedgerRows(legs: readonly Payment[]): LedgerRow[] {
  return paymentLedgerRows([{ payments: legs }]);
}

/** S3: the ledger rows of parked drafts' taken legs (`order_drafts` documents), mapped as `liveLedgerRows` maps the live sale's. */
export function parkedLedgerRows(drafts: readonly { data?: unknown }[]): LedgerRow[] {
  return liveLedgerRows(drafts.flatMap((draft) => parkedTakenLegs(draft.data)));
}

/** `type`, `voids` and `voided_by` are kept as WCPOS names them: neutral across backends. */
export type Movement = {
  id: string;
  session_id: string;
  type: string;
  amountMinor: number;
  voided_by?: string | null;
  voids?: string | null;
};

/**
 * Expected totals per tender method: the counted float, plus every captured ledger row for the
 * session (grouped under `cash` for cash rows, else `method_id`), plus its non-voided
 * paid-in/paid-out movements, minus the applied refunds it counts (`refundCountingSession`): its own, and late
 * refunds of an earlier session paid out from its drawer (#1537).
 *
 * A movement is excluded when its own `voided_by` is set, or when a `type: 'void'` row's
 * `voids` names its id; the `void` row itself carries no amount of its own.
 */
export function deriveExpected({
  session,
  movements,
  ledgerRowsBySession,
  refunds,
}: {
  session: { id: string; countedFloatMinor: number };
  movements: readonly Movement[];
  ledgerRowsBySession: readonly LedgerRow[];
  refunds?: readonly RefundRow[];
}): Record<string, number> {
  // A Map, so a method id named like an Object.prototype member (`__proto__`) stays an ordinary key.
  const totals = new Map<string, number>([['cash', session.countedFloatMinor]]);
  const plus = (method: string, amount: number) => totals.set(method, (totals.get(method) ?? 0) + amount);
  for (const row of ledgerRowsBySession) {
    if (row.session_id !== session.id || row.status !== 'captured') continue;
    plus(row.kind === 'cash' ? 'cash' : row.method_id, row.amountMinor);
  }
  const voids = new Set(
    movements
      .filter((row) => row.session_id === session.id && row.type === 'void')
      .map((row) => row.voids),
  );
  for (const row of movements) {
    if (row.session_id !== session.id || row.voided_by || voids.has(row.id)) continue;
    if (row.type === 'paid_in') plus('cash', row.amountMinor);
    if (row.type === 'paid_out') plus('cash', -row.amountMinor);
  }
  for (const refund of refunds ?? []) {
    if (refund.status !== 'applied' || refundCountingSession(refund) !== session.id) continue;
    for (const [method, amount] of refundAmounts(refund)) plus(method, -amount);
  }
  return Object.fromEntries(totals);
}

export interface DrawerTerm { amountMinor: number; count: number }
export interface DrawerTerms {
  /** Card payments the store may not have captured (#1741 ruling 2). The later order's row adds nothing to expected or a total; the same card on the refused order may still be in this session's expected figure (#3555). Set by deriveDrawerTerms. */
  cardsToCheck?: DrawerTerm;
  /** Terminal refunds and parts still owed by the store, outside expected and every total. Set by deriveDrawerTerms. */
  terminalRefundsOwed?: DrawerTerm;
  floatMinor: number;
  cashSales: DrawerTerm;
  cashRefunds: DrawerTerm;
  /** Cash handed back in this session for refunds made in an earlier session (#1537). */
  lateCashRefunds: DrawerTerm;
  paidIn: DrawerTerm;
  paidOut: DrawerTerm;
  noSales: number;
  /** The session's standing voids (WCPOS v2 till strip "N voids"): its `void` movements that are not themselves voided. Set by deriveDrawerTerms. */
  voids?: number;
  /** Non-cash methods: captured rows minus applied refunds, keyed by method_id. */
  otherTenders: Record<string, DrawerTerm>;
  /** Non-cash page payments by takingsKey, outside expected and the cashier's count. */
  pageTenders?: Record<string, DrawerTerm & { name?: string }>;
  /**
   * Cash sales − cash refunds + other tenders + page tenders, with late refunds left out
   * entirely: their non-cash parts are added back, so no late refund changes it (#1537).
   * Plus the session's payments sent without a session, which are in no tender (`soldWithoutSession`, ADR-107), as on its report.
   */
  sessionSalesMinor: number;
  /** Exactly deriveExpected's result for the same input. */
  expected: Record<string, number>;
}

/**
 * `deriveExpected`'s figures term by term, each with the number of rows behind it, for the
 * register panel's drawer ledger (WCPOS v2 `deriveDrawerTerms`, `packages/query/src/register-session/expected.ts:210-342`).
 * It applies `deriveExpected`'s filters, and `expected` is `deriveExpected`'s own result, so
 * `expected.cash` is float + cash sales − cash refunds − late cash refunds + paid in − paid out, and each other
 * method's figure is its `otherTenders` amount. A refund counts once per method it touches. A late refund's cash
 * (made in an earlier session, counted here, #1537) is `lateCashRefunds`, not `cashRefunds`; its other methods are in
 * `otherTenders` as any refund's are. `sessionSalesMinor` leaves late refunds out entirely: their cash is not in
 * `cashRefunds`, and their other methods' amounts, which lower `otherTenders`, are added back.
 * Non-cash page rows add to `pageTenders` and `sessionSalesMinor` only.
 */
export function deriveDrawerTerms(input: Parameters<typeof deriveExpected>[0] & {
  toCheckRows?: readonly LedgerRow[]; owedRows?: readonly LedgerRow[]; pageRows?: readonly (LedgerRow & { name?: string })[];
  pageRefundRows?: readonly PageRefundRow[]; soldWithoutSessionMinor?: number;
}): DrawerTerms {
  const { session, movements, ledgerRowsBySession, refunds } = input;
  const term = (): DrawerTerm => ({ amountMinor: 0, count: 0 });
  const add = (target: DrawerTerm, amountMinor: number) => {
    target.amountMinor += amountMinor;
    target.count += 1;
  };
  const [cashSales, cashRefunds, lateCashRefunds, paidIn, paidOut] = [term(), term(), term(), term(), term()];
  const cardsToCheck = term();
  for (const row of input.toCheckRows ?? []) if (row.session_id === session.id) add(cardsToCheck, row.amountMinor);
  const terminalRefundsOwed = term();
  for (const row of input.owedRows ?? []) if (row.session_id === session.id) add(terminalRefundsOwed, row.amountMinor);
  // A Map, so a `__proto__` method id never writes onto Object.prototype.
  const others = new Map<string, DrawerTerm>();
  const other = (method: string) => others.get(method) ?? others.set(method, term()).get(method)!;
  let noSales = 0;
  let standingVoids = 0;
  // A late refund's non-cash amounts: in otherTenders (and expected), but added back to sessionSalesMinor (#1537).
  let lateOtherMinor = 0;
  for (const row of ledgerRowsBySession) {
    if (row.session_id !== session.id || row.status !== 'captured') continue;
    const method = row.kind === 'cash' ? 'cash' : row.method_id;
    add(method === 'cash' ? cashSales : other(method), row.amountMinor);
  }
  const voids = new Set(movements.filter((row) => row.session_id === session.id && row.type === 'void').map((row) => row.voids));
  for (const row of movements) {
    if (row.session_id !== session.id || row.voided_by || voids.has(row.id)) continue;
    if (row.type === 'paid_in') add(paidIn, row.amountMinor);
    if (row.type === 'paid_out') add(paidOut, row.amountMinor);
    if (row.type === 'no_sale') noSales += 1;
    if (row.type === 'void') standingVoids += 1;
  }
  for (const refund of refunds ?? []) {
    if (refund.status !== 'applied' || refundCountingSession(refund) !== session.id) continue;
    const late = refund.sessionId !== session.id;
    for (const [method, amount] of refundAmounts(refund)) {
      if (method === 'cash') add(late ? lateCashRefunds : cashRefunds, amount);
      else {
        add(other(method), -amount);
        if (late) lateOtherMinor += amount;
      }
    }
  }
  const page = new Map<string, DrawerTerm & { name?: string }>();
  let pageMinor = 0;
  for (const row of input.pageRows ?? []) {
    if (row.session_id !== session.id || row.status !== 'captured') continue;
    const tender = page.get(row.method_id) ?? term();
    add(tender, row.amountMinor);
    page.set(row.method_id, { ...tender, name: row.name });
    pageMinor += row.amountMinor;
  }
  for (const row of input.pageRefundRows ?? []) {
    if (row.session_id !== session.id) continue;
    const tender = page.get(row.method_id) ?? { ...term(), name: row.name };
    add(tender, -row.amountMinor);
    page.set(row.method_id, tender);
    if (!row.late) pageMinor -= row.amountMinor;
  }
  const otherTenders = Object.fromEntries(others);
  const otherMinor = Object.values(otherTenders).reduce((sum, row) => sum + row.amountMinor, 0);
  return {
    cardsToCheck,
    terminalRefundsOwed,
    voids: standingVoids,
    floatMinor: session.countedFloatMinor, cashSales, cashRefunds, lateCashRefunds, paidIn, paidOut, noSales, otherTenders,
    ...(page.size ? { pageTenders: Object.fromEntries(page) } : {}),
    sessionSalesMinor: cashSales.amountMinor - cashRefunds.amountMinor + otherMinor + lateOtherMinor + pageMinor + (input.soldWithoutSessionMinor ?? 0),
    expected: deriveExpected(input),
  };
}

type TillLeg = { id?: string; method: string; methodId?: string; amountMinor: number; storePaymentId?: string; orderPayAttemptId?: string; sessionId?: string; sentWithoutSession?: true };
type TillOrder = { sessionId?: string; payments: readonly TillLeg[]; storeSettlement?: Pick<PosOrderStoreSettlement, 'kind' | 'state' | 'legs'> };

/**
 * Takings per payment method for one session, for the closure sheet: captured till and page payments (`zCountedPayments`) in
 * `sessionId` (`countedSessionOf`), grouped by `takingsKey`, with the number of
 * payments behind each. Drawer ledger rows keep `method_id: payment.method` (#256, ADR-070 decision 1).
 * Non-cash page rows keep the full key, escaped on the stored Z. The figures sum to
 * deriveDrawerTerms' cash sales plus other and page tenders before refunds. `extra` adds taken legs no order holds yet (S3: a
 * parked draft's `parkedTakenLegs`, the live sale's `registerView().takenLegs`), each counted only in its own `sessionId`; they are legs,
 * not `LedgerRow`s, because a row keeps no `methodId` to key by. Refunds and movements are not here: they are keyed
 * by the wire method. The map has no prototype, so a platform id such as `__proto__` or `toString` is a key like any other.
 * A leg paid back to 0 (uvp, ruling Q6) is not taken, as in deriveDrawerTerms.
 */
export function takingsByMethod(
  orders: readonly TillOrder[], sessionId: string, extra: readonly TillLeg[] = [],
): Record<string, DrawerTerm> {
  const takings: Record<string, DrawerTerm> = Object.create(null);
  for (const order of [...orders, { payments: extra }] as readonly TillOrder[]) {
    for (const payment of sentPayments(zCountedPayments(order))) {
      if (countedSessionOf(order, payment) !== sessionId) continue;
      const term = (takings[takingsKey(payment)] ??= { amountMinor: 0, count: 0 });
      term.amountMinor += payment.amountMinor;
      term.count += 1;
    }
  }
  return takings;
}
