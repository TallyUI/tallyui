import { isWireQuantity, minorUnitDigits, parseCommandResult, type CommandResult, type OrderRefundEnvelope, type OrderRefundReading, type OrderRefundResult, type OrderRefundedSince } from '@tallyui/core';
import { createWooCall, type Answer } from './http';
import { readWooRefund, readWooRefundedSince } from './refund-read';
import { UUID, type WooRefundData } from './refund-wire';
import { wooDecimal, wooSignedMinor } from './register-transport';
import type { WooCommandTransportOptions, WooTransportOutcome } from './transport';

export type WooRefundTransportOptions = Pick<WooCommandTransportOptions, 'baseUrl' | 'getHeaders' | 'fetch' | 'timeoutMs'> & {
  now?: () => number;
};

// Only reject answers known to be safe. A rejection lets the till refund again under a new key.
// A WCPOS Pro update can cause a key conflict for the same body even if the first send paid the refund.
const refusals = new Map([
  ['wcpos_refund_refused', 422],
  ['wcpos_invalid_refund_destination', 400],
  ['wcpos_refund_gateway_unavailable', 400],
  ['wcpos_refund_nothing_captured', 422],
  ['wcpos_refund_not_allocatable', 400],
  ['wcpos_refund_unverified_payment', 409],
]);

// The store gives these answers before it reserves the key, so this send did nothing. An earlier send with
// the key may still be running or may have paid: hence `refused`, never `rejected`.
const refusedBeforeReserve = new Map([
  ['woocommerce_rest_cannot_create', 403], // The login may not refund.
  ['wcpos_refund_not_permitted', 403],
  ['woocommerce_rest_shop_order_invalid_id', 404], // No such order.
  ['rest_no_route', 404], // For example, WCPOS Pro is absent or off.
]);

function storedWire(payload: unknown): WooRefundData | undefined {
  const wire = payload as WooRefundData;
  if (wire?.format !== 'woo-refund-1' || typeof wire.orderId !== 'string' || !/^\d+$/.test(wire.orderId)
    || typeof wire.currency !== 'string' || !wire.currency || !Number.isSafeInteger(wire.totalMinor) || wire.totalMinor <= 0) return;
  if (!Array.isArray(wire.knownRefundIds) || !wire.knownRefundIds.every(id => typeof id === 'string')
    || ('storeTime' in wire && !Number.isFinite(wire.storeTime))) return;
  const { gateway, payments, body } = wire;
  const method = (m: WooRefundData['gateway']) => typeof m?.methodId === 'string' && typeof m.name === 'string' && typeof m.cash === 'boolean';
  if (!method(gateway) || !Array.isArray(payments) || !payments.every(p => method(p) && p.methodId && typeof p.id === 'string'
    && p.id && typeof p.page === 'boolean' && typeof p.provider === 'boolean' && typeof p.held === 'boolean')) return;
  if (body?.amount !== wooDecimal(wire.totalMinor, minorUnitDigits(wire.currency)) || typeof body.reason !== 'string'
    || !['original_method', 'cash'].includes(body.refund_destination) || body.api_refund !== (body.refund_destination === 'original_method')
    || typeof body.api_restock !== 'boolean' || !Array.isArray(body.line_items) || !body.line_items.length || !Array.isArray(body.meta_data)) return;
  if (!body.meta_data.every(entry => (entry?.key === '_wcpos_register' || entry?.key === '_wcpos_session')
    && typeof entry.value === 'string' && UUID.test(entry.value))) return;
  // A cash rounding fee line has quantity 0 and no tax. It never goes alone.
  if (!body.line_items.some(line => line?.quantity > 0)) return;
  if (!body.line_items.every(line => Number.isSafeInteger(line?.id) && line.id > 0
    && (isWireQuantity(line.quantity) || (line.quantity === 0 && line.refund_tax?.length === 0))
    && wooSignedMinor(line.refund_total, wire.currency) !== undefined && Array.isArray(line.refund_tax)
    && line.refund_tax.every(rate => Number.isSafeInteger(rate?.id) && rate.id > 0 && (wooSignedMinor(rate.refund_total, wire.currency) ?? 0) > 0))) return;
  return wire;
}

