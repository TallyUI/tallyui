import { combinePullAdapters, createReconcileFeed, SignInError, type ConnectorAuth, type CustomerInput, type CustomerPatch, type ServerCapabilities, type SyncContext, type TallyConnector } from '@tallyui/core';

import { readCapabilities } from './capabilities';
import { medusaStoreClock } from './store-clock';
import { searchMedusaCustomers, searchMedusaCustomersPage, createMedusaCustomer, getMedusaCustomer, updateMedusaCustomer } from './customers';
import { medusaProductSchema } from './schemas/products';
import { createMedusaProductTraits } from './traits/product';
import { medusaProductSync } from './sync/products';
import { MEDUSA_PULL_BATCH_SIZE, medusaProductReplication } from './replication/products';
import { createMedusaVariantFeedReplication } from './replication/variant-feed';
import { medusaStockReconcile } from './reconcile/stock';
import { fetchByIds, fetchPages, MAX_IDS_PER_REQUEST, variantIds } from './reconcile/ids';
import { fetchPages as fetchPricePages, fingerprint as priceFingerprint } from './reconcile/prices';
import { fetchPages as fetchCalculatedPricePages, fingerprint as calculatedPriceFingerprint } from './reconcile/calculated-prices';
import { medusaStoreSettings } from './store-settings';
import { createTaxOverrideIndex, registerTaxOverrideIndex } from './tax-overrides';
import { medusaProductEdit } from './product-edit';
import { medusaOrderEdit } from './order-edit';
import { medusaPaymentOutcomes } from './payment-outcomes';
import { createMedusaOrders, MEDUSA_ORDER_FILTERS } from './orders';
import { medusaDisplaySignalling } from './display-signalling';

export const medusaSecretKeyAuth: ConnectorAuth = {
  type: 'Medusa Admin API',
  fields: [
    { key: 'url', label: 'Backend URL', type: 'url', placeholder: 'https://my-medusa-backend.com', required: true },
    { key: 'api_token', label: 'Secret API Key', type: 'password', placeholder: 'sk_...', required: true },
  ],
  // Medusa v2 only accepts secret API keys over HTTP Basic auth, with the
  // key as the username and an empty password. Bearer is for user JWTs.
  getHeaders: (credentials) => ({ Authorization: `Basic ${btoa(`${credentials.api_token}:`)}` }),
};

// Reads exp from a JWT payload without verifying it: for display and refresh timing only.
const jwtExpiresAt = (token: string): string | undefined => {
  try {
    const part = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof exp === 'number' ? new Date(exp * 1000).toISOString() : undefined;
  } catch { return undefined; }
};

