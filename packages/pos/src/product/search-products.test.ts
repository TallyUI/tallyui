import { describe, it, expect } from 'vitest';
import { medusaProductTraits } from '@tallyui/connector-medusa';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { searchProducts } from './search-products';

const medusaDocs = [
  { id: 'p1', title: 'Vintage Tee', variants: [{ sku: 'TLY-00001-S', barcode: '2000001000007' }] },
  { id: 'p2', title: 'Nordic Mug', variants: [{ sku: 'TLY-00002', barcode: '2000002000004' }] },
  { id: 'p3', title: 'Vintage Mug Set', variants: [{ sku: 'TLY-00003', barcode: null }] },
];

describe('searchProducts', () => {
  it('returns everything for an empty term', () => {
    expect(searchProducts(medusaDocs, '  ', medusaProductTraits)).toBe(medusaDocs);
  });

  it('matches every word against the name, in any order, ignoring case', () => {
    const ids = searchProducts(medusaDocs, 'mug VINTAGE', medusaProductTraits).map((d) => d.id);
    expect(ids).toEqual(['p3']);
  });

  it('matches SKU fragments', () => {
    const ids = searchProducts(medusaDocs, 'tly-0000', medusaProductTraits).map((d) => d.id);
    expect(ids).toEqual(['p1', 'p2', 'p3']);
  });

  it('returns only the exact barcode hit for a scanned code', () => {
    const ids = searchProducts(medusaDocs, '2000002000004', medusaProductTraits).map((d) => d.id);
    expect(ids).toEqual(['p2']);
  });

  it("matches a second variant's barcode and SKU through getVariants", () => {
    const product = {
      id: 'p4', title: 'Variant Tee', variants: [
        { id: 'v1', sku: 'TEE-S', barcode: '5000000000001' },
        { id: 'v2', sku: 'TEE-M', barcode: '5000000000002' },
      ],
    };
    expect(searchProducts([product], '5000000000002', medusaProductTraits)).toEqual([product]);
    expect(searchProducts([product], 'TEE-M', medusaProductTraits)).toEqual([product]);
  });

  it('without getVariants, search behaves as before', () => {
    const traits = { ...medusaProductTraits };
    delete traits.getVariants;
    expect(searchProducts(medusaDocs, '2000002000004', traits)).toEqual([medusaDocs[1]]);
    expect(searchProducts(medusaDocs, 'TLY-00002', traits)).toEqual([medusaDocs[1]]);
  });

  it('works on another backend shape through its traits', () => {
    const wooDocs = [
      { id: 1, name: 'Espresso Beans', sku: 'ESP-1' },
      { id: 2, name: 'Oat Milk', sku: 'OAT-1' },
    ];
    expect(searchProducts(wooDocs, 'espresso', wooProductTraits).map((d) => d.id)).toEqual([1]);
  });
});

describe('searchProducts searchText', () => {
  const extra: Record<string, ReadonlyArray<string | null | undefined>> = { p1: ['Supplier ACME-7'], p2: [null, undefined, ''], p3: ['tly-00002'] };
  const searchText = (doc: { id: string }) => extra[doc.id] ?? [];

  it('(p0) without searchText, results are as before for a mixed term', () => {
    expect(searchProducts(medusaDocs, 'vintage TLY', medusaProductTraits).map((d) => d.id)).toEqual(['p1', 'p3']);
    expect(searchProducts(medusaDocs, 'vintage TLY', medusaProductTraits, undefined)).toEqual(searchProducts(medusaDocs, 'vintage TLY', medusaProductTraits));
  });

  it('(p1) a word found only in searchText matches, ignoring case', () => {
    expect(searchProducts(medusaDocs, 'acme-7', medusaProductTraits)).toEqual([]);
    expect(searchProducts(medusaDocs, 'acme-7', medusaProductTraits, searchText).map((d) => d.id)).toEqual(['p1']);
    expect(searchProducts(medusaDocs, 'SUPPLIER tee', medusaProductTraits, searchText).map((d) => d.id)).toEqual(['p1']);
  });

  it('(p2) ignores null, undefined and empty values', () => {
    expect(() => searchProducts(medusaDocs, 'mug', medusaProductTraits, searchText)).not.toThrow();
    expect(searchProducts(medusaDocs, 'nordic', medusaProductTraits, searchText).map((d) => d.id)).toEqual(['p2']);
    expect(searchProducts(medusaDocs, 'undefined', medusaProductTraits, searchText)).toEqual([]);
    expect(searchProducts(medusaDocs, 'null', medusaProductTraits, searchText)).toEqual([]);
  });

  it('(p3) a term equal to a searchText value does not trigger the exact-code shortcut', () => {
    // p3's extra text is p2's SKU: the shortcut still narrows to p2 alone, as without searchText.
    expect(searchProducts(medusaDocs, 'TLY-00002', medusaProductTraits, searchText).map((d) => d.id)).toEqual(['p2']);
    // p1's extra text equals the term exactly, yet p2 and p3, which match by words, are still returned beside it.
    const byWords = (doc: { id: string }) => (doc.id === 'p1' ? ['tly-0000'] : []);
    expect(searchProducts(medusaDocs, 'tly-0000', medusaProductTraits, byWords).map((d) => d.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('(p4) matches numeric searchText values, including zero', () => {
    const product = { ...medusaDocs[0], variants: [] };
    const numeric = () => [4211, 0, null, undefined];
    expect(searchProducts([product], '4211', medusaProductTraits, numeric)).toEqual([product]);
    expect(searchProducts([product], '0', medusaProductTraits, numeric)).toEqual([product]);
  });
});
