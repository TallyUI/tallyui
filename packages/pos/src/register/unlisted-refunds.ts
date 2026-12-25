import { adminRejectedOrderIds } from '../pos-order/admin-rejected';
import type { PosOrder } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { lateRefundRow, refundMovedMoney } from './closure-payment-methods';
import { refundCountingSession, refundsOfStandingSales } from './expected';
import { splitPageRefunds } from './page-refunds';
import type { Closure, RegisterSession } from './schemas';

export interface UnlistedRefund {
  refundId: string; orderId: string; sessionId: string; closureNumber: number; closedAt: string;
  amountMinor: number; cashMinor: number; byMethod: Record<string, number>; refundedAt: string; appliedAt: string;
}

export function unlistedRefunds({ refunds, orders, refundedOrders = [], sessions, closures, registerId }: {
  refunds: readonly PosRefund[]; orders: readonly PosOrder[]; refundedOrders?: readonly PosOrder[];
  sessions: readonly RegisterSession[]; closures: readonly Closure[]; registerId: string;
}): UnlistedRefund[] {
  const closed = new Map<string, Closure>();
  const listed = new Set<string>();
  for (const closure of closures) {
    if (closure.register_id !== registerId) continue;
    closed.set(closure.session_id, closure);
    const { refund_ids, late_refunds, noted_late_refunds } = closure.breakdowns;
    if (Array.isArray(refund_ids)) for (const id of refund_ids) listed.add(id);
    for (const rows of [late_refunds, noted_late_refunds]) {
      if (Array.isArray(rows)) for (const row of rows) listed.add(row?.refund_id);
    }
  }
  // Superseded and abandoned sessions never get a closure.
  const existing = new Set(sessions.filter(({ status }) => status !== 'superseded' && status !== 'abandoned').map((row) => row.id));
  const stillToClose = (id: string) => !closed.has(id) && existing.has(id);
  const candidates = refunds.filter((refund) => refund.registerId === registerId && refund.status === 'applied'
    && !listed.has(refund.id) && !stillToClose(refundCountingSession(refund))
    && !(refund.lateAnswer && stillToClose(refund.lateAnswer.sessionId)));
  const known = [...orders, ...refundedOrders];
  const standing = refundsOfStandingSales(candidates, adminRejectedOrderIds(known), known);
  const split = splitPageRefunds(standing, known);
  const rows: UnlistedRefund[] = [];
  for (const refund of split.refunds) {
    const origin = closed.get(refund.sessionId);
    if (!origin || !Array.isArray(origin.breakdowns.refund_ids) || !refundMovedMoney(refund, split.pageRefundRows)) continue;
    const row = lateRefundRow(refund, split.pageRefundRows);
    rows.push({
      refundId: refund.id, orderId: refund.orderId, sessionId: refund.sessionId, closureNumber: origin.number,
      closedAt: origin.closed_at, amountMinor: row.amount_minor, cashMinor: row.by_method.cash ?? 0,
      byMethod: row.by_method, refundedAt: refund.createdAt, appliedAt: refund.updatedAt,
    });
  }
  return rows.sort((a, b) => a.appliedAt.localeCompare(b.appliedAt) || a.refundId.localeCompare(b.refundId));
}