export const medusaSignIn: NonNullable<ConnectorAuth['signIn']> = async (baseUrl, { email, password }, init = {}) => {
  const doFetch = init.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch(`${baseUrl}/auth/user/emailpass`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: init.signal,
      body: JSON.stringify({ email, password }),
    });
  } catch (error) {
    if ((error as { name?: unknown })?.name === 'AbortError' || init.signal?.aborted) throw error;
    throw new SignInError('failed', `Could not reach Medusa at ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let body: { token?: unknown; location?: string; message?: string; mfa_required?: unknown; verification_required?: unknown } = {};
  let bodyUnparseable = false;
  try {
    const parsed: unknown = await res.json();
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed;
    else bodyUnparseable = true;
  } catch {
    bodyUnparseable = true;
  }
  if (res.status === 401) throw new SignInError('invalid_credentials', body.message ?? 'Invalid email or password');
  if (bodyUnparseable) throw new SignInError('server_error', `Medusa sent an unreadable response (HTTP ${res.status})`, res.status);
  // A location, MFA or verification requirement is a sign-in flow this connector can't do.
  // Never return a token from a body like this, even if one is present.
  if (body.location) throw new SignInError('unsupported', `Medusa wants to continue sign-in at ${body.location}; only email and password are supported`);
  if (body.mfa_required === true) throw new SignInError('unsupported', 'Medusa requires multi-factor authentication, which this connector does not support');
  if (body.verification_required === true) throw new SignInError('unsupported', 'Medusa requires email verification, which this connector does not support');
  if (!res.ok) throw new SignInError('server_error', body.message ?? `Medusa sign-in failed (HTTP ${res.status})`, res.status);
  if (typeof body.token !== 'string') throw new SignInError('server_error', `Medusa sign-in response had no token (HTTP ${res.status})`, res.status);
  const capabilities = await readCapabilities(baseUrl, { Authorization: `Bearer ${body.token}` }, { fetch: doFetch, signal: init.signal });
  return { token: body.token, expiresAt: jwtExpiresAt(body.token), capabilities };
};

/** Re-reads the store's `order.create` capability (ADR-062) for a restored session, with the connector's own headers. */
export const medusaCapabilities = (context: SyncContext): Promise<ServerCapabilities | undefined> =>
  readCapabilities(context.baseUrl, context.headers, { fetch: context.fetch, signal: context.signal });
export const medusaSearchCustomers = (context: SyncContext, query: string, options?: { limit?: number }) =>
  searchMedusaCustomers(context.baseUrl, context.headers, query, { ...options, fetch: context.fetch, signal: context.signal });
export const medusaSearchCustomersPage = (context: SyncContext, query: string, options?: { limit?: number; page?: number }) =>
  searchMedusaCustomersPage(context.baseUrl, context.headers, query, { ...options, fetch: context.fetch, signal: context.signal });
export const medusaCreateCustomer = (context: SyncContext, input: CustomerInput) =>
  createMedusaCustomer(context.baseUrl, context.headers, input, { fetch: context.fetch, signal: context.signal });
export const medusaGetCustomer = (context: SyncContext, id: string) =>
  getMedusaCustomer(context.baseUrl, context.headers, id, { fetch: context.fetch, signal: context.signal });
export const medusaUpdateCustomer = (context: SyncContext, id: string, patch: CustomerPatch) =>
  updateMedusaCustomer(context.baseUrl, context.headers, id, patch, { fetch: context.fetch, signal: context.signal });

// The JWT from Medusa's emailpass sign-in (POST /auth/user/emailpass) is stored as token.
// email and password are only sign-in form fields and are never sent as headers.
export const medusaAdminUserAuth: ConnectorAuth = {
  type: 'Medusa admin user (Bearer JWT)',
  fields: [
    { key: 'url', label: 'Backend URL', type: 'url', placeholder: 'https://my-medusa-backend.com', required: true },
    { key: 'email', label: 'Email', type: 'text', required: true },
    { key: 'password', label: 'Password', type: 'password', required: true },
  ],
  getHeaders: (credentials): Record<string, string> => typeof credentials.token === 'string' && credentials.token.length > 0
    ? { Authorization: `Bearer ${credentials.token}` } : {},
  signIn: medusaSignIn,
};

/**
 * MedusaJS v2 connector for Tally UI, with a secret API key. Build one per store session, anew on each
 * sign-in or store change: it owns the reconcile feed, whose queued work must never reach another store's database (#307).
 *
 * Connects to Medusa backends via the Admin API.
 * `stockLocationId` is the till's Medusa stock location (`sloc_…`); stock then counts only that location's levels, and without it stock sums every location.
 * It also sets the tax province: Medusa taxes a till order on the stock location's address.
 * Products are stored in RxDB using a schema that mirrors the Medusa API shape.
 *
 * ```ts
 * import { createMedusaConnector } from '@tallyui/connector-medusa';
 * import { ConnectorProvider } from '@tallyui/core';
 *
 * const connector = useMemo(() => createMedusaConnector(), [backendUrl]);
 * <ConnectorProvider connector={connector}>
 *   <App />
 * </ConnectorProvider>
 * ```
 */
export function createMedusaConnector(options: { stockLocationId?: string } = {}): TallyConnector {
  // The id reconcile's corrections reach `products` only through this pull adapter (ADR-060).
  const idFeed = createReconcileFeed({ fetchByIds });
  // fetchByIds asks for at most this many ids per request; the runner budgets a page's refetch by requests.
  const refetchBatchSize = MAX_IDS_PER_REQUEST;
  const taxIndex = createTaxOverrideIndex();
  const product = { ...createMedusaProductTraits(options.stockLocationId), getTaxClass: taxIndex.getTaxClass };
  registerTaxOverrideIndex(product, taxIndex);
  return {
    ...medusaConnectorParts,
    traits: { product },
    storeSettings: async (context, choice) => {
      const settings = await medusaStoreSettings(context, choice, { stockLocationId: options.stockLocationId });
      // Until a host adopts settings or hydrates cached ones, its latest read builds the index (6.29.0); after that only those calls do (#2380).
      taxIndex.read(settings);
      return settings;
    },
    adoptStoreSettings: (settings) => taxIndex.adopt(settings),
    replication: {
      // One replication per collection: the product, variant and id-reconcile
      // feeds share it (ADR-060). The variant feed catches price-only edits,
      // which bump only the variant. reconcile is last so its fetch wins duplicates.
      products: combinePullAdapters({
        products: medusaProductReplication,
        variants: createMedusaVariantFeedReplication(),
        reconcile: idFeed.adapter,
      }, { legacyKey: 'products', batchSize: MEDUSA_PULL_BATCH_SIZE }),
    },
    reconcile: {
      stock: medusaStockReconcile,
      ids: { fetchPages, variantIds, enqueue: idFeed.enqueue, refetchBatchSize },
      prices: { fetchPages: fetchPricePages, fingerprint: priceFingerprint, enqueue: idFeed.enqueue, refetchBatchSize },
      // Re-fetched through the enriched fetchByIds, so the corrected document carries the new calculated prices (D2b).
      calculatedPrices: { fetchPages: fetchCalculatedPricePages, fingerprint: calculatedPriceFingerprint, enqueue: idFeed.enqueue, refetchBatchSize },
    },
  };
}

// Shared stateless parts; each instance wires its own reconcile feed, product traits and storeSettings.
const medusaConnectorParts = {
  // Medusa's live item totals shrink once a return is received; refunds price from the plugin's sold figures (contract 7).
  lineTotalsShrinkOnReturn: true,
  id: 'medusa',
  name: 'MedusaJS',
  description: 'Connect to MedusaJS v2 backends via the Admin API',
  icon: undefined, // TODO: Medusa logo

  auth: medusaSecretKeyAuth,

  schemas: {
    products: medusaProductSchema,
  },

  sync: {
    products: medusaProductSync,
  },

  // No capabilities read here: the plugin's routes authenticate users only, so this connector can't send orders through the plugin either.
} satisfies Omit<TallyConnector, 'replication' | 'reconcile' | 'traits' | 'storeSettings'>;

/** Medusa connector using an admin user's Bearer JWT; like createMedusaConnector(), one per store session with its own feed. */
export const createMedusaAdminUserConnector = (options: { stockLocationId?: string } = {}): TallyConnector => ({
  ...createMedusaConnector(options), auth: medusaAdminUserAuth, capabilities: medusaCapabilities, storeClock: medusaStoreClock,
  productEdit: medusaProductEdit,
  orderEdit: medusaOrderEdit,
  paymentOutcomes: medusaPaymentOutcomes,
  searchCustomers: medusaSearchCustomers, searchCustomersPage: medusaSearchCustomersPage, createCustomer: medusaCreateCustomer, getCustomer: medusaGetCustomer, updateCustomer: medusaUpdateCustomer,
  ...createMedusaOrders(), orderFilters: MEDUSA_ORDER_FILTERS, displaySignalling: medusaDisplaySignalling,
});

/**
 * @deprecated One instance for the whole app: a store switch can leak queued reconcile work across stores.
 * Use createMedusaConnector() per store session. Removed in 4.0.
 */
export const medusaConnector: TallyConnector = createMedusaConnector();

/**
 * @deprecated One instance for the whole app: a store switch can leak queued reconcile work across stores.
 * Use createMedusaAdminUserConnector() per store session. Removed in 4.0.
 */
export const medusaAdminUserConnector: TallyConnector = createMedusaAdminUserConnector();

// Re-export pieces for advanced usage
export { medusaProductSchema } from './schemas/products';
export { medusaProductTraits } from './traits/product';
export { medusaProductSync } from './sync/products';
export { medusaProductReplication } from './replication/products';
export { createMedusaVariantFeedReplication } from './replication/variant-feed';
export { medusaStockReconcile } from './reconcile/stock';
export { medusaStoreSettings } from './store-settings';
export { hydrateMedusaTaxOverrides, medusaTaxClassLabels } from './tax-overrides';
export { medusaOrderEdit } from './order-edit';
export { searchMedusaCustomers, searchMedusaCustomersPage, createMedusaCustomer, getMedusaCustomer, updateMedusaCustomer, toCustomer } from './customers';
export {
  createMedusaOrders, toMedusaStoreOrder, MEDUSA_ORDER_FILTERS, medusaOrderFilters, MEDUSA_DISPLAY_NUMBER_MAX_DIGITS, MEDUSA_ORDERS_PLUGIN_CONTRACT,
  MEDUSA_ALL_CHANNELS_PLUGIN_CONTRACT, MEDUSA_GUEST_CUSTOMER_ID, MEDUSA_GUEST_FILTER_PLUGIN_CONTRACT,
} from './orders';
export { withCalculatedPrices } from './pricing/calculated';
export { medusaDisplaySignalling } from './display-signalling';
export { MEDUSA_CALCULATED_PRICE_RECONCILE_INTERVAL_MS } from './reconcile/calculated-prices';
export type { MedusaCalculatedPrice, MedusaProductDocument, MedusaVariantDocument } from './schemas/products';

export { ConnectorUnauthorizedError } from '@tallyui/core';
