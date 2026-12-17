/** A payment's state as the store's server reports it. `authorized`: the card holds the money and the server captures it when the order is recorded. */
export type ServerTerminalState = 'pending' | 'authorized' | 'declined' | 'cancelled';

/** The refusal codes a server terminal may answer (the 4 Dec VendurePOS collect contract), including the provider's refusal to create a payment; any other string is kept. */
export type ServerTerminalRefusalCode =
  | 'stripe_refused'
  | 'unknown_payment' | 'client_payment_id_reused' | 'payment_recorded' | 'already_captured' | 'payment_cancelled'
  | 'unknown_reader' | 'reader_busy' | 'reader_offline' | 'store_configuration' | 'invalid_payload';

export interface ServerTerminalCollectRequest {
  /** The leg's id; order.create sends it as the payment's clientPaymentId. */
  clientPaymentId: string;
  /** Integer minor units of `currency`. */
  amountMinor: number;
  currency: string;
  readerId: string;
  /** The leg's payment intent from an earlier answer; sent on every retry for the leg once known. */
  paymentIntentId?: string;
}

/** Names one payment intent of one leg. */
export interface ServerTerminalRef { clientPaymentId: string; paymentIntentId: string }

export type ServerTerminalAnswer =
  | { ok: true; paymentIntentId: string; state: ServerTerminalState; failureReason?: string | null;
      /** What the server holds or captured for this payment, in integer minor units, when it says; the till uses it in place of the leg's amount when the two differ (#2466). */
      amountMinor?: number }
  | { ok: false; code: ServerTerminalRefusalCode | (string & {}); message?: string; retryable?: boolean; paymentIntentId?: string };

/** A store server's card-terminal endpoints, implemented by the app over its own transport. A method may throw on a transport failure. */
export interface ServerTerminalClient {
  collect(request: ServerTerminalCollectRequest): Promise<ServerTerminalAnswer>;
  status(ref: ServerTerminalRef): Promise<ServerTerminalAnswer>;
  /**
   * Optional (#2466): the payment the store holds for a leg id, for a leg whose payment intent the till never learned
   * (for example the till went down between sending collect and the first answer). Answers like `status`;
   * `unknown_payment` when the store has no payment for the id. Without it the till keeps such a leg unknown, as before.
   */
  find?(clientPaymentId: string): Promise<ServerTerminalAnswer>;
  /**
   * Answers with the payment's state after the cancel. The POS releases the leg only on an ok `cancelled` answer or a `payment_cancelled`
   * refusal (#1944). An ok `declined` answer or an `unknown_payment` refusal (for example after the store lost its payment record) keeps
   * the leg held for a check with the card provider; the cashier may then release it by hand.
   */
  cancel(ref: ServerTerminalRef): Promise<ServerTerminalAnswer>;
}
