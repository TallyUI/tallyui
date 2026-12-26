import {
  noResponse, PAYMENT_OUTCOMES_MAX, parsePaymentOutcomes,
  type PaymentOutcome, type PaymentOutcomeQuery, type SyncContext,
} from '@tallyui/core';

import { routeRefusal } from './session-probe';

const PAYMENT_OUTCOMES_PATH = '/tally/v1/payment-outcomes';

// The permissions a till sells with, as for /tally/v1/info. No released plugin has the route yet, so its own list may still differ.
const PAYMENT_OUTCOMES_ACCEPTS = ['TallyPosSell', 'CreateOrder'] as const;

/** Asks the store how uncertain card payments ended (docs/contract/payment-outcomes-v1.md). Any failure rejects, so it is never read as an outcome. */
export async function vendurePaymentOutcomes(context: SyncContext, payments: readonly PaymentOutcomeQuery[]): Promise<PaymentOutcome[]> {
  if (payments.length === 0) return [];
  if (payments.length > PAYMENT_OUTCOMES_MAX) throw new TypeError(`Expected at most ${PAYMENT_OUTCOMES_MAX} payments`);

  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}${PAYMENT_OUTCOMES_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...context.headers },
    signal: context.signal,
    body: JSON.stringify({
      payments: payments.map(({ orderId, clientOrderId, clientPaymentId }) => ({ orderId, clientOrderId, clientPaymentId })),
    }),
  }).catch(noResponse);
  if (response.status === 401 || response.status === 403) {
    const refusal = await routeRefusal(context, PAYMENT_OUTCOMES_PATH, response.status, PAYMENT_OUTCOMES_ACCEPTS);
    if (refusal) throw refusal;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { message?: unknown } | null | undefined;
    throw new Error(`Vendure API error: ${response.status}${typeof body?.message === 'string' ? `: ${body.message}` : ''}`);
  }
  return parsePaymentOutcomes(await response.json(), payments);
}
