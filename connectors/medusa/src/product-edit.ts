import { CustomerServiceError, decideProductEdit, ProductEditPricesChangedError, type ProductEdit, type ProductEditSnapshot, type ProductEditTarget, type SyncContext } from '@tallyui/core';
import { medusaMajor, medusaMinor } from './money';
import { json, readProduct, refusalOf, request, unexpected, updateProduct } from './product-edit-product';

type Price = { id: string; amount: number; currency_code: string; min_quantity: number | null; max_quantity: number | null; rules?: Record<string, unknown> };
type Variant = { id: string; prices: Price[]; barcode?: unknown; sku?: unknown };
type Preference = { attribute: string; value: unknown; is_tax_inclusive: boolean };

async function readVariant(response: Response, id: string): Promise<Variant | undefined> {
  const variants: Variant[] = (await json(response))?.product?.variants;
  if (!Array.isArray(variants)) throw unexpected(response);
  const variant = variants.find(entry => entry.id === id);
  if (variant && (!Array.isArray(variant.prices) || variant.prices.some(price => !price?.id))) throw unexpected(response);
  return variant;
}

async function priceListIds(context: SyncContext) {
  const ids = new Set<string>();
  let offset = 0;
  for (let page = 0; page < 50; page++) {
    const response = await request(context, `price-lists?fields=id,prices.id&limit=100&offset=${offset}`);
    const body = await json(response);
    if (!Array.isArray(body?.price_lists) || !Number.isSafeInteger(body.count)) throw unexpected(response);
    for (const list of body.price_lists) {
      if (!Array.isArray(list?.prices)) throw unexpected(response);
      for (const price of list.prices) {
        if (!price?.id) throw unexpected(response);
        ids.add(price.id);
      }
    }
    offset += body.price_lists.length;
    if (offset >= body.count) return ids;
  }
  throw new CustomerServiceError('server', 'too many price lists');
}

async function pricePreferences(context: SyncContext): Promise<Preference[]> {
  const response = await request(context, 'price-preferences?limit=1000');
  const body = await json(response);
  const preferences = body?.price_preferences;
  if (!Array.isArray(preferences)) throw unexpected(response);
  if (typeof body.count === 'number' && body.count > preferences.length) throw new CustomerServiceError('server', 'too many price preferences');
  return preferences;
}

function bind(variant: Variant, context: SyncContext, listIds: Set<string>, preferences: Preference[]) {
  const currency = context.pricingContext?.currency_code;
  if (!currency) return null;
  const defaults = variant.prices.filter(price => !listIds.has(price.id));
  const keys = new Set<string>();
  for (const { currency_code, min_quantity, max_quantity } of defaults) {
    if (typeof currency_code !== 'string' || (min_quantity !== null && !Number.isFinite(min_quantity)) ||
        (max_quantity !== null && !Number.isFinite(max_quantity))) return null;
    const key = `${currency_code.toLowerCase()}|${min_quantity || ''}|${max_quantity || ''}`;
    if (keys.has(key)) return null;
    keys.add(key);
  }
  const unruled = defaults.filter(price => price.currency_code.toLowerCase() === currency.toLowerCase() &&
    price.min_quantity === null && price.max_quantity === null &&
    typeof price.rules === 'object' && price.rules !== null && !Array.isArray(price.rules) && !Object.keys(price.rules).length);
  const candidate = unruled[0];
  if (unruled.length !== 1) return null;
  const amount = medusaMinor(candidate.amount, currency);
  if (!Number.isSafeInteger(amount) || medusaMajor(amount, currency) !== candidate.amount) return null;
  const taxInclusive = preferences.find(pref => pref.attribute === 'currency_code' && typeof pref.value === 'string' && pref.value.toLowerCase() === currency.toLowerCase())?.is_tax_inclusive ?? false;
  const region = preferences.find(pref => pref.attribute === 'region_id' && typeof pref.value === 'string' && pref.value.toLowerCase() === context.pricingContext?.region_id?.toLowerCase());
  if (region && region.is_tax_inclusive !== taxInclusive) return null;
  return { prices: variant.prices, defaults, candidate, snapshot: { basePrice: { amount, currency: currency.toUpperCase(), taxInclusive } } };
}

