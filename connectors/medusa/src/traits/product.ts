import { minorUnitDigits, moneyToMajor, resolvePrice } from '@tallyui/core';
import type { ProductPrice, ProductTraits, StockLevel } from '@tallyui/core';
import type { MedusaCalculatedPrice, MedusaProductDocument, MedusaVariantDocument } from '../schemas/products';

function productStock(variants: StockLevel[]): StockLevel {
  if (!variants.length) return { status: 'unknown' };
  const status = variants.some((stock) => stock.status === 'in_stock') ? 'in_stock'
    : variants.some((stock) => stock.status === 'backorder') ? 'backorder'
    : variants.every((stock) => stock.status === 'out_of_stock') ? 'out_of_stock' : 'unknown';
  const quantity = variants.every((stock) => stock.quantity != null)
    ? variants.reduce((sum, stock) => sum + stock.quantity!, 0) : undefined;
  return quantity === undefined ? { status } : { status, quantity };
}

/**
 * Units a Medusa variant can sell now.
 *
 * The Store API computes `inventory_quantity`; the Admin API does not, so
 * otherwise sum available stock (stocked minus reserved) across locations
 * for each inventory item, divided by the units the variant needs of it,
 * and take the scarcest item. Null when neither is present.
 * With a till location, only matching levels count for items with location IDs;
 * items without location IDs still sum every level.
 * An empty till location counts as unset.
 */
function variantQuantity(variant: any, stockLocationId?: string): number | null {
  if (variant?.inventory_quantity != null) return variant.inventory_quantity;
  const items: any[] = variant?.inventory_items ?? [];
  const known = items.filter((item) => item?.inventory?.location_levels);
  if (!known.length) return null;
  return Math.min(
    ...known.map((item) => {
      const levels: any[] = item.inventory.location_levels;
      const counted = stockLocationId && levels.some((level) => level?.location_id != null)
        ? levels.filter((level) => String(level?.location_id) === stockLocationId) : levels;
      const available = counted.reduce(
        (sum: number, level) =>
          sum + Number(level?.stocked_quantity ?? 0) - Number(level?.reserved_quantity ?? 0),
        0,
      );
      return Math.floor(available / Number(item.required_quantity || 1));
    }),
  );
}

// Medusa v2 amounts are major units (12 = €12.00), not cents.
const toMinor = (amount: unknown, currency: string) =>
  Math.round(Number(amount) * 10 ** minorUnitDigits(currency));

const taxFlag = (flag: unknown) => (typeof flag === 'boolean' ? { taxInclusive: flag } : {});

/**
 * Priced mode (D2b): the store API's calculated price, in the pricing
 * context's currency, is what Medusa charges. `null` (not sold in this
 * channel or region) gives no price. A sale list adds a sale entry below the
 * original price; an override list replaces the base price.
 */
function calculatedPrices(calc: MedusaCalculatedPrice | null): ProductPrice[] {
  if (!calc?.currency_code || calc.original_amount == null || calc.calculated_amount == null) return [];
  const currency = calc.currency_code.toUpperCase();
  const type = calc.calculated_price?.price_list_type;
  if (type === 'override') {
    return [{ amount: toMinor(calc.calculated_amount, currency), currency, kind: 'base', ...taxFlag(calc.is_calculated_price_tax_inclusive) }];
  }
  const prices: ProductPrice[] = [{ amount: toMinor(calc.original_amount, currency), currency, kind: 'base', ...taxFlag(calc.is_original_price_tax_inclusive) }];
  if (type === 'sale' && calc.calculated_amount < calc.original_amount) {
    prices.push({ amount: toMinor(calc.calculated_amount, currency), currency, kind: 'sale', ...taxFlag(calc.is_calculated_price_tax_inclusive) });
  }
  return prices;
}

function variantPrices(variant: MedusaVariantDocument | undefined): ProductPrice[] {
  if (!variant) return [];
  // Priced mode never falls back to the admin prices.
  if (variant.calculated_price !== undefined) return calculatedPrices(variant.calculated_price);
  const prices: ProductPrice[] = [];
  const seen = new Set<string>();

  // Base-only mode. Base prices: the variant's own prices, first per currency, skipping
  // price-list overrides.
  for (const price of variant.prices ?? []) {
    if (price?.price_list_id || price?.amount == null || !price.currency_code) continue;
    const currency = String(price.currency_code).toUpperCase();
    if (seen.has(currency)) continue;
    seen.add(currency);
    prices.push({ amount: toMinor(price.amount, currency), currency, kind: 'base' });
  }
  return prices;
}

/** Priced mode: the store API has priced this document (any variant carries `calculated_price`, even `null`). */
const isPriced = (doc: MedusaProductDocument) => (doc.variants ?? []).some((v) => v.calculated_price !== undefined);

/** Priced mode: what `getPrices` plus `resolvePrice` give, the current or the base ('was' when a sale applies), as a major-unit string. */
function pricedMajor(doc: MedusaProductDocument, which: 'current' | 'base'): string | undefined {
  const resolved = resolvePrice(variantPrices(doc.variants?.[0]));
  const money = which === 'base' ? resolved?.was ?? resolved?.current : resolved?.current;
  return money ? moneyToMajor(money).toFixed(2) : undefined;
}

