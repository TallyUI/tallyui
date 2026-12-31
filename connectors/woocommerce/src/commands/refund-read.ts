import { minorUnitDigits, parseCommandResult, type OrderRefundEnvelope, type OrderRefundReading, type OrderRefundResult, type OrderRefundedSince } from '@tallyui/core';
import { minor, paymentLedger, reversedPayments } from '../orders';
import type { Answer, createWooCall } from './http';
import { paymentFacts, wirePayment, type WooRefundData } from './refund-wire';
import { wooDecimal } from './register-transport';

const REFUND_KEY = '_pos_refund_idempotency_key';
const RUNNING = 5 * 60_000; // The store holds a running request for five minutes.
const MARGIN = 60 * 60_000; // Leave an hour on each side of key expiry.
const LIFETIME = 24 * MARGIN; // The store keeps the answer for a day.

const unknown = (reason: string): OrderRefundReading => ({ kind: 'unknown', reason });
const isRow = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const idText = (id: unknown) => typeof id === 'string' || typeof id === 'number' ? String(id) : '';

function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return NaN;
  // Date.parse can roll a day that does not exist into the following month.
  const day = value.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  return /(Z|[+-]\d{2}:?\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

/** The payments the refund was built on, and those that replaced one of them since (#3613). A replacement comes later in the record. */
function knownPayments(wire: WooRefundData, current: Record<string, unknown>[]) {
  const known = [...wire.payments];
  for (const row of current) {
    const old = idText(row.corrects).toLowerCase();
    if (known.some(payment => payment.id.toLowerCase() === old) && !known.some(payment => payment.id === row.id)) known.push(wirePayment(row, wire.gateway));
  }
  return known;
}

export async function readWooRefund(
  attempt: { envelope: OrderRefundEnvelope; lastSentAt: string },
  call: ReturnType<typeof createWooCall>['call'],
  storedWire: (payload: unknown) => WooRefundData | undefined,
  readResult: (wire: WooRefundData, body: Answer['body']) => OrderRefundResult | undefined,
  now: () => number = Date.now,
): Promise<OrderRefundReading> {
  try {
    const { envelope, lastSentAt } = attempt;
    const wire = storedWire('wire' in envelope ? envelope.wire : undefined);
    if (!wire) return unknown('invalid_wire');
    const created = timestamp(envelope.createdAt), sent = Math.max(created, timestamp(lastSentAt));
    if (!Number.isFinite(created) || !Number.isFinite(sent)) return unknown('attempt_time');

    const { orderId, currency, totalMinor } = wire;
    const ids = new Set<string>();
    let own: { id: number; order_id: number; amount: string; destination: unknown; gateway_id: unknown; hasAllocations: boolean } | undefined;
    let pages = 1, possibleMatch = false;
    let start: number;
    try { start = now(); } catch { start = NaN; }
    for (let page = 1; page <= pages; page++) {
      const { status, body, totalPages, aborted } = await call(`refunds?parent=${orderId}&per_page=100&dp=6&page=${page}`, { method: 'GET' });
      // The plugin that owns this route is off or gone. That says nothing about the refund (#3424).
      if (!aborted && status === 404 && body?.code === 'rest_no_route') return unknown('refund_route_missing');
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
        let amount;
        try { amount = Math.abs(minor(row.amount, currency)); } catch { return unknown('refund_amount'); }
        if (!Number.isSafeInteger(amount)) return unknown('refund_amount');
        if (!Array.isArray(row.meta_data)) return unknown('refund_metadata');
        const metadata: Record<string, unknown>[] = row.meta_data.filter(isRow);
        const keys = metadata.filter(meta => meta.key === REFUND_KEY);
        if (keys.length > 1) return unknown('refund_key');
        if (keys[0]?.value === envelope.id) {
          if (own) return unknown('refund_key');
          own = { id: row.id, order_id: row.parent_id, amount: wooDecimal(amount, minorUnitDigits(currency)),
            hasAllocations: metadata.some(meta => meta.key === '_wcpos_refund_allocations'),
            destination: metadata.find(meta => meta.key === '_pos_refund_destination')?.value,
            gateway_id: metadata.find(meta => meta.key === '_pos_refund_gateway_id')?.value };
        }
        // The store adds the key after the row and skips an empty one, so a missing or blank key may be our own refund.
        const key = keys[0]?.value, otherKey = typeof key === 'string' && key.trim() !== '' && key !== envelope.id;
        if (amount === totalMinor && !otherKey && !wire.knownRefundIds.includes(String(row.id))) possibleMatch = true;
      }
    }

    // Read last so a refund created during paging shows up as an id missing from the list.
    const { status, body, aborted, date } = await call(`orders?include=${orderId}&per_page=1&dp=6`, { method: 'GET' });
    if (aborted || status !== 200 || !Array.isArray(body) || body.length !== 1) return unknown('order_read');
    const order = body[0];
    if (idText(order?.id) !== orderId || order.currency !== currency) return unknown('order_mismatch');
    if (!Array.isArray(order.refunds) || order.refunds.length !== ids.size) return unknown('refund_ids');
    const missing = new Set(ids);
    for (const refund of order.refunds) {
      if (!missing.delete(idText(refund?.id))) return unknown('refund_ids');
    }
    if (!own && possibleMatch) return unknown('possible_match');

    if (!Array.isArray(order.meta_data) || order.meta_data.filter((meta: unknown) => isRow(meta) && meta.key === '_wcpos_payments').length > 1) {
      return unknown('payment_record');
    }
    const { present, payments } = paymentLedger(order.meta_data);
    if (present && !payments) return unknown('payment_record');
    // A provider can pay a refund and leave no trace of it, with or without a payment record.
    const original = wire.body.refund_destination === 'original_method';
    if (!own && original && (!wire.payments.length || !payments?.length)) return unknown('gateway');
    const sources: Pick<WooRefundData['payments'][number], 'provider' | 'held'>[] = [...wire.payments];
    const paymentIds = new Set<string>(), heldNow = new Set<string>();
    const allocations: { payment_id: string; method_id: string; amount: string; status: string }[] = [];
    let allocated = 0;
    for (const payment of payments ?? []) {
      if (!isRow(payment) || typeof payment.id !== 'string' || !payment.id || paymentIds.has(payment.id)
        || typeof payment.method_id !== 'string' || !payment.method_id) return unknown('payment');
      paymentIds.add(payment.id);
      const facts = paymentFacts(payment, payment.method_id);
      sources.push(facts);
      if (facts.held) heldNow.add(payment.id);
      if (!('refunds' in payment)) continue;
      if (!Array.isArray(payment.refunds)) return unknown('payment_refunds');
      for (const entry of payment.refunds) {
        if (!own && entry?.status === 'pending') return unknown('pending_refund');
        if ((entry?.status !== 'succeeded' && entry?.status !== 'failed' && entry?.status !== 'pending')
          || (entry.provider_ref != null && typeof entry.provider_ref !== 'string')) return unknown('ledger_entry');
        let amount;
        try { amount = minor(entry.amount, currency); } catch { return unknown('ledger_amount'); }
        const id = idText(entry.id);
        if (!id || (!own && !ids.has(id))) return unknown('ledger_refund');
        if (own && id === String(own.id)) {
          if (allocations.some(leg => leg.payment_id === payment.id)) return unknown('duplicate_entry');
          allocations.push({ payment_id: payment.id, method_id: payment.method_id, amount: entry.amount, status: entry.status });
          allocated += amount;
        }
      }
    }

    if (!own && original && sources.some(payment => payment.provider && payment.held)) return unknown('gateway');

    let end: number;
    try { end = now(); } catch { end = NaN; }
    if (own) {
      if (allocations.length && allocations.every(leg => leg.status === 'failed')) return unknown('failed_refund');
      if (original && !allocations.length && own.hasAllocations) return unknown('owed_payment');
      const current = (payments ?? []).filter(isRow), known = knownPayments(wire, current);
      if (original && allocations.length && allocated < totalMinor) {
        const reversed = new Set([...reversedPayments(current)].map(row => row.id));
        const missing = known.filter(payment => (payment.held || heldNow.has(payment.id)) && !reversed.has(payment.id)
          && !allocations.some(leg => leg.payment_id === payment.id));
        if (missing.length !== 1) return unknown('owed_payment');
        allocations.push({ payment_id: missing[0].id, method_id: missing[0].methodId,
          amount: wooDecimal(totalMinor - allocated, minorUnitDigits(currency)), status: 'failed' });
      }
      const { id, order_id, amount, destination, gateway_id } = own;
      const refund = readResult({ ...wire, payments: known }, { id, order_id, amount, refund_result: { destination, gateway_id, allocations } });
      if (!refund) return unknown('bad_result');
      const result = parseCommandResult({ id: envelope.id, status: 'applied', refund });
      if (result.status !== 'applied' || !result.refund) return unknown('bad_result');
      return { kind: 'found', refund: result.refund };
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(new Date(start).getTime())
      || !Number.isFinite(new Date(end).getTime()) || start < sent || end < start) return unknown('clock');
    if (start - sent < RUNNING) return unknown('running');
    const storeNow = Date.parse(date ?? '');
    const elapsed = wire.storeTime !== undefined && Number.isFinite(storeNow) ? storeNow - wire.storeTime : undefined;
    if (end - created < LIFETIME - MARGIN) {
      if (elapsed !== undefined && elapsed >= LIFETIME - MARGIN) return unknown('clock');
      // From this one reading: a second read could show our own refund and take it for another one (#3417).
      return { kind: 'absent', ...([...ids].some(id => !wire.knownRefundIds.includes(id)) ? { refundedSince: true as const } : {}) };
    }
    if (start - sent > LIFETIME + MARGIN) {
      if (elapsed !== undefined && elapsed <= LIFETIME + MARGIN) return unknown('clock');
      return { kind: 'released', error: { code: 'refund_released',
        message: 'The store has no record of this refund. Check the order in WooCommerce, then start a new refund.' } };
    }
    return unknown('key_expiry');
  } catch {
    return unknown('read_failed');
  }
}

