import { moneyFromMajor } from '@tallyui/core';
import type { ProductPrice, ProductTraits, StockStatus } from '@tallyui/core';
import { gmtInstant } from '../orders';
import { wooProductBarcode } from '../replication/products';
import { decodeHtmlEntities } from './decode-entities';

/** WooCommerce's stock_status strings, mapped to the neutral enum. */
const WOO_STOCK_STATUS: Record<string, StockStatus> = {
  instock: 'in_stock',
  outofstock: 'out_of_stock',
  onbackorder: 'backorder',
};
const WOO_BACKORDERS: ReadonlySet<unknown> = new Set(['no', 'notify', 'yes']);

/**
 * WooCommerce product trait implementations.
 *
 * Maps the WooCommerce REST API product shape to the universal
 * Tally UI product interface.
 */
export const wooProductTraits: ProductTraits = {
  getId: (doc) => String(doc.id),

  getName: (doc) => doc.name ?? '',

  getSku: (doc) => doc.sku || undefined,

  getTaxClass: (doc, variantId) => {
    const variation = variantId === undefined ? undefined
      : doc.variation_docs?.find((v: any) => String(v.id) === variantId);
    const taxClass = typeof variation?.tax_class === 'string' && variation.tax_class !== 'parent'
      ? variation.tax_class : doc.tax_class;
    return taxClass === undefined || taxClass === '' || taxClass === 'standard' ? undefined : taxClass;
  },

  getTaxStatus: (doc, variantId) => {
    const variation = variantId === undefined ? undefined
      : doc.variation_docs?.find((v: any) => String(v.id) === variantId);
    const taxStatus = typeof variation?.tax_status === 'string' ? variation.tax_status : doc.tax_status;
    if (taxStatus === 'none' || taxStatus === 'shipping') return 'none';
    return taxStatus === 'taxable' ? 'taxable' : undefined;
  },

  getPrices: (doc, context) => {
    // Woo prices are decimal strings with no currency; the store supplies it.
    const currency = context?.currency ?? 'XXX';
    const prices: ProductPrice[] = [];
    const base = moneyFromMajor(doc.regular_price || doc.price, currency);
    if (base) prices.push({ ...base, kind: 'base' });
    const sale = doc.on_sale === true ? moneyFromMajor(doc.sale_price, currency) : undefined;
    if (sale) prices.push({ ...sale, kind: 'sale' });
    return prices;
  },

  getStock: (doc) => ({
    status: WOO_STOCK_STATUS[doc.stock_status] ?? 'unknown',
    quantity: doc.manage_stock === false ? undefined : doc.stock_quantity ?? undefined,
    ...(WOO_BACKORDERS.has(doc.backorders) ? { backorders: doc.backorders } : {}),
  }),

  getPrice: (doc) => doc.price || undefined,

  getRegularPrice: (doc) => doc.regular_price || undefined,

  getSalePrice: (doc) => doc.sale_price || undefined,

  isOnSale: (doc) => doc.on_sale === true,
  getFeatured: (doc) => doc.featured === true,
  getSalesCount: (doc) => typeof doc.total_sales === 'number' ? doc.total_sales : undefined,
  getCreatedAt: (doc) => gmtInstant(doc.date_created_gmt),
  getModifiedAt: (doc) => gmtInstant(doc.date_modified_gmt),
  getMenuOrder: (doc) => typeof doc.menu_order === 'number' ? doc.menu_order : undefined,

  getImageUrl: (doc) => doc.images?.[0]?.src || undefined,

  getImageUrls: (doc) => (doc.images ?? []).map((img: any) => img.src).filter(Boolean),

  getDescription: (doc) => doc.short_description || doc.description || undefined,

  getStockStatus: (doc) => {
    const status = doc.stock_status;
    if (status === 'instock' || status === 'outofstock' || status === 'onbackorder') {
      return status;
    }
    return 'unknown';
  },

  getStockQuantity: (doc) => doc.stock_quantity ?? null,

  hasVariants: (doc) => doc.type === 'variable',

  // Variable products carry their synced variations for synchronous, offline traits.
  getVariants: (doc, context) => doc.type === 'variable' ? (doc.variation_docs ?? [])
    .filter((v: any) => v.status === 'publish' && v.purchasable !== false).map((v: any) => ({
      id: String(v.id),
      title: (v.attributes ?? []).map((attribute: any) => attribute.option).join(' / ') || undefined,
      options: (v.attributes ?? []).reduce((options: Record<string, string>, attribute: any) => {
        if (typeof attribute.name === 'string' && attribute.name.length > 0
          && typeof attribute.option === 'string' && attribute.option.length > 0
          && !Object.prototype.hasOwnProperty.call(options, attribute.name)) {
          return { ...options, [attribute.name]: attribute.option };
        }
        return options;
      }, {}),
      sku: v.sku || undefined,
      barcode: v.barcode || undefined,
      prices: wooProductTraits.getPrices(v, context),
      // WooCommerce marks a variation that sells from its parent's stock with manage_stock "parent"; only then, and only while the parent manages stock, does it share the parent's quantity (poolId).
      stock: v.manage_stock === 'parent' && doc.manage_stock === true
        ? { ...wooProductTraits.getStock(doc), poolId: String(doc.id) }
        : wooProductTraits.getStock(v),
    })) : [{
    id: String(doc.id),
    sku: doc.sku || undefined,
    barcode: wooProductBarcode(doc),
    prices: wooProductTraits.getPrices(doc, context),
    stock: wooProductTraits.getStock(doc),
  }],

  getVariantOptions: (doc) => doc.type !== 'variable' ? [] : (doc.attributes ?? [])
    .filter((attribute: any) => attribute.variation === true
      && typeof attribute.name === 'string' && attribute.name.length > 0)
    .sort((a: any, b: any) => (typeof a.position === 'number' ? a.position : Infinity)
      - (typeof b.position === 'number' ? b.position : Infinity))
    .map((attribute: any) => ({
      ...(Number.isInteger(attribute.id) && attribute.id > 0 ? { id: String(attribute.id) } : {}),
      name: attribute.name,
      values: (attribute.options ?? []).filter((value: any) => typeof value === 'string' && value.length > 0),
    })),

  isSellable: (doc) => doc.status === undefined || doc.status === 'publish',

  getVariantCount: (doc) => doc.type === 'variable' ? doc.variations?.length ?? 0 : 1,

  getType: (doc) => doc.type ?? 'simple',

  getBarcode: (doc) => wooProductBarcode(doc),

  getCategoryNames: (doc) =>
    (doc.categories ?? []).map((cat: any) => cat.name).filter(Boolean).map(decodeHtmlEntities),

  getCategories: (doc) =>
    (doc.categories ?? []).filter((cat: any) => cat.name)
      .map((cat: any) => ({ id: cat.id != null ? String(cat.id) : cat.name, name: decodeHtmlEntities(cat.name) })),

  getBrands: (doc) =>
    (doc.brands ?? []).filter((brand: { name?: string | null }) => brand.name)
      .map((brand: { id?: number | string | null; name: string }) => ({
        id: brand.id != null ? String(brand.id) : brand.name, name: decodeHtmlEntities(brand.name),
      })),

  // WooCommerce product tags are the product's terms. Brands are read by getBrands.
  getTerms: (doc) => {
    const tags: { id?: number | string | null; name?: string | null }[] = doc.tags ?? [];
    return tags.flatMap((tag) => tag.name ? [{
      group: 'tag', groupName: 'Tag', id: tag.id != null ? String(tag.id) : tag.name, name: decodeHtmlEntities(tag.name),
    }] : []);
  },
};
