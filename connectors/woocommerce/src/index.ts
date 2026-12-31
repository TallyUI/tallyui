import { combinePullAdapters, ConnectorUnauthorizedError, type TallyConnector } from '@tallyui/core';

import { wooProductSchema } from './schemas/products';
import { wooCouponSchema } from './schemas/coupons';
import { wooProductTraits } from './traits/product';
import { wooProductSync } from './sync/products';
import { wooProductReplication } from './replication/products';
import { wooCatalogueReconcile } from './reconcile/catalogue';
import { createWooReconcileFeed, MAX_IDS_PER_REQUEST } from './reconcile/feed';
import { createWooCouponFeed, wooCouponReconcile } from './reconcile/coupons';
import { createWooCustomers, WOO_CUSTOMER_SORTS } from './customers';
import { createWooOrders, WOO_ORDER_FILTERS, WOO_ORDER_SORTS } from './orders';
import { createWooRefunds } from './refunds';
import { wooStoreSettings, readWooCapabilities } from './store-settings';
import { wooListRegisters, wooRegisterTotals } from './registers';
import { wooStoreClock } from './store-clock';
import { wooClosures } from './closures';
import { wooPaymentMethods } from './payment-methods';
import { wooShippingMethods } from './shipping-methods';
import { wooReceiptTemplates } from './receipt-templates';
import { wooSettleRefusedOrder } from './commands/settle';
import { wooTenderCorrection } from './commands/tender-correction';
import { wooOrderEdit } from './order-edit';
import { wooProductEdit } from './product-edit';
import { version } from '../package.json';
import { wooOrderPay } from './order-pay';

/** One part of X-WCPOS-Client as WCPOS keeps it: lowercase [a-z0-9._-], at most 32 characters. */
export function wcposClientPart(part: string): string {
  return part.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32);
}

export class WooMissingTokenError extends ConnectorUnauthorizedError {
  constructor() {
    super('WooCommerce credentials have no WCPOS access token: sign in again', 401);
    this.name = 'WooMissingTokenError';
  }
}

/**
 * WooCommerce connector for Tally UI. Build one per store session, anew on each sign-in or store change:
 * it owns the reconcile feed, whose queued work must never reach another store's database (#307).
 *
 * Requires the WCPOS Free plugin 1.10.0 or later. SyncContext.baseUrl must
 * be the store's wcpos/v2 root: <site>/wp-json/wcpos/v2.
 * Products are stored in RxDB using a schema that mirrors the WC API shape.
 *
 * ```ts
 * import { createWooCommerceConnector } from '@tallyui/connector-woocommerce';
 * import { ConnectorProvider } from '@tallyui/core';
 *
 * const connector = useMemo(() => createWooCommerceConnector(), [storeUrl]);
 * <ConnectorProvider connector={connector}>
 *   <App />
 * </ConnectorProvider>
 * ```
 */
export function createWooCommerceConnector(): TallyConnector {
  // The catalogue reconcile's corrections reach `products` only through this pull adapter (#248).
  const catalogueFeed = createWooReconcileFeed();
  const couponFeed = createWooCouponFeed();
  const customers = createWooCustomers();
  return {
    ...wooConnectorParts,
    // WCPOS wcpos/v2/customers, push/customers and orders/<id>/email.
    ...customers,
    customerSorts: WOO_CUSTOMER_SORTS,
    // WCPOS wcpos/v2/orders: order history (ADR-081).
    ...createWooOrders(),
    // WCPOS wcpos/v2/refunds: refunds dated by when they were made (ADR-081 decision 7).
    ...createWooRefunds(),
    orderFilters: WOO_ORDER_FILTERS,
    orderSorts: WOO_ORDER_SORTS,
    replication: {
      // One replication per collection; the reconcile feed is last, so its fetch wins duplicates;
      // duplicates are matched by uuid, the primary key, not the store id (#331). legacyKey
      // reads an existing install's plain pull checkpoint as the product feed's, so it does not resync.
      products: combinePullAdapters({ products: wooProductReplication, reconcile: catalogueFeed.adapter }, { legacyKey: 'products', key: (doc: any) => doc.uuid }),
      coupons: couponFeed.adapter,
    },
    reconcile: {
      // The feed's fetchByIds asks for at most this many ids per request; the runner budgets by requests.
      catalogue: { ...wooCatalogueReconcile(catalogueFeed), refetchBatchSize: MAX_IDS_PER_REQUEST },
      coupons: { ...wooCouponReconcile(couponFeed), refetchBatchSize: MAX_IDS_PER_REQUEST },
    },
  };
}