/**
 * For an `unsent` refund: has the order had another refund since it was built (#3417)? After a lost answer our own refund
 * can still arrive; it then counts as another one, and nothing is sent.
 */
export async function readWooRefundedSince(
  envelope: OrderRefundEnvelope,
  call: ReturnType<typeof createWooCall>['call'],
  storedWire: (payload: unknown) => WooRefundData | undefined,
): Promise<OrderRefundedSince> {
  try {
    const wire = storedWire('wire' in envelope ? envelope.wire : undefined);
    if (!wire) return 'unknown';
    const { status, body, aborted } = await call(`orders?include=${wire.orderId}&per_page=1&dp=6`, { method: 'GET' });
    if (aborted) return 'unknown';
    if (status === 401 || (status === 403 && body?.code === 'rest_forbidden')) return 'unauthorized';
    if (status !== 200 || !Array.isArray(body) || body.length !== 1) return 'unknown';
    const order = body[0];
    if (idText(order?.id) !== wire.orderId || order.currency !== wire.currency || !Array.isArray(order.refunds)) return 'unknown';
    const ids: string[] = order.refunds.map((refund: { id?: unknown } | null) => idText(refund?.id));
    if (ids.includes('')) return 'unknown';
    return ids.some(id => !wire.knownRefundIds.includes(id)) ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}
