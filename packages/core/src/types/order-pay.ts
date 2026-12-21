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

/**
 * The store's own page that takes one order's whole payment through a web gateway (WOO-ORDER-PAY). Online only, read-only.
 * `read` rejects with `ConnectorUnauthorizedError` for credentials, a `code: 'network'` error when the store is unreachable,
 * and a plain Error for an unreadable answer. No rejection message carries the pay link.
 */
export interface OrderPay {
  /** Reads the order fresh to decide whether the page can take its whole payment. */
  read(context: SyncContext, orderId: string): Promise<OrderPayReading>;
}
