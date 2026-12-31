import { resolvePrice, type ProductTraits } from '@tallyui/core';
import type { OrderBuilder } from '../order';
import { regularUnitPriceMinor, samePicks } from '../order/order-builder';
import type { CatalogueEntry } from './catalogue';

export class CartError extends Error {}

/** The CartError message from addEntryToCart when traits.isSellable rejects the product or the variant has no price in the sale currency. */
export const NOT_FOR_SALE = 'Not for sale at this till';
/** Returns the price in the sale currency, or throws if the entry is not for sale. */
export function assertForSale<Doc>(entry: CatalogueEntry<Doc>, traits: ProductTraits<Doc>, currency: string) {
  const resolved = resolvePrice(entry.variant.prices, currency);
  if (!traits.isSellable(entry.product) || !resolved) throw new CartError(NOT_FOR_SALE);
  return resolved;
}

// Separators a connector puts between a product name and the rest of a variant's full name.
const SEPARATORS = /^[\s\-–—·:/,]+/;
/** The variant's title without a leading product name (#1212: Vendure titles carry it); undefined when nothing is left. */
function variantSuffix(productName: string, title: string | undefined): string | undefined {
  if (!title || !title.startsWith(productName)) return title || undefined;
  const rest = title.slice(productName.length);
  return rest && !SEPARATORS.test(rest) ? title : rest.replace(SEPARATORS, '') || undefined;
}

/** The cart line's name for a catalogue entry: the product's, plus the variant's title, without a leading product name, when it has siblings. */
export function entryLineName<Doc>(entry: CatalogueEntry<Doc>, traits: ProductTraits<Doc>): string {
  const { product, variant } = entry;
  const name = traits.getName(product);
  const suffix = variantSuffix(name, variant.title);
  return name + (traits.getVariantCount(product) > 1 && suffix ? ` · ${suffix}` : '');
}

export function addEntryToCart<Doc>(builder: OrderBuilder, entry: CatalogueEntry<Doc>,
  traits: ProductTraits<Doc>, currency: string, stockPoolId?: string, options?: { separate?: boolean }): string {
  const { product, variant } = entry;
  const resolved = assertForSale(entry, traits, currency);
  const picks = entry.picks ?? {};
  const groups = Object.keys(picks).length ? traits.getVariantOptions?.(product) ?? [] : [];
  // Only a local group (no id) the variant leaves as "Any" can be picked, and only with one of its values (#495).
  const position = (name: string) => groups.findIndex((group) => group.id === undefined && group.name === name);
  for (const [name, value] of Object.entries(picks)) {
    const group = groups[position(name)];
    if (!group || Object.keys(variant.options ?? {}).includes(name)) throw new CartError(`${name} is not an option to choose for this item`);
    if (typeof value !== 'string' || !value || !group.values.includes(value)) throw new CartError(`${value} is not a choice for ${name}`);
  }
  const anyAttributes = Object.keys(picks).sort((a, b) => position(a) - position(b));
  const attributes = { ...variant.options, ...Object.fromEntries(anyAttributes.map((name) => [name, picks[name]])) };
  const name = entryLineName(entry, traits);
  // A returned line (below 0) is never matched: raising it by 1 would eat it up.
  const matches = builder.getSnapshot().lineItems.filter((line) => line.quantity > 0 && line.variantId === variant.id && samePicks(line, { anyAttributes, attributes })
    // An edited name or SKU never merges (ADR-092 6b), so a later scan adds a new line.
    && line.name === name && line.sku === (variant.sku ?? ''));
  // Like v2, start a new line for multiple matches: a split line may have its own price or discount.
  if (!options?.separate && matches.length === 1) {
    const [existing] = matches;
    builder.updateQuantity(existing.id, existing.quantity + 1);
    return existing.id;
  }
  const unitPrice = resolved.current, regularPrice = regularUnitPriceMinor(resolved);
  return builder.addLine({
    productId: traits.getId(product), variantId: variant.id, name,
    ...(matches.length ? { separate: true as const } : {}),
    ...(stockPoolId !== undefined ? { stockPoolId } : {}),
    ...(Object.keys(attributes).length ? { attributes } : {}),
    ...(anyAttributes.length ? { anyAttributes } : {}),
    sku: variant.sku ?? '', imageUrl: traits.getImageUrl?.(product), unitPrice,
    ...(regularPrice !== undefined ? { regularUnitPriceMinor: regularPrice } : {}),
    taxClass: traits.getTaxClass?.(product, variant.id),
    ...(traits.getTaxStatus?.(product, variant.id) === 'none' ? { taxStatus: 'none' as const } : {}),
  });
}
