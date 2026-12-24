export const PAYMENT_STATE_UNKNOWN = 'payment_state_unknown';

/** The till cannot know whether the card's hold is live: the leg must stay held, never marked paid or unpaid (ruling B, U).
 * `captureBarred` means a cancel for this leg threw or answered cancelled, so the leg must never be recorded captured (ruling B, the capture rule).
 * `providerTaken` means the provider says it holds or took the money.
 * `notFound` means the store's find answered it has no payment for the leg id, and the id's UUIDv7 time was at least 60 s old when the answer came (#2466): a collect the server is still processing is never read as no payment. */
export class PaymentStateUnknownError extends Error {
  readonly code = PAYMENT_STATE_UNKNOWN;
  constructor(readonly paymentIntentId?: string, readonly captureBarred: boolean = false, readonly notFound: boolean = false, readonly providerTaken: boolean = false) {
    super(PAYMENT_STATE_UNKNOWN);
    this.name = 'PaymentStateUnknownError';
  }
}
