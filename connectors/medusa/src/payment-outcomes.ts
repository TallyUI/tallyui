import {
  ConnectorUnauthorizedError, noResponse, PAYMENT_OUTCOMES_MAX, parsePaymentOutcomes,
  type PaymentOutcome, type PaymentOutcomeQuery, type SyncContext,
} from '@tallyui/core';

export async function medusaPaymentOutcomes(context: SyncContext, payments: readonly PaymentOutcomeQuery[]): Promise<PaymentOutcome[]> {
  if (payments.length === 0) return [];
  if (payments.length > PAYMENT_OUTCOMES_MAX) throw new TypeError(`Expected at most ${PAYMENT_OUTCOMES_MAX} payments`);

  const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/tally/v1/payment-outcomes`, {
    method: 'POST',
    headers: { ...context.headers, 'Content-Type': 'application/json' },
    signal: context.signal,
    body: JSON.stringify({
      payments: payments.map(({ orderId, clientOrderId, clientPaymentId }) => ({ orderId, clientOrderId, clientPaymentId })),
    }),
  }).catch(noResponse);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const message = `Medusa API error: ${response.status}${error?.message ? `: ${error.message}` : ''}`;
    if (response.status === 401 || response.status === 403) throw new ConnectorUnauthorizedError(message, response.status);
    throw new Error(message);
  }
  return parsePaymentOutcomes(await response.json(), payments);
}
