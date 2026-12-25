export const PAYMENT_OUTCOMES_MAX = 50;

export interface PaymentOutcomeQuery {
  /** The store's order id. */
  orderId: string;
  clientOrderId: string;
  clientPaymentId: string;
}

export type PaymentOutcome = { clientOrderId: string; clientPaymentId: string } & (
  | { state: 'captured' }
  | { state: 'failed'; holdReleased: boolean }
  | { state: 'unknown' }
);

export function parsePaymentOutcomes(body: unknown, asked: readonly PaymentOutcomeQuery[]): PaymentOutcome[] {
  try {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return [];
    const { payments } = body as Record<string, unknown>;
    if (!Array.isArray(payments)) return [];

    // Use the first requested index for each pair. A conflict stays null even if another row follows.
    const outcomes: (PaymentOutcome | null)[] = [];
    for (const row of payments) {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
      const { clientOrderId, clientPaymentId, state, holdReleased } = row as Record<string, unknown>;
      if (typeof clientOrderId !== 'string' || typeof clientPaymentId !== 'string') continue;
      const index = asked.findIndex(q => q.clientOrderId === clientOrderId && q.clientPaymentId === clientPaymentId);
      if (index < 0) continue;

      let outcome: PaymentOutcome;
      if (state === 'captured' || state === 'unknown') outcome = { clientOrderId, clientPaymentId, state };
      else if (state === 'failed' && typeof holdReleased === 'boolean') outcome = { clientOrderId, clientPaymentId, state, holdReleased };
      else continue;

      const previous = outcomes[index];
      if (previous === undefined) outcomes[index] = outcome;
      else if (previous && (previous.state !== state || (previous.state === 'failed' && previous.holdReleased !== holdReleased))) {
        outcomes[index] = null;
      }
    }
    return outcomes.filter(outcome => outcome !== null);
  } catch {
    return [];
  }
}
