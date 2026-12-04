export const PAYMENT_STATE_UNKNOWN = 'payment_state_unknown';

/** The till cannot know whether the card's hold is live: the leg must stay held, never marked paid or unpaid (ruling B, U).
 * `captureBarred` means a cancel for this leg threw or answered cancelled, so the leg must never be recorded captured (ruling B, the capture rule). */
export class PaymentStateUnknownError extends Error {
  readonly code = PAYMENT_STATE_UNKNOWN;
  constructor(readonly paymentIntentId?: string, readonly captureBarred: boolean = false) {
    super(PAYMENT_STATE_UNKNOWN);
    this.name = 'PaymentStateUnknownError';
  }
}
