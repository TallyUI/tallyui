import type { OrderRefundEnvelope, OrderRefundReading } from '@tallyui/core';
import { gmtDate, minor, paymentLedger } from '../orders';
import type { createWooCall } from './http';
import type { WooRefundData } from './refund-wire';

const RUNNING = 5 * 60_000; // The store holds a running request for five minutes.
const MARGIN = 60 * 60_000; // Leave an hour on each side of key expiry.
const LIFETIME = 24 * MARGIN; // The store keeps the answer for a day. Allow that much clock skew on refund dates too.

const unknown = (reason: string): OrderRefundReading => ({ kind: 'unknown', reason });
const isRow = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const idText = (id: unknown) => typeof id === 'string' || typeof id === 'number' ? String(id) : '';

function timestamp(value: unknown, gmt = false) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return NaN;
  // Date.parse can roll a day that does not exist into the following month.
  const day = value.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  if (gmt) return gmtDate(value).getTime();
  return /(Z|[+-]\d{2}:?\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

export async function readWooRefund(
  attempt: { envelope: OrderRefundEnvelope; lastSentAt: string },
  call: ReturnType<typeof createWooCall>['call'],
  storedWire: (payload: unknown) => WooRefundData | undefined,
  now: () => number = Date.now,
): Promise<OrderRefundReading> {
  try {
    const { envelope, lastSentAt } = attempt;
    const wire = storedWire('wire' in envelope ? envelope.wire : undefined);
    if (!wire) return unknown('invalid_wire');
    const created = timestamp(envelope.createdAt), sent = timestamp(lastSentAt);
    if (!Number.isFinite(created) || !Number.isFinite(sent) || sent < created) return unknown('attempt_time');

    const { orderId, currency, totalMinor } = wire;
    const ids = new Set<string>();
    let pages = 1, possibleMatch = false;
    for (let page = 1; page <= pages; page++) {
      const { status, body, totalPages, aborted } = await call(`refunds?parent=${orderId}&per_page=100&dp=6&page=${page}`, { method: 'GET' });
      if (aborted || status !== 200 || !Array.isArray(body)) return unknown('refunds_read');
      const header = totalPages?.trim();
      const count = header && /^\d+$/.test(header) ? Number(header) : NaN;
      if (count > 10 || body.length > 100) return unknown('page_limit');
      if (count >= page) pages = Math.max(pages, count);
      else if (body.length === 100) return unknown('missing_pages');

      for (const row of body) {
        if (!Number.isSafeInteger(row?.id) || row.id <= 0 || !Number.isSafeInteger(row.parent_id)
          || String(row.parent_id) !== orderId || ids.has(String(row.id))) return unknown('refund_id');
        ids.add(String(row.id));
        const made = timestamp(row.date_created_gmt, true);
        if (!Number.isFinite(made)) return unknown('refund_date');
        let amount;
        try { amount = Math.abs(minor(row.amount, currency)); } catch { return unknown('refund_amount'); }
        if (!Number.isSafeInteger(amount)) return unknown('refund_amount');
        if (amount === totalMinor && made >= created - LIFETIME) possibleMatch = true;
      }
    }

    // Read last so a refund created during paging shows up as an id missing from the list.
    const { status, body, aborted } = await call(`orders?include=${orderId}&per_page=1&dp=6`, { method: 'GET' });
    if (aborted || status !== 200 || !Array.isArray(body) || body.length !== 1) return unknown('order_read');
    const order = body[0];
    if (idText(order?.id) !== orderId || order.currency !== currency) return unknown('order_mismatch');
    if (!Array.isArray(order.refunds) || order.refunds.length !== ids.size) return unknown('refund_ids');
    const missing = new Set(ids);
    for (const refund of order.refunds) {
      if (!missing.delete(idText(refund?.id))) return unknown('refund_ids');
    }
    // We do not read refund metadata to identify a refund by key, so a possible match stays unconfirmed.
    if (possibleMatch) return unknown('possible_match');

    if (!Array.isArray(order.meta_data) || order.meta_data.filter((meta: unknown) => isRow(meta) && meta.key === '_wcpos_payments').length > 1) {
      return unknown('payment_record');
    }
    const { present, payments } = paymentLedger(order.meta_data);
    if (present && !payments) return unknown('payment_record');
    // A gateway can pay and leave no trace if there were no ledger payments.
    if (wire.body.refund_destination === 'original_method' && (!wire.payments.length || !payments?.length)) return unknown('gateway');
    const paymentIds = new Set<string>();
    for (const payment of payments ?? []) {
      if (!isRow(payment) || typeof payment.id !== 'string' || !payment.id || paymentIds.has(payment.id)
        || typeof payment.method_id !== 'string' || !payment.method_id) return unknown('payment');
      paymentIds.add(payment.id);
      if (!('refunds' in payment)) continue;
      if (!Array.isArray(payment.refunds)) return unknown('payment_refunds');
      for (const entry of payment.refunds) {
        if (entry?.status === 'pending') return unknown('pending_refund');
        if ((entry?.status !== 'succeeded' && entry?.status !== 'failed') || typeof entry.provider_ref !== 'string') return unknown('ledger_entry');
        try { minor(entry.amount, currency); } catch { return unknown('ledger_amount'); }
        if (!ids.has(idText(entry.id))) return unknown('ledger_refund');
      }
    }

    const time = now();
    if (!Number.isFinite(time) || !Number.isFinite(new Date(time).getTime()) || time < sent) return unknown('clock');
    if (time - sent < RUNNING) return unknown('running');
    if (time - created < LIFETIME - MARGIN) return { kind: 'absent' };
    if (time - sent > LIFETIME + MARGIN) return { kind: 'released', error: { code: 'refund_released',
      message: 'The store has no record of this refund. Check the order in WooCommerce, then start a new refund.' } };
    return unknown('key_expiry');
  } catch {
    return unknown('read_failed');
  }
}
