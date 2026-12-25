/**
 * One line per payment method for a session: frozen on the Z (`breakdowns.payment_methods`) by `writeClosure`, and read
 * live by `useRegisterSession` for the X report and the hand-over slip. One implementation, so the two cannot drift.
 */
import type { PosRefund } from '../refund/pos-refund';
import { refundAmounts, refundCountingSession, type LedgerRow } from './expected';
import type { PageRefundRow } from './page-refunds';
import { isOwnPaymentOnly, refundOwnPaymentMinor, tillShareOfRefundTax } from './refund-till-share';

/** Minor units by method: `cash`, a till tender's id, or an escaped page key (`external:stripe`) with its stored title. */
export type PaymentMethodTotals = Record<string, { sales_minor: number; refunds_minor: number; name?: string }>;

/** RxDB reads stored fields by dot path, so a page or tax rate key carries no '[', ']', '\\' or '.'. '%' is escaped too, so it stays injective. */
export const escapeKey = (key: string) => key.replace(/[%.[\]\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** False when only the sale's own unsent payment was refunded: that refund is on no Z. `pageRefundRows` is `splitPageRefunds`'s. */
export function refundMovedMoney(refund: PosRefund, pageRefundRows: readonly PageRefundRow[]): boolean {
  return pageRefundRows.some((row) => row.refund_id === refund.id && row.amountMinor !== 0) || !isOwnPaymentOnly(refund);
}

/** Own refunds: made here and counted here. An own refund stamped as applied in a later session counts there instead. */
export function countedOwnRefunds(refunds: readonly PosRefund[], pageRefundRows: readonly PageRefundRow[], sessionId: string): PosRefund[] {
  return refunds.filter((refund) => refund.status === 'applied' && refund.sessionId === sessionId
    && refundCountingSession(refund) === sessionId && refundMovedMoney(refund, pageRefundRows));
}

export function closureRefunds(refunds: readonly PosRefund[], pageRefundRows: readonly PageRefundRow[], sessionId: string) {
  const countedRefunds = countedOwnRefunds(refunds, pageRefundRows, sessionId);
  const lateRefunds = refunds.filter((refund) => refund.status === 'applied' && refund.appliedSessionId === sessionId
    && refund.sessionId !== sessionId && refundMovedMoney(refund, pageRefundRows));
  return { countedRefunds, lateRefunds };
}

/** The session's sales and own refunds per method, in order of first appearance. Late refunds stay out: the Z lists them apart (#1537). */
export function paymentMethodTotals({ sessionId, rows, pageRows, refunds, pageRefundRows }: {
  sessionId: string;
  /** Ledger rows of the session's orders, parked legs and live legs; another session's are skipped. */
  rows: readonly LedgerRow[];
  /** `pagePaymentRows` of the same orders. */
  pageRows: readonly (LedgerRow & { name: string })[];
  /** `splitPageRefunds`'s two results. */
  refunds: readonly PosRefund[];
  pageRefundRows: readonly PageRefundRow[];
}): PaymentMethodTotals {
  // A Map, so a method id named like an Object.prototype member (`__proto__`) stays an ordinary key.
  const totals = new Map<string, PaymentMethodTotals[string]>();
  const of = (method: string) => totals.get(method) ?? { sales_minor: 0, refunds_minor: 0 };
  for (const row of rows) {
    if (row.session_id !== sessionId) continue;
    const method = row.kind === 'cash' ? 'cash' : row.method_id;
    totals.set(method, { ...of(method), sales_minor: of(method).sales_minor + row.amountMinor });
  }
  for (const refund of countedOwnRefunds(refunds, pageRefundRows, sessionId)) {
    for (const [method, amount] of refundAmounts(refund)) {
      totals.set(method, { ...of(method), refunds_minor: of(method).refunds_minor + amount });
    }
  }
  for (const row of pageRows) {
    if (row.session_id !== sessionId) continue;
    const method = escapeKey(row.method_id);
    totals.set(method, { ...of(method), sales_minor: of(method).sales_minor + row.amountMinor, name: row.name });
  }
  for (const row of pageRefundRows) {
    if (row.session_id !== sessionId || row.late) continue;
    const method = escapeKey(row.method_id);
    totals.set(method, { ...of(method), refunds_minor: of(method).refunds_minor + row.amountMinor, name: of(method).name ?? row.name });
  }
  return Object.fromEntries(totals);
}

export function lateRefundRow(refund: PosRefund, pageRefundRows: readonly PageRefundRow[]) {
  const byMethod = refundAmounts(refund);
  for (const row of pageRefundRows) {
    if (row.refund_id === refund.id) byMethod.push([escapeKey(row.method_id), row.amountMinor]);
  }
  const totals = new Map<string, number>();
  for (const [method, amount] of byMethod) {
    totals.set(method, (totals.get(method) ?? 0) + amount);
  }
  const { envelope } = refund;
  // As for an own refund: a v2 envelope's handed-back rounding, sign flipped (ADR-080 amendment 4).
  const rounding = envelope.version >= 2 ? envelope.payload.cashRoundingMinor ?? 0 : 0;
  const tillMinor = byMethod.reduce((sum, [, amount]) => sum + amount, 0);
  const { tax, exact } = tillShareOfRefundTax(refund.tax, { tillMinor, roundingMinor: rounding, ownMinor: refundOwnPaymentMinor(refund) });
  const rates = tax?.rates ?? [];
  const unassigned = tax ? tax.taxMinor - rates.reduce((sum, rate) => sum + rate.taxMinor, 0) : 0;
  return {
    refund_id: refund.id, order_id: refund.orderId, session_id: refund.sessionId,
    by_method: Object.fromEntries(totals),
    amount_minor: tillMinor,
    ...(tax ? { tax_minor: tax.taxMinor } : {}),
    ...(rates.length > 0 ? { tax_rates: rates.map(({ ratePpm, code, netMinor, taxMinor }) => ({
      rate_ppm: ratePpm, ...(code ? { code } : {}), net_minor: netMinor, tax_minor: taxMinor,
    })) } : {}),
    ...(unassigned !== 0 ? { tax_unassigned_minor: unassigned } : {}),
    ...(rounding !== 0 ? { cash_rounding_minor: -rounding } : {}),
    ...(!exact || !tax || envelope.payload.adjustmentMinor !== 0 || unassigned !== 0 ? { tax_partial: true } : {}),
  };
}
