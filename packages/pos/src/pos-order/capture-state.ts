import { knownWarnings, type PaymentOutcome, type PaymentOutcomeQuery } from '@tallyui/core';
import type { PosOrder, PosOrderPaymentOutcome } from './types';

type CaptureState = { state: 'uncertain' } | { state: 'failed'; holdReleased: boolean } | { state: 'captured' };

export function captureStates(order: { syncStatus?: string; warnings?: unknown; paymentOutcomes?: readonly PosOrderPaymentOutcome[] }) {
  const states = new Map<string, CaptureState>();
  if (order.syncStatus !== 'applied') return states;
  for (const warning of knownWarnings(order.warnings)) {
    if (warning.code === 'payment_capture_failed') {
      states.set(warning.clientPaymentId, { state: 'failed', holdReleased: warning.holdReleased });
    } else if (warning.code === 'payment_capture_uncertain' && !states.has(warning.clientPaymentId)) {
      states.set(warning.clientPaymentId, { state: 'uncertain' });
    }
  }
  for (const row of order.paymentOutcomes ?? []) {
    if (states.has(row.paymentId)) states.set(row.paymentId, row.state === 'failed'
      ? { state: 'failed', holdReleased: row.holdReleased } : { state: 'captured' });
  }
  return states;
}

export function openCaptures(order: PosOrder): PaymentOutcomeQuery[] {
  const orderId = order.serverRefs?.orderId;
  if (typeof orderId !== 'string' || !orderId) return [];
  const states = captureStates(order);
  const open: PaymentOutcomeQuery[] = [];
  for (const { id } of order.payments) {
    const current = states.get(id);
    if (current?.state === 'uncertain' || (current?.state === 'failed' && !current.holdReleased)) {
      open.push({ orderId, clientOrderId: order.id, clientPaymentId: id });
    }
  }
  return open;
}

export function addPaymentOutcome(order: PosOrder, outcome: PaymentOutcome, at: string): boolean {
  const paymentId = outcome.clientPaymentId;
  if (outcome.state === 'unknown' || outcome.clientOrderId !== order.id
    || !openCaptures(order).some(query => query.clientPaymentId === paymentId)) return false;
  const current = captureStates(order).get(paymentId);
  if (current?.state === 'failed' && outcome.state === 'failed' && current.holdReleased === outcome.holdReleased) return false;
  (order.paymentOutcomes ??= []).push(outcome.state === 'failed'
    ? { paymentId, state: 'failed', holdReleased: outcome.holdReleased, at } : { paymentId, state: 'captured', at });
  order.captureChangedAt = order.updatedAt = at;
  return true;
}
