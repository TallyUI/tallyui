import { ConnectorUnauthorizedError, type OrderPushRequest, type OrderPushResult, type SyncContext } from '@tallyui/core';
import { wooPluginSupportsOrderPay } from '../store-settings';
import { isConflict, otherAnswer, readPushed, settleCalls } from './settle';
import { toWooOrderPayload, wooMinorFromDecimal, type WooLocalOrder } from './transport';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function wooPushOrder(context: SyncContext, request: OrderPushRequest): Promise<OrderPushResult> {
  const { pushId, recordId, envelope, adoptOnly } = request;
  if (!UUID.test(pushId) || !UUID.test(recordId) || pushId === recordId
    // The read's mutation id is pushId with version nibble 8 and must never equal the create's.
    || pushId.charAt(14) === '8'
    || (!adoptOnly && (!envelope || envelope.payload.clientOrderId !== recordId || envelope.payload.payments.length !== 0
      || pushId === envelope.id || envelope.id === pushId.slice(0, 14) + '8' + pushId.slice(15)))) {
    return { kind: 'refused', code: 'invalid_payload', message: "The push needs distinct UUIDs and the sale's unpaid order." };
  }
  if (!adoptOnly && envelope && !(envelope.payload.totalMinor > 0)) {
    return { kind: 'refused', code: 'nothing_due', message: 'The order has no positive total to collect.' };
  }

  const { call, read } = settleCalls(context, recordId);
  const site = await call('site', { method: 'GET' });
  if (site.status === 401) throw new ConnectorUnauthorizedError('WooCommerce order push: HTTP 401', 401);
  if (site.status === 0 || site.aborted) return { kind: 'retry', reason: site.aborted ? 'timeout' : 'network' };
  if (site.status < 200 || site.status >= 300) return { kind: 'retry', reason: `status_${site.status}` };
  if (typeof site.body !== 'object' || site.body === null || Array.isArray(site.body)) return { kind: 'retry', reason: 'bad_body' };
  if (!wooPluginSupportsOrderPay(site.body?.wcpos_version)) {
    return { kind: 'refused', code: 'unsupported', message: 'The store does not support order pay.' };
  }

  // A lost create answer may have left the order at the store. Only the uuid resolver's 'gone' permits a create.
  const answer = await read(pushId);
  if (isConflict(answer)) {
    const found = readPushed(answer.body);
    if ('kind' in found) {
      if (found.kind === 'retry' || found.kind === 'refused') return found;
      return { kind: 'refused', code: 'unreadable', message: 'The store order could not be read.' };
    }
    const { unpaid, ...order } = found;
    // After a lost push answer, the till needs the id to confirm a cancelled order or cancel a failed one.
    if (unpaid && (order.status === 'pending' || order.status === 'pos-open'
      || (adoptOnly && (order.status === 'cancelled' || order.status === 'failed')))) {
      return { kind: 'pushed', ...order, adopted: true };
    }
    return { kind: 'refused', code: 'store_order_changed', message: `The store order for this sale changed at the store (status ${order.status}).` };
  }
  const outcome = otherAnswer(answer, 'read');
  if (outcome.kind === 'retry' || outcome.kind === 'refused') return outcome;
  if (outcome.kind !== 'gone') return { kind: 'refused', code: 'unreadable', message: 'The store order could not be read.' };
  if (adoptOnly || !envelope) return { kind: 'absent' };

  const mapped = toWooOrderPayload(envelope, request.local as WooLocalOrder | undefined, { ledger: true, forPush: true });
  if ('error' in mapped) return { kind: 'refused', ...mapped.error };
  const created = await call('push/orders', { method: 'POST', body: { mutationId: pushId, operation: 'create', collection: 'orders',
    recordId: envelope.payload.clientOrderId, baseRevision: null, payload: mapped.payload } });
  const { status, body, aborted } = created;
  if (status === 401) throw new ConnectorUnauthorizedError('WooCommerce order push: HTTP 401', 401);
  if (status === 0 || (status >= 200 && status < 300 && aborted)) return { kind: 'retry', reason: aborted ? 'timeout' : 'network' };
  if (isConflict(created)) return { kind: 'retry', reason: 'exists' };
  if (status === 200 || status === 201) {
    const doc = body?.document;
    if (doc?.status != null && doc.status !== 'pending' && doc.status !== 'pos-open') return { kind: 'retry', reason: 'store_state' };
    const currency = doc?.currency ?? envelope.payload.currency;
    const totalMinor = wooMinorFromDecimal(String(doc?.total), currency);
    if (doc?.id == null || totalMinor === undefined) return { kind: 'retry', reason: 'bad_body' };
    return { kind: 'pushed', storeOrderId: String(doc.id), displayId: String(doc.number ?? doc.id), totalMinor,
      currency, status: doc.status ?? 'pending', adopted: false };
  }
  if ([400, 422, 403, 413, 415].includes(status) || (status === 426 && body?.code === 'wcpos_update_required')) {
    const code = typeof body?.code === 'string' ? body.code : `status_${status}`;
    const message = body?.message ?? code;
    if (status === 400 && code === 'wcpos_insufficient_stock') return { kind: 'refused', code: 'insufficient_stock', message };
    if (status === 400 && code === 'woocommerce_rest_invalid_coupon') return { kind: 'refused', code: 'coupon_invalid', message };
    return { kind: 'refused', code, message };
  }
  return { kind: 'retry', reason: `status_${status}` };
}
