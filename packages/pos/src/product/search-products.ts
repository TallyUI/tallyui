import type { ProductTraits } from '@tallyui/core';

/**
 * Filters product documents by a cashier's search term, through traits, so
 * it works the same on every backend.
 *
 * Every word of the term must appear in the product name, SKU or barcode
 * (case-insensitive, any order), or in the app's extra `searchText` for the
 * product. A term that exactly equals a barcode or SKU returns just those
 * products, so a scanner hit is never buried among name matches; `searchText`
 * joins the word match only, never this exact-code shortcut. An empty term
 * returns the input unchanged.
 */
export function searchProducts<Doc>(docs: Doc[], term: string, traits: ProductTraits<Doc>,
  searchText?: (doc: Doc) => ReadonlyArray<string | null | undefined>): Doc[] {
  const query = term.trim().toLowerCase();
  if (!query) return docs;

  const codes = (doc: Doc) =>
    [...new Set([
      traits.getSku(doc), traits.getBarcode(doc),
      ...(traits.getVariants?.(doc) ?? []).flatMap((variant) => [variant.sku, variant.barcode]),
    ]
      .filter((code): code is string => Boolean(code))
      .map((code) => code.toLowerCase()))];

  const exact = docs.filter((doc) => codes(doc).includes(query));
  if (exact.length) return exact;

  const words = query.split(/\s+/);
  return docs.filter((doc) => {
    const extra = (searchText?.(doc) ?? []).filter((text): text is string => Boolean(text)).map((text) => text.toLowerCase());
    const haystack = [traits.getName(doc).toLowerCase(), ...codes(doc), ...extra].join(' ');
    return words.every((word) => haystack.includes(word));
  });
}
