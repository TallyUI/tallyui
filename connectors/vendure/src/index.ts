import { combinePullAdapters, createReconcileFeed, type TallyConnector } from '@tallyui/core';

import { vendureAuth } from './auth';
import { readVendureCapabilities } from './capabilities';
import { vendureStoreClock } from './store-clock';
import { vendureProductSchema } from './schemas/products';
import { createVendureProductTraits } from './traits/product';
import { createVendureProductSync } from './sync/products';
import { createVendureProductReplication, type VendureCustomFieldNames } from './replication/products';
import { createVendureVariantFeedReplication } from './replication/variant-feed';
import { vendureStockReconcile } from './reconcile/stock';
import { createFetchByIds, fetchPages, variantIds } from './reconcile/ids';
import { fetchPages as fetchPricePages, fingerprint as priceFingerprint } from './reconcile/prices';
import { vendureStoreSettings } from './store-settings';
import { vendureGlobalStockSettings } from './global-settings';
import { searchVendureCustomers, createVendureCustomer, getVendureCustomer, updateVendureCustomer } from './customers';
import { createVendureOrders, vendureOrderFilters } from './store-orders';
import { vendureOrderEdit } from './order-edit';
import { createVendureProductEdit } from './product-edit';
import { vendurePaymentOutcomes } from './payment-outcomes';

/** Ids per fetchByIds request: it sends the reconcile feed's whole chunk (at most 1,000 ids, ADR-060) in one query. */
const VENDURE_IDS_PER_REQUEST = 1000;

/**
 * Vendure connector for Tally UI. Build one per store session, anew on each sign-in or store change:
 * each instance owns its reconcile feed, whose queued work must never reach another store's database (#307).
 *
 * Connects to Vendure backends via the Admin GraphQL API.
 * Products are stored in RxDB using a schema that mirrors the Vendure API shape.
 *
 * ```ts
 * import { createVendureConnector } from '@tallyui/connector-vendure';
 * import { ConnectorProvider } from '@tallyui/core';
 *
 * const connector = useMemo(() => createVendureConnector({ pricesIncludeTax }), [backendUrl, pricesIncludeTax]);
 * <ConnectorProvider connector={connector}>
 *   <App />
 * </ConnectorProvider>
 * ```
 *
 * `pricesIncludeTax` must equal the POS tax setting (`TaxContext.pricesIncludeTax`);
 * pass `settings.pricesIncludeTax` from `storeSettings`. `globalTrackInventory`
 * and `globalOutOfStockThreshold` are the channel's stock defaults; read them
 * with `vendureGlobalStockSettings` after sign-in, like `pricesIncludeTax`
 * from `storeSettings`.
 * `tallyFields: false` is for a server without the vendurepos plugin: order history then reads no till ids.
 */
export const createVendureConnector = (options: {
  barcodeField?: string; stockLocationId?: string; pricesIncludeTax?: boolean; updatedAtSkewMs?: number;
  globalTrackInventory?: boolean; globalOutOfStockThreshold?: number;
  tallyFields?: boolean;
  /** Store's `moneyStrategyPrecision` (default 2): read once with `vendureMoneyPrecision` at setup and store in the app; on connect, re-read and call `checkVendureMoneyPrecision`.
   * On both sign-in and restored or API-key paths, read `vendureChannelCurrency` at setup, call `checkVendureCurrencyPrecision` and store the currency; on connect call `checkVendureChannelCurrency` and pass precision and currency to `createVendureRegisterTransport`.
   * With store units, convert register reads and writes with the functions named in register-reads.ts, including vendureCapabilitiesToIso on both paths. */
  moneyPrecision?: number;
  /** Admin API product and variant custom field names, checked as scalar by the caller, selected as is, and stored on `customFields`. */
  customFields?: VendureCustomFieldNames;
} = {}): TallyConnector => {
  const { moneyPrecision } = options;
  if (moneyPrecision !== undefined && (!Number.isInteger(moneyPrecision) || moneyPrecision < 0 || moneyPrecision > 8)) throw new RangeError('Money precision must be an integer from 0 to 8');
  // The id reconcile's corrections reach `products` only through this pull adapter (ADR-060).
  const idFeed = createReconcileFeed({ fetchByIds: createFetchByIds(options.barcodeField, options.customFields) });
  return {
    id: 'vendure',
    name: 'Vendure',
    description: 'Connect to Vendure backends via the Admin GraphQL API',
    icon: undefined,
    // ADR-048: Vendure taxes each discounted line as its own TALLY-DISCOUNT row and rounds each row once.
    discountsAreTaxedRows: true,

    auth: vendureAuth,

    schemas: {
      products: vendureProductSchema,
    },

    traits: {
      product: createVendureProductTraits(
        options.barcodeField, options.stockLocationId, options.pricesIncludeTax,
        options.globalTrackInventory, options.globalOutOfStockThreshold,
        moneyPrecision,
      ),
    },

    sync: {
      products: createVendureProductSync(options.barcodeField, options.customFields),
    },

    replication: {
      // One replication per collection: the product, variant and id-reconcile feeds
      // share it (ADR-060). reconcile is last so its fetch wins duplicates.
      products: combinePullAdapters({
        products: createVendureProductReplication(options.barcodeField, options.updatedAtSkewMs, options.customFields),
        variants: createVendureVariantFeedReplication(options.barcodeField, options.updatedAtSkewMs, undefined, options.customFields),
        reconcile: idFeed.adapter,
      }, { legacyKey: 'products' }),
    },

    reconcile: {
      stock: vendureStockReconcile,
      ids: { fetchPages, variantIds, enqueue: idFeed.enqueue, refetchBatchSize: VENDURE_IDS_PER_REQUEST },
      prices: { fetchPages: fetchPricePages, fingerprint: priceFingerprint, enqueue: idFeed.enqueue, refetchBatchSize: VENDURE_IDS_PER_REQUEST },
    },

    storeSettings: vendureStoreSettings,

    // Needs the administrator's ReadCustomer permission (CreateCustomer to create, UpdateCustomer to edit).
    searchCustomers: searchVendureCustomers,
    createCustomer: createVendureCustomer,
    getCustomer: getVendureCustomer,
    updateCustomer: updateVendureCustomer,
    // Needs ReadOrder and UpdateOrder.
    orderEdit: vendureOrderEdit,
    // Through the Vendure POS plugin's /tally/v1/products/:id/edit; a till role without UpdateCatalog or UpdateProduct reads null and is refused forbidden.
    productEdit: createVendureProductEdit(moneyPrecision),
    // Needs the Vendure POS plugin's /tally/v1/payment-outcomes; expected to take TallyPosSell or CreateOrder.
    paymentOutcomes: vendurePaymentOutcomes,

    // Order history (ADR-081): needs the administrator's ReadOrder permission.
    orderFilters: vendureOrderFilters(options.tallyFields),
    ...createVendureOrders({ pricesIncludeTax: options.pricesIncludeTax, tallyFields: options.tallyFields, moneyPrecision }),

    // Re-reads a restored session's capabilities; with an API key and no sign-in, the only reader.
    capabilities: (context) => readVendureCapabilities(context.baseUrl, context.headers, { fetch: context.fetch, signal: context.signal }),
    storeClock: vendureStoreClock,
  };
};