// Everything but the reconcile feed and what is wired to it: stateless, so every instance shares it.
const wooConnectorParts = {
  id: 'woocommerce',
  name: 'WooCommerce',
  description: 'Connect to WooCommerce stores via the REST API',
  icon: undefined, // TODO: WooCommerce logo
  storeSettings: wooStoreSettings,
  paymentMethods: wooPaymentMethods,
  shippingMethods: wooShippingMethods,
  capabilities: readWooCapabilities,
  listRegisters: wooListRegisters,
  registerTotals: wooRegisterTotals,
  storeClock: wooStoreClock,
  closures: wooClosures,
  receiptTemplates: wooReceiptTemplates,
  // WCPOS wcpos/v2/push/orders: cancels an order the store refused, only when its own record shows nothing paid.
  settleRefusedOrder: wooSettleRefusedOrder,
  // WCPOS wcpos/v2/orders/<id>/payments/<id>/correct, on a store whose /status lists `tender_correction`.
  tenderCorrection: wooTenderCorrection,
  // WCPOS 2.0.7+ order-pay page: GETs only; the link's order key never leaves the page object.
  orderPay: wooOrderPay,
  // WCPOS wcpos/v2/push/orders update, one field per call (ADR-100).
  orderEdit: wooOrderEdit,
  productEdit: wooProductEdit,

  auth: {
    type: 'WCPOS token',
    fields: [
      {
        key: 'url',
        label: 'Store URL',
        type: 'url',
        placeholder: 'https://mystore.com',
        required: true,
      },
      {
        key: 'token',
        label: 'Access token',
        type: 'password',
        required: true,
      },
    ],
    getHeaders: (credentials) => {
      if (typeof credentials.token !== 'string' || credentials.token.length === 0) {
        throw new WooMissingTokenError();
      }
      return {
        Authorization: `Bearer ${credentials.token}`,
        'X-WCPOS': '1',
        // WCPOS 2.0.4 refuses a POS request below protocol 3 with HTTP 426 (Services/Protocol_Gate.php:15-17).
        'X-WCPOS-Protocol': '3',
        // For WCPOS's consent-gated telemetry only.
        'X-WCPOS-Client': `tallyui/${wcposClientPart(version)}`,
      };
    },
  },

  schemas: {
    products: wooProductSchema,
    coupons: wooCouponSchema,
  },

  traits: {
    product: wooProductTraits,
  },

  sync: {
    products: wooProductSync,
  },
} satisfies Omit<TallyConnector, 'replication' | 'reconcile'>;

/**
 * @deprecated One instance for the whole app: a store switch can leak queued reconcile work across stores.
 * Use createWooCommerceConnector() per store session. Removed in 4.0.
 */
export const woocommerceConnector: TallyConnector = createWooCommerceConnector();

// Re-export pieces for advanced usage
export { wooStoreSettings, readWooCapabilities, WOO_ORDER_CREATE_VERSION, WOO_NOTE_ORDER_CREATE_VERSION } from './store-settings';
export { readWooSiteInfo, type WooSiteInfo } from './site-info';
export { createWooCustomers, toWooCustomer } from './customers';
export { createWooOrders, toWooStoreOrder } from './orders';
export { createWooRefunds, toWooStoreRefund } from './refunds';
export { wooRecordMethods } from './commands/money-body';
export { createWooCommandTransport, toWooOrderPayload, type WooCommandTransportOptions } from './commands/transport';
export { createWooRegisterTransport, wooApproveSession, type WooRegisterTransportOptions } from './commands/register-transport';
export { wooRefundQuote, wooRefundToStore, WooRefundBuildError, type WooRefundQuote } from './commands/refund-wire';
export { createWooRefundTransport, type WooRefundTransportOptions } from './commands/refund-transport';
export type { ApproverCredentials } from '@tallyui/core';
export { ConnectorUnauthorizedError } from '@tallyui/core';
export { wooProductSchema } from './schemas/products';
export { wooCouponSchema } from './schemas/coupons';
export { toCouponDocument } from './replication/coupons';
export { wooCouponReconcile, wooCouponFingerprint, createWooCouponFeed } from './reconcile/coupons';
export { wooProductTraits } from './traits/product';
export { wooProductSync } from './sync/products';
export { wooProductReplication, WooDateFilterError, WooTokenRefusedError, WooMissingUuidError, WooTillUpdateRequiredError } from './replication/products';
export { wooCatalogueReconcile, wooReconcileFingerprint } from './reconcile/catalogue';
export { wooPluginSupportsOrderPay } from './store-settings';