function changedPriceIds(before: Price[], after: Price[], editedId: string, sentAmount: number) {
  const remaining = new Map<string, Price | null>();
  for (const price of after) remaining.set(price.id, remaining.has(price.id) ? null : price);
  const reportedDuplicates = new Set<string>();
  const rulesKey = (rules: Price['rules']) => JSON.stringify(rules, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const changed: string[] = [];
  for (const price of before) {
    const next = remaining.get(price.id);
    if (reportedDuplicates.has(price.id)) continue;
    if (next === null) reportedDuplicates.add(price.id);
    if (!next || next.amount !== (price.id === editedId ? sentAmount : price.amount) ||
        (next.currency_code !== price.currency_code && (typeof next.currency_code !== 'string' || typeof price.currency_code !== 'string' ||
          next.currency_code.toLowerCase() !== price.currency_code.toLowerCase())) ||
        next.min_quantity !== price.min_quantity || next.max_quantity !== price.max_quantity || rulesKey(next.rules) !== rulesKey(price.rules)) changed.push(price.id);
    remaining.delete(price.id);
  }
  return [...changed, ...remaining.keys()];
}

function codeOf(variant: Variant, field: 'barcode' | 'sku') {
  const value = variant[field];
  return typeof value === 'string' || value === null ? { [field]: { value } } : {};
}

function snapshotOf(variant: Variant, context: SyncContext, listIds: Set<string>, preferences: Preference[]) {
  const price = bind(variant, context, listIds, preferences);
  const snapshot: ProductEditSnapshot = { ...price?.snapshot, ...codeOf(variant, 'barcode'), ...codeOf(variant, 'sku') };
  if (!price && !Object.keys(snapshot).length) return { price, snapshot: null };
  return { price, snapshot };
}

async function readBound(context: SyncContext, target: ProductEditTarget) {
  if (!target.variantId) return null;
  const path = `products/${encodeURIComponent(target.productId)}`;
  const response = await request(context, path);
  if (response.status === 404) return null;
  const variant = await readVariant(response, target.variantId);
  if (!variant) return null;
  const [listIds, preferences] = await Promise.all([priceListIds(context), pricePreferences(context)]);
  const bound = snapshotOf(variant, context, listIds, preferences);
  return { ...bound, listIds, preferences, path: `${path}/variants/${encodeURIComponent(variant.id)}`, variantId: variant.id };
}

export const medusaProductEdit: ProductEdit = {
  // The host picks the target: a product without a variant id edits the product's own fields.
  async read(context, target) {
    const bound = target.variantId === undefined ? await readProduct(context, target.productId) : await readBound(context, target);
    return bound?.snapshot ?? null;
  },
  async update(context, target, change) {
    if (target.variantId === undefined) return updateProduct(context, target.productId, change);
    const bound = await readBound(context, target);
    const decision = decideProductEdit(change, bound?.snapshot ?? null);
    if ('status' in decision) return decision;
    if (bound && (change.field === 'barcode' || change.field === 'sku')) {
      const response = await request(context, bound.path, { [change.field]: change.to });
      const refused = await refusalOf(response);
      if (refused) return refused;
      const variant = await readVariant(response, bound.variantId);
      const saved = variant && snapshotOf(variant, context, bound.listIds, bound.preferences).snapshot;
      if (saved?.[change.field]?.value !== change.to) throw unexpected(response);
      return { status: 'saved', snapshot: saved };
    }
    if (!bound?.price || change.field !== 'basePrice') throw new CustomerServiceError('server', 'unexpected write decision');
    const { price } = bound;
    const currency = price.snapshot.basePrice.currency;
    const major = medusaMajor(change.to, currency);
    if (medusaMinor(JSON.parse(JSON.stringify(major)), currency) !== change.to) return { status: 'refused', code: 'invalid' };
    // Proven from 2.11.2 to 2.23.1, and the 2.23.2 snapshot of 27 Nov 2026, by running each release's own updatePriceSets_ on the bodies this connector sends.
    // 2.10.0 to 2.11.1 hash a 0 bound like none; the || key in bind covers them.
    // 2.0 to 2.9 use another write path that replaces the set and are unproven. Only the read-back compare protects them.
    // The server reports no version, so every release is written to. Rerun the proof on every Medusa release the connector adopts.
    const prices = price.defaults.map(({ id, currency_code, min_quantity, max_quantity }) =>
      ({ id, currency_code, min_quantity, max_quantity, ...(id === price.candidate.id ? { amount: major } : {}) }));
    const response = await request(context, bound.path, { prices });
    if (response.status === 400) {
      // The 400 text comes from the framework's validator and is not written for the cashier.
      return { status: 'refused', code: 'invalid' };
    }
    if (response.status === 403) return { status: 'refused', code: 'forbidden' };
    if (response.status === 404) return { status: 'refused', code: 'not_found' };
    const variant = await readVariant(response, bound.variantId);
    const changed = changedPriceIds(price.prices, variant?.prices ?? [], price.candidate.id, major);
    if (changed.length) throw new ProductEditPricesChangedError(changed, { status: response.status });
    const saved = variant && snapshotOf(variant, context, bound.listIds, bound.preferences);
    if (!saved?.price) throw unexpected(response);
    return { status: 'saved', snapshot: saved.snapshot };
  },
};
