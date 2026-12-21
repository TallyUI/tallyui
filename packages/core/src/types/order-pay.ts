import type { OrderCreateEnvelope } from './commands';
import type { SyncContext } from './connector';
import type { PaymentMethodDescriptor } from './payment-methods';

/** The store's order-pay page for one order. Its URL holds the order key, a secret, so the object exposes only the origin. */
export interface OrderPayPage {
  /** The page's origin (scheme, host, port; no path or query): safe to log and to pin frame messages to. */
  readonly origin: string;
  /** The page URL with the cashier's access token on its query, for the host's frame only: never stored, logged or kept in history. */
  withToken(token: string): string;
}

/** Why the store's order-pay page cannot take this order's payment now. */
export type OrderPayRefusal =
  /** The store does not support order pay. */
  | 'unsupported'
  /** The order ID is invalid or the store did not return it. */
  | 'not_found'
  /** The order is paid or lacks explicit unpaid dates. */
  | 'paid'
  /** The order status does not allow payment. */
  | 'not_payable'
  /** The order has no positive total to collect. */
  | 'nothing_due'
  /** The page records payment only for a POS order. */
  | 'not_pos_order'
  /** The ledger or gateway attempts cannot be read reliably. */
  | 'ledger_unreadable'
  /** A payment is pending, authorized or awaiting a gateway result. */
  | 'payment_in_motion'
  /** The order holds a captured till payment and the page takes only a whole sale. */
  | 'till_payment'
  /** The store returned no usable pay link. */
  | 'no_link'
  /** The pay link uses an insecure protocol. */
  | 'insecure_link'
  /** The pay link carries credentials or points outside the store. */
  | 'foreign_link'
  /** The store has no enabled webview gateway for this page. */
  | 'no_methods';

/** A page for the whole order payment and its gateways, or the reason the page cannot take payment. */
export type OrderPayReading =
  | {
    status: 'payable'; orderId: string; page: OrderPayPage; totalMinor: number; currency: string; methods: PaymentMethodDescriptor[];
    /** The ids of the page's methods whose money goes in the till's drawer: the store's enabled cash-kind methods the page offers. Empty when none. */
    drawerMethodIds: string[];
  }
  | { status: 'refused'; orderId: string; reason: OrderPayRefusal; orderStatus?: string };

/** One push of a sale as a pending, unpaid store order before its order-pay page (WOO-ORDER-PAY 3d). */
export interface OrderPushRequest {
  /** The push's mutation id: the same on every resend of this push, never the envelope id. */
  pushId: string;
  /** The record uuid the store order is keyed by. */
  recordId: string;
  /** The sale's zero-payment create envelope, its `payload.clientOrderId` equal to `recordId`. Required unless `adoptOnly`. */
  envelope?: OrderCreateEnvelope;
  /** The connector's own local form of the order (the till's frozen order), as the order transport's `context.local`; a connector that needs none ignores it. */
  local?: unknown;
  /** Read only: find the order a lost push answer may have left, never create one. Its absence answers `absent`.
   * An adopt-only push may return `cancelled` or `failed` for an unpaid order, but a full push never does. */
  adoptOnly?: true;
}

/** `adopted`: the store already held this sale's order (a lost answer), and nothing was created.
 * `absent`: only for `adoptOnly`; the store's uuid resolver says it holds no order for this record uuid. */
export type OrderPushResult =
  | { kind: 'pushed'; storeOrderId: string; displayId: string; totalMinor: number; currency: string; status: string; adopted: boolean }
  | { kind: 'absent' }
  | { kind: 'refused'; code: string; message: string }
  | { kind: 'retry'; reason: string };

/**
 * The store's own page that takes one order's whole payment through a web gateway (WOO-ORDER-PAY). Online only.
 * `read` rejects with `ConnectorUnauthorizedError` for credentials, a `code: 'network'` error when the store is unreachable,
 * and a plain Error for an unreadable answer. No rejection message carries the pay link.
 */
export interface OrderPay {
  /** Reads the order fresh to decide whether the page can take its whole payment. */
  read(context: SyncContext, orderId: string): Promise<OrderPayReading>;
  /** Reads the store by the record uuid first and adopts the pending, unpaid order it finds; creates only when the store has
   * no such record; never creates a second order for one record uuid. Rejects `ConnectorUnauthorizedError` for credentials. */
  push?(context: SyncContext, request: OrderPushRequest): Promise<OrderPushResult>;
}
