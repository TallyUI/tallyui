export const PAYMENT_STATE_UNKNOWN = 'payment_state_unknown';

/** The till cannot know whether the card's hold is live: the leg must stay held, never marked paid or unpaid (ruling B, U). */
export class PaymentStateUnknownError extends Error {
  readonly code = PAYMENT_STATE_UNKNOWN;
  constructor(readonly paymentIntentId?: string) {
    super(PAYMENT_STATE_UNKNOWN);
    this.name = 'PaymentStateUnknownError';
  }
}