/**
 * @deprecated One instance for the whole app: a store switch can leak queued reconcile work across stores.
 * Use createVendureConnector() per store session. Removed in 4.0.
 */
export const vendureConnector = createVendureConnector();

// Re-export pieces for advanced usage
export { vendureAuth, vendureAuthFieldSets, vendureSignIn, type VendureCredentialKind, type VendureCredentials } from './auth';
export { vendureProductSchema } from './schemas/products';
export { vendureProductTraits } from './traits/product';
export { vendureProductSync } from './sync/products';
export { createVendureProductReplication, vendureProductReplication, type VendureCustomFieldNames } from './replication/products';
export { createVendureVariantFeedReplication } from './replication/variant-feed';
export { vendureStockReconcile } from './reconcile/stock';
export { vendureStoreSettings } from './store-settings';
export { vendureGlobalStockSettings } from './global-settings';
export { toIsoMinor, vendureMoneyPrecision, checkVendureMoneyPrecision, VendureMoneyPrecisionError, DEFAULT_VENDURE_MONEY_PRECISION } from './money-precision';
export { vendureChannelCurrency, checkVendureCurrencyPrecision, VendureCurrencyPrecisionError, checkVendureChannelCurrency, VendureChannelCurrencyError } from './money-precision';
export { createVendureRegisterTransport, VendureRegisterPrecisionError, vendureStoreMinor, vendureThresholdBound } from './register-wire';
export { vendureRegisterInfoToIso, vendureStoreClosureToIso, vendureStoreRefundToIso, vendureSettleOutcomeToIso, vendureCapabilitiesToIso,
  vendureRegisterApprovalToStore, vendureRegisterReadToIso, vendureClosureReadToIso, vendureSalesReportToIso, vendurePaymentMethodToIso,
  vendureRecountCountedToStore, vendureSettlePayToStore, vendureSettleReverseToStore, type VendureMoneyUnits } from './register-reads';
export { searchVendureCustomers, createVendureCustomer, getVendureCustomer, updateVendureCustomer, toVendureCustomer, listVendureCustomers, type VendureCustomerListOptions } from './customers';
export { listVendureOrders, getVendureOrder, listVendureOrderDetails, type VendureOrderListOptions, type VendureOrderList, type VendureOrderSummary, type VendureOrder, type VendureRefundItemsLeft } from './orders';
export { createVendureOrders, toVendureStoreOrder, vendureOrderToIso, VENDURE_ORDER_FILTERS, vendureOrderFilters } from './store-orders';
export { vendureOrderEdit } from './order-edit';
export { vendureRefundable, vendureDiscountedLineTotal, vendureLineRefundWithTax, type VendureRefundableLine, type VendureRefundable } from './refunds';
export { VendureRefundPrecisionError, vendureRefundToStore, vendureRefundResultToIso } from './refund-wire';
export { VendureOrderPrecisionError, vendureOrderCreateToStore, vendureOrderCreateResultToIso, createVendureOrderTransport } from './order-wire';

export { ConnectorUnauthorizedError } from '@tallyui/core';
export { VendureTimezoneConfigError } from './replication/products';