function variantStock(variant: any, stockLocationId?: string): StockLevel {
  if (!variant) return { status: 'unknown' };
  if (variant.manage_inventory === false) return { status: 'in_stock' };
  const quantity = variantQuantity(variant, stockLocationId);
  if (quantity == null) return { status: 'unknown' };
  if (quantity > 0) return { status: 'in_stock', quantity };
  return { status: variant.allow_backorder ? 'backorder' : 'out_of_stock', quantity };
}

/**
 * Medusa v2 product trait implementations.
 *
 * Key mapping differences from WooCommerce:
 * - Product name is `title` (not `name`)
 * - Price lives on `variants[0].prices[0].amount` (major units: 12 = 12.00)
 * - Images use `url` (not `src`)
 * - SKU/barcode live on variants, not the product
 * - Categories use `name`, tags use `value`
 * - Stock is per-variant: `inventory_quantity` (Store API) or inventory levels (Admin API)
 */
export function createMedusaProductTraits(stockLocationId?: string): ProductTraits {
return {
  getId: (doc) => doc.id,

  getName: (doc) => doc.title ?? '',

  getSku: (doc) => {
    // SKU lives on variants in Medusa
    return doc.variants?.[0]?.sku || undefined;
  },

  getPrices: (doc) => variantPrices(doc.variants?.[0]),

  getStock: (doc) => productStock((doc.variants ?? []).map((variant: MedusaVariantDocument) => variantStock(variant, stockLocationId))),

  getVariants: (doc) => (doc.variants ?? []).map((v: any) => ({
    id: v.id,
    title: v.title ?? undefined,
    sku: v.sku || undefined,
    barcode: v.barcode || v.ean || v.upc || undefined,
    prices: variantPrices(v),
    stock: variantStock(v, stockLocationId),
  })),

  // getPrice, getRegularPrice and getSalePrice: deprecated; use `getPrices`. In priced mode the
  // first two give what `getPrices` resolves to, never the admin prices.
  getPrice: (doc) => {
    if (isPriced(doc)) return pricedMajor(doc, 'current');
    // Medusa v2 amounts are already major units (not cents).
    const amount = doc.variants?.[0]?.prices?.[0]?.amount;
    if (amount == null) return undefined;
    return Number(amount).toFixed(2);
  },

  getRegularPrice: (doc) => {
    if (isPriced(doc)) return pricedMajor(doc, 'base');
    // Medusa doesn't have a separate regular/sale price on the product level
    // The pricing engine handles this via price lists
    const amount = doc.variants?.[0]?.prices?.[0]?.amount;
    if (amount == null) return undefined;
    return Number(amount).toFixed(2);
  },

  getSalePrice: () => {
    // Sale prices in Medusa come from price lists, not a product field
    return undefined;
  },

  isOnSale: () => {
    // Would need to compare calculated_price vs original_price from Store API
    return false;
  },

  getImageUrl: (doc) => {
    // Thumbnail first, then first image
    return doc.thumbnail || doc.images?.[0]?.url || undefined;
  },

  getImageUrls: (doc) => {
    const urls: string[] = [];
    if (doc.thumbnail) urls.push(doc.thumbnail);
    for (const img of doc.images ?? []) {
      if (img.url && img.url !== doc.thumbnail) urls.push(img.url);
    }
    return urls;
  },

  getDescription: (doc) => doc.description || undefined,

  getStockStatus: (doc) => {
    const variant = doc.variants?.[0];
    if (!variant) return 'unknown';

    if (variant.manage_inventory === false) return 'instock';
    if (variant.allow_backorder) return 'onbackorder';

    const qty = variantQuantity(variant, stockLocationId);
    if (qty == null) return 'unknown';
    return qty > 0 ? 'instock' : 'outofstock';
  },

  getStockQuantity: (doc) => {
    return variantQuantity(doc.variants?.[0], stockLocationId);
  },

  hasVariants: (doc) => {
    return (doc.variants?.length ?? 0) > 1;
  },

  // In priced mode, a product with no variant that yields a price (a null calculated price, or null
  // amounts) is not sold in this channel or region.
  isSellable: (doc: MedusaProductDocument) => (doc.status === undefined || doc.status === 'published')
    && (!isPriced(doc) || doc.variants!.some((v) => variantPrices(v).length > 0)),

  getVariantCount: (doc) => doc.variants?.length ?? 1,

  getType: (doc) => {
    // Medusa doesn't have product types like WooCommerce
    // A gift card is the closest equivalent to a "type"
    if (doc.is_giftcard) return 'giftcard';
    if ((doc.variants?.length ?? 0) > 1) return 'variable';
    return 'simple';
  },

  getBarcode: (doc) => {
    const variant = doc.variants?.[0];
    return variant?.barcode || variant?.ean || variant?.upc || undefined;
  },

  getCategoryNames: (doc) =>
    (doc.categories ?? []).map((cat: any) => cat.name).filter(Boolean),

  getCategories: (doc) =>
    (doc.categories ?? []).filter((cat: any) => cat.name)
      .map((cat: any) => ({ id: cat.id != null ? String(cat.id) : cat.name, name: cat.name })),

  // Medusa tags are the product's terms; the collection is not synced yet (#1238).
  getTerms: (doc) => {
    const tags: { id?: string | number | null; value?: string | null }[] = doc.tags ?? [];
    return tags.flatMap((tag) => tag.value ? [{
      group: 'tag', groupName: 'Tag', id: tag.id != null ? String(tag.id) : tag.value, name: tag.value,
    }] : []);
  },
};
}

export const medusaProductTraits = createMedusaProductTraits();