function readResult(wire: WooRefundData, body: Answer['body']): OrderRefundResult | undefined {
  const { currency, totalMinor, payments, gateway } = wire;
  const result = body?.refund_result;
  if (!Number.isSafeInteger(body?.id) || body.id <= 0 || String(body.order_id) !== wire.orderId
    || wooSignedMinor(body.amount, currency) !== totalMinor || result?.destination !== wire.body.refund_destination) return;
  const allocations = result.allocations === undefined ? [] : result.allocations;
  if (!Array.isArray(allocations)) return;
  const cash = result.destination === 'cash';
  const byMethod = new Map<string, number>();
  const pageMethods = new Map<string, WooRefundData['gateway']>();
  const refunds: OrderRefundResult['refunds'] = [];
  const owed: NonNullable<OrderRefundResult['owed']> = [];
  let returned = 0, outstanding = 0;
  function record(paymentId: string, amount: number, state: string, tender: 'cash' | 'external' | WooRefundData['gateway']) {
    let key: string;
    if (typeof tender === 'string') key = tender;
    else {
      const { methodId, name, cash } = tender;
      key = !cash && (methodId === 'cash' || methodId === 'external') ? `external:${methodId}` : methodId;
      pageMethods.set(key, { methodId, name, cash });
    }
    byMethod.set(key, (byMethod.get(key) ?? 0) + amount);
    refunds.push({ id: String(body.id), paymentId, totalMinor: amount, state });
    returned += amount;
  }

  const paymentIds = new Set<string>();
  for (const leg of allocations) {
    const payment = payments.find(p => p.id === leg?.payment_id);
    const amount = wooSignedMinor(leg?.amount, currency);
    if (!payment || payment.methodId !== leg.method_id || amount === undefined || !Number.isSafeInteger(amount) || amount <= 0) return;
    if (paymentIds.has(payment.id)) return;
    paymentIds.add(payment.id);
    if (leg.status === 'failed') {
      outstanding += amount;
      owed.push({ paymentId: payment.id, methodId: payment.methodId, totalMinor: amount,
        ...(typeof leg.error === 'string' ? { message: leg.error } : {}) });
    } else if (leg.status === 'succeeded' || leg.status === 'pending') {
      const page = payment.page && (!cash || payment.cash);
      record(payment.id, amount, leg.status, page ? payment : cash || payment.cash ? 'cash' : 'external');
    } else return;
  }
  if (cash && returned + outstanding < totalMinor) {
    record('cash', totalMinor - returned - outstanding, 'succeeded', 'cash');
  } else if (!cash && !allocations.length) {
    const method = result.gateway_id;
    const source = payments.find(p => p.methodId === method) ?? (gateway.methodId === method ? gateway : undefined);
    if (!method || !source) return;
    record(method, totalMinor, 'succeeded', method === 'pos_cash' ? 'cash' : method === 'pos_card' ? 'external' : source);
  }
  if (!returned || returned + outstanding !== totalMinor) return;
  return { totalMinor: returned, byMethod: Object.fromEntries(byMethod), refunds,
    ...(pageMethods.size ? { pageMethods: Object.fromEntries(pageMethods) } : {}), ...(owed.length ? { owed } : {}) };
}

export function createWooRefundTransport(options: WooRefundTransportOptions): {
  send(batch: OrderRefundEnvelope[]): Promise<WooTransportOutcome>;
  readRefund(attempt: { envelope: OrderRefundEnvelope; lastSentAt: string }): Promise<OrderRefundReading>;
  readRefundedSince(attempt: { envelope: OrderRefundEnvelope }): Promise<OrderRefundedSince>;
} {
  const { call, retry } = createWooCall(options);
  async function sendOne({ id, payload }: OrderRefundEnvelope): Promise<CommandResult | WooTransportOutcome> {
    const wire = storedWire(payload);
    if (!wire) return { id, status: 'rejected', error: { code: 'invalid_payload', message: 'A stored WooCommerce refund is required.' } };
    const answer = await call(`orders/${wire.orderId}/refunds`, {
      method: 'POST', headers: { 'X-WCPOS-Idempotency-Key': id }, body: wire.body,
    });
    const { status, body } = answer;
    const storeCode = body?.code;
    if (status === 401 || (status === 403 && storeCode === 'rest_forbidden')) return { kind: 'unauthorized' };
    if (status === 426) return { kind: 'refused', status, reason: typeof storeCode === 'string' ? storeCode : 'update_required' };
    if (refusedBeforeReserve.get(storeCode) === status) return { kind: 'refused', status, reason: storeCode };
    if (refusals.get(storeCode) === status) {
      const unverified = storeCode === 'wcpos_refund_unverified_payment';
      const code = unverified ? 'order_state' : storeCode === 'wcpos_refund_nothing_captured' ? 'nothing_to_refund' : 'invalid_payload';
      return { id, status: 'rejected', error: { code, message: typeof body.message === 'string' ? body.message : storeCode,
        data: { storeCode, ...(unverified ? { state: 'unverified_payment' } : {}) } } };
    }
    if (status !== 201) return retry(answer, `status_${status}`);
    const refund = readResult(wire, body);
    return refund ? parseCommandResult({ id, status: 'applied', refund }) : retry(answer, 'bad_result');
  }

  return {
    readRefund: attempt => readWooRefund(attempt, call, storedWire, readResult, options.now),
    readRefundedSince: ({ envelope }) => readWooRefundedSince(envelope, call, storedWire),
    async send(batch) {
      const results: CommandResult[] = [];
      for (const envelope of batch) {
        const outcome = await sendOne(envelope).catch(() => ({ kind: 'retry' as const, reason: 'bad_result' }));
        if ('kind' in outcome) return results.length ? { kind: 'results', results } : outcome;
        results.push(outcome);
      }
      return { kind: 'results', results };
    },
  };
}
