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

describe('searchProducts ignores accents and matches every word (#2945)', () => {
  const product = (id: string, title: string, sku: string | null = null, barcode: string | null = null) => ({ id, title, variants: [{ sku, barcode }] });
  const find = (docs: ReturnType<typeof product>[], term: string, searchText?: () => string[]) =>
    searchProducts(docs, term, medusaProductTraits, searchText).map((doc) => doc.id);
  const brulee = product('brulee', 'Crème brûlée');
  const plain = product('plain', 'Creme');
  const tee = product('tee', 'Vintage Tee');

  it('(SF1) typed without accents finds the accented name', () => expect(find([brulee, tee], 'creme')).toEqual(['brulee']));
  it('(SF2) typed with accents finds the plain name', () => expect(find([plain, tee], 'crème')).toEqual(['plain']));
  it('(SF3) finds the words in any order, and needs them all', () => {
    expect(find([brulee, tee], 'brulee creme')).toEqual(['brulee']);
    expect(find([brulee, tee], 'brulee tee')).toEqual([]);
  });
  it('(SF4) finds a composed accent by a decomposed one, and the other way round', () => {
    expect(find([product('nfd', 'Crème'.normalize('NFD'))], 'crème'.normalize('NFC'))).toEqual(['nfd']);
    expect(find([product('nfc', 'Crème'.normalize('NFC'))], 'crème'.normalize('NFD'))).toEqual(['nfc']);
  });
  it.each(['(tee)', 'tee!'])('(SF5) %s finds the word without its punctuation', (term) => expect(find([brulee, tee], term)).toEqual(['tee']));
  it('(SF6) keeps the punctuation inside a word', () => {
    expect(find([product('point', 'Bolt 0.4'), product('none', 'Bolt 04')], '0.4')).toEqual(['point']);
  });
  it('(SF7) punctuation alone finds nothing', () => expect(find([brulee, tee], '--')).toEqual([]));
  it.each(['2000001000007', 'MUG-1'])('(SF8) the exact code %s finds only its product', (code) => {
    expect(find([product('named', `Box for ${code}`), product('coded', 'Mug', 'MUG-1', '2000001000007')], code)).toEqual(['coded']);
  });
  it('(SF9) an exact SKU wins over an accented name', () => {
    expect(find([brulee, product('coded', 'Mug', 'CREME')], 'creme')).toEqual(['coded']);
  });
  it('(SF10) an accented SKU is a word match, listed with the names', () => {
    expect(find([brulee, product('coded', 'Mug', 'CRÈME'), tee], 'creme')).toEqual(['brulee', 'coded']);
  });
  it('(SF11) finds an accented word in searchText', () => expect(find([tee], 'ete', () => ["Soldes d'été"])).toEqual(['tee']));
});
