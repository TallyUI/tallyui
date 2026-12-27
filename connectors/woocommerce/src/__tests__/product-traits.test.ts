import { describe, it, expect } from 'vitest';
import { wooProductTraits } from '../traits/product';
import { toVariationDocument } from '../replication/products';
import fixtureProducts from './fixtures/wcpos-1.10.20-products.json';
import fixtureVariations from './fixtures/wcpos-1.10.20-variations.json';
import taxProducts from './fixtures/taxes-1.10.20/products-tax-fields.json';

describe('WooCommerce getFeatured', () => {
  it('only treats boolean true as featured', () => {
    expect(wooProductTraits.getFeatured!({ featured: true })).toBe(true);
    expect(wooProductTraits.getFeatured!({ featured: false })).toBe(false);
    expect(wooProductTraits.getFeatured!({})).toBe(false);
    expect(wooProductTraits.getFeatured!({ featured: 'yes' })).toBe(false);
  });
});

describe('WooCommerce product sort traits', () => {
  it('O1 reads sales, ISO creation and modification instants, and menu order', () => {
    const product = {
      total_sales: 38, menu_order: 5,
      date_created_gmt: '2026-12-26T19:05:33', date_modified_gmt: '2026-12-27T09:30:00',
    };
    expect(wooProductTraits.getSalesCount!(product)).toBe(38);
    expect(wooProductTraits.getCreatedAt!(product)).toBe('2026-12-26T19:05:33.000Z');
    expect(wooProductTraits.getModifiedAt!(product)).toBe('2026-12-27T09:30:00.000Z');
    expect(wooProductTraits.getMenuOrder!(product)).toBe(5);
  });

  it('O2 keeps zero sales and zero or negative menu order', () => {
    expect(wooProductTraits.getSalesCount!({ total_sales: 0 })).toBe(0);
    expect(wooProductTraits.getMenuOrder!({ menu_order: 0 })).toBe(0);
    expect(wooProductTraits.getMenuOrder!({ menu_order: -1 })).toBe(-1);
  });

  it('O3 returns undefined for missing or unreadable dates and text in numeric fields', () => {
    for (const date of [null, '', undefined, 'unreadable']) {
      const product = date === undefined ? {} : { date_created_gmt: date, date_modified_gmt: date };
      expect(wooProductTraits.getCreatedAt!(product)).toBeUndefined();
      expect(wooProductTraits.getModifiedAt!(product)).toBeUndefined();
    }
    expect(wooProductTraits.getSalesCount!({ total_sales: '38' })).toBeUndefined();
    expect(wooProductTraits.getMenuOrder!({ menu_order: '5' })).toBeUndefined();
  });
});

describe('WooCommerce tax traits', () => {
  it.each([
    { id: 80, taxClass: undefined, taxStatus: 'taxable' },
    { id: 86, taxClass: 'reduced-rate', taxStatus: 'taxable' },
    { id: 96, taxClass: 'zero-rate', taxStatus: 'taxable' },
    { id: 90, taxClass: undefined, taxStatus: 'none' },
  ])('reads fixture product $id tax fields', ({ id, taxClass, taxStatus }) => {
    const product = taxProducts.find((doc) => doc.id === id)!;
    expect(wooProductTraits.getTaxClass!(product)).toBe(taxClass);
    expect(wooProductTraits.getTaxStatus!(product)).toBe(taxStatus);
  });

  it('does not tax the item for shipping-only status', () => {
    expect(wooProductTraits.getTaxStatus!({ tax_status: 'shipping' })).toBe('none');
  });

  it('normalizes the standard class and leaves missing fields undefined', () => {
    expect(wooProductTraits.getTaxClass!({ tax_class: 'standard' })).toBeUndefined();
    expect(wooProductTraits.getTaxClass!({})).toBeUndefined();
    expect(wooProductTraits.getTaxStatus!({})).toBeUndefined();
    expect(wooProductTraits.getTaxStatus!({ tax_status: 'unknown' })).toBeUndefined();
  });

  it.each(['parent', undefined, 123])('inherits a variation class of %j and its missing status', (tax_class) => {
    const product = { tax_class: 'reduced-rate', tax_status: 'taxable',
      variation_docs: [{ id: 104, tax_class }] };
    expect(wooProductTraits.getTaxClass!(product, '104')).toBe('reduced-rate');
    expect(wooProductTraits.getTaxStatus!(product, '104')).toBe('taxable');
  });

  it('uses the selected variation class and status, and falls back for an unknown id', () => {
    const product = { tax_class: 'reduced-rate', tax_status: 'taxable',
      variation_docs: [{ id: 104, tax_class: 'zero-rate', tax_status: 'none' }] };
    expect(wooProductTraits.getTaxClass!(product, '104')).toBe('zero-rate');
    expect(wooProductTraits.getTaxStatus!(product, '104')).toBe('none');
    for (const variantId of [undefined, 'unknown']) {
      expect(wooProductTraits.getTaxClass!(product, variantId)).toBe('reduced-rate');
      expect(wooProductTraits.getTaxStatus!(product, variantId)).toBe('taxable');
    }
  });

  it('normalizes an empty variation class and does not inherit an unknown string status', () => {
    const product = { tax_class: 'reduced-rate', tax_status: 'none',
      variation_docs: [{ id: 104, tax_class: '', tax_status: 'unknown' }] };
    expect(wooProductTraits.getTaxClass!(product, '104')).toBeUndefined();
    expect(wooProductTraits.getTaxStatus!(product, '104')).toBeUndefined();
  });
});

describe('WooCommerce getVariants', () => {
  it.each([
    { id: 80, sku: 'COF-ESP', barcode: '2000000000015', amount: 300 },
    { id: 84, sku: 'COF-CLD', barcode: '2000000000039', amount: 400 },
  ])('returns one variant for fixture product $id in the context currency', ({ id, sku, barcode, amount }) => {
    const product = fixtureProducts.find((doc) => doc.id === id)!;
    expect(wooProductTraits.getVariants!(product, { currency: 'EUR' })).toEqual([{
      id: String(id), sku, barcode,
      prices: [{ amount, currency: 'EUR', kind: 'base' }],
      stock: { status: 'in_stock', quantity: undefined },
    }]);
  });

  it('a variable product without variation_docs has no variants', () => {
    const product = {
      id: 102, name: 'T-Shirt', type: 'variable', sku: 'MER-TEE', global_unique_id: '2000000000121',
      price: '25.00', regular_price: '', sale_price: '', on_sale: false, stock_status: 'instock',
      stock_quantity: null, manage_stock: false, variations: [104, 105, 106, 107, 108, 109],
      meta_data: [{ key: '_woocommerce_pos_uuid', value: '72668d25-ca99-45f1-9427-9f4fa3dada85' }],
    };
    expect(wooProductTraits.getVariants!(product, { currency: 'EUR' })).toEqual([]);
  });

  it('returns published, purchasable embedded variants with attribute titles and EUR prices', () => {
    const variations = fixtureVariations.documents.map((doc) => toVariationDocument(doc.payload));
    const product = { id: 102, type: 'variable', variation_docs: [
      ...variations, { ...variations[0], id: 107, status: 'draft' },
      { ...variations[0], id: 108, purchasable: false },
    ] };
    expect(wooProductTraits.getVariants!(product, { currency: 'EUR' })).toEqual([
      { id: '104', title: 'S / Black', sku: 'MER-TEE-S-BLK', barcode: '2000000000138',
        options: { Size: 'S', Colour: 'Black' } },
      { id: '105', title: 'S / White', sku: 'MER-TEE-S-WHT', barcode: '2000000000145',
        options: { Size: 'S', Colour: 'White' } },
      { id: '106', title: 'M / Black', sku: 'MER-TEE-M-BLK', barcode: '2000000000152',
        options: { Size: 'M', Colour: 'Black' } },
    ].map((variant) => ({ ...variant,
      prices: [{ amount: 2500, currency: 'EUR', kind: 'base' }],
      stock: { status: 'in_stock', quantity: 10, backorders: 'no' },
    })));
  });

  it('a variant with no value for an attribute (Any) has no key for it, and the first of two same-named attributes wins', () => {
    const product = { type: 'variable', variation_docs: [
      { id: 201, status: 'publish', attributes: [{ name: 'Size', option: 'S' }] },
      { id: 202, status: 'publish', attributes: [
        { name: 'Size', option: '' }, { name: 'Colour', option: 'Red' }, { name: 'Colour', option: 'Blue' },
      ] },
    ] };
    expect(wooProductTraits.getVariants!(product).map((variant) => variant.options))
      .toEqual([{ Size: 'S' }, { Colour: 'Red' }]);
  });

  it("every variation on its parent's stock gets the parent's quantity and poolId", () => {
    const product = { id: 102, type: 'variable', manage_stock: true, stock_quantity: 5,
      stock_status: 'instock', backorders: 'notify', variation_docs: [
        { id: 104, status: 'publish', purchasable: true, manage_stock: 'parent', stock_quantity: 9, stock_status: 'outofstock' },
        { id: 105, status: 'publish', purchasable: true, manage_stock: 'parent', stock_quantity: 1, stock_status: 'instock', backorders: 'no' },
      ] };
    const variants = wooProductTraits.getVariants!(product);
    expect(variants).toHaveLength(2);
    for (const variant of variants) {
      expect(variant.stock).toStrictEqual({ status: 'in_stock', quantity: 5, backorders: 'notify', poolId: '102' });
    }
  });

  it('a variation with manage_stock false keeps its own stock', () => {
    const product = { id: 102, type: 'variable', manage_stock: true, stock_quantity: 5,
      stock_status: 'instock', backorders: 'notify', variation_docs: [
        { id: 104, status: 'publish', purchasable: true, manage_stock: false, stock_quantity: 9, stock_status: 'outofstock' },
      ] };
    const stock = wooProductTraits.getVariants!(product)[0].stock;
    expect(stock).toStrictEqual({ status: 'out_of_stock', quantity: undefined });
    expect(stock).not.toHaveProperty('poolId');
  });

  it('a variation that manages its own stock keeps it', () => {
    const product = { id: 102, type: 'variable', manage_stock: true, stock_quantity: 5,
      stock_status: 'instock', backorders: 'notify', variation_docs: [
        { id: 104, status: 'publish', purchasable: true, manage_stock: true, stock_quantity: 2, stock_status: 'instock' },
      ] };
    expect(wooProductTraits.getVariants!(product)[0].stock).toStrictEqual({ status: 'in_stock', quantity: 2 });
  });

  it('a variation is not pooled when the parent does not manage stock', () => {
    const product = { id: 102, type: 'variable', manage_stock: false, variation_docs: [
      { id: 104, status: 'publish', purchasable: true, manage_stock: 'parent', stock_quantity: 4, stock_status: 'instock' },
    ] };
    const stock = wooProductTraits.getVariants!(product)[0].stock;
    expect(stock).toStrictEqual({ status: 'in_stock', quantity: 4 });
    expect(stock).not.toHaveProperty('poolId');
  });
});

describe('WooCommerce getVariantOptions', () => {
  it('lists variation attributes by position, with ids only for global attributes', () => {
    const product = { type: 'variable', attributes: [
      { id: 0, name: 'Colour', position: 1, visible: true, variation: true, options: ['Black', 'White'] },
      { id: 3, name: 'Size', position: 0, visible: true, variation: true, options: ['S', 'M', ''] },
      { id: 0, name: 'Material', position: 2, visible: true, variation: false, options: ['Cotton'] },
      { id: 0, name: '', position: 3, variation: true, options: ['X'] },
    ] };
    expect(wooProductTraits.getVariantOptions!(product)).toEqual([
      { id: '3', name: 'Size', values: ['S', 'M'] },
      { name: 'Colour', values: ['Black', 'White'] },
    ]);
  });

  it('puts attributes without a position last, in stored order', () => {
    const product = { type: 'variable', attributes: [
      { name: 'B', variation: true, options: ['1'] },
      { name: 'A', position: 5, variation: true, options: ['2'] },
      { name: 'C', variation: true, options: ['3'] },
    ] };
    expect(wooProductTraits.getVariantOptions!(product).map((group) => group.name)).toEqual(['A', 'B', 'C']);
  });

  it('returns [] for a simple product and for a variable product without attributes', () => {
    expect(wooProductTraits.getVariantOptions!({ type: 'simple' })).toEqual([]);
    expect(wooProductTraits.getVariantOptions!({ type: 'variable' })).toEqual([]);
  });
});

describe('WooCommerce isSellable / getVariantCount', () => {
  it('allows published products', () => {
    expect(wooProductTraits.isSellable({ status: 'publish' })).toBe(true);
  });

  it.each(['draft', 'pending', 'private'])('rejects %s products', (status) => {
    expect(wooProductTraits.isSellable({ status })).toBe(false);
  });

  it('allows products with missing status', () => {
    expect(wooProductTraits.isSellable({})).toBe(true);
  });

  it('counts one variant for simple products', () => {
    expect(wooProductTraits.getVariantCount({ type: 'simple', variations: [1, 2] })).toBe(1);
  });

  it('counts the variations of variable products', () => {
    expect(wooProductTraits.getVariantCount({ type: 'variable', variations: [1] })).toBe(1);
    expect(wooProductTraits.getVariantCount({ type: 'variable', variations: [1, 2, 3] })).toBe(3);
  });

  it('handles empty and missing variation data', () => {
    expect(wooProductTraits.getVariantCount({ type: 'variable', variations: [] })).toBe(0);
    expect(wooProductTraits.getVariantCount({ type: 'variable' })).toBe(0);
    expect(wooProductTraits.getVariantCount({})).toBe(1);
  });
});

/**
 * Realistic WooCommerce product document, shaped like the REST API v3 response.
 */
const fullProduct = {
  id: 42,
  name: 'Espresso Machine Pro',
  slug: 'espresso-machine-pro',
  type: 'simple',
  status: 'publish',
  sku: 'ESP-001',
  price: '599.99',
  regular_price: '599.99',
  sale_price: '',
  on_sale: false,
  stock_status: 'instock',
  stock_quantity: 15,
  barcode: '1234567890123',
  short_description: 'High-end espresso machine.',
  description: 'Full description here.',
  images: [
    { id: 1, src: 'https://store.example/espresso.jpg', alt: 'Espresso Machine' },
    { id: 2, src: 'https://store.example/espresso-side.jpg', alt: '' },
  ],
  categories: [
    { id: 1, name: 'Equipment', slug: 'equipment' },
    { id: 2, name: 'Coffee', slug: 'coffee' },
  ],
};

const saleProduct = {
  ...fullProduct,
  id: 43,
  price: '499.99',
  sale_price: '499.99',
  on_sale: true,
};

const variableProduct = {
  ...fullProduct,
  id: 44,
  type: 'variable',
  variations: [101, 102],
};

const minimalProduct = {
  id: 99,
};

describe('WooCommerce product traits', () => {
  describe('getId', () => {
    it('returns the product id as a string', () => {
      expect(wooProductTraits.getId(fullProduct)).toBe('42');
    });
  });

  describe('getName', () => {
    it('returns the product name', () => {
      expect(wooProductTraits.getName(fullProduct)).toBe('Espresso Machine Pro');
    });

    it('returns empty string for missing name', () => {
      expect(wooProductTraits.getName(minimalProduct)).toBe('');
    });
  });

  describe('getSku', () => {
    it('returns the SKU', () => {
      expect(wooProductTraits.getSku(fullProduct)).toBe('ESP-001');
    });

    it('returns undefined when no SKU', () => {
      expect(wooProductTraits.getSku(minimalProduct)).toBeUndefined();
    });
  });

  describe('getPrice', () => {
    it('returns the price string', () => {
      expect(wooProductTraits.getPrice(fullProduct)).toBe('599.99');
    });

    it('returns undefined for missing price', () => {
      expect(wooProductTraits.getPrice(minimalProduct)).toBeUndefined();
    });
  });

  describe('getRegularPrice / getSalePrice / isOnSale', () => {
    it('returns regular price', () => {
      expect(wooProductTraits.getRegularPrice(fullProduct)).toBe('599.99');
    });

    it('detects non-sale product', () => {
      expect(wooProductTraits.isOnSale(fullProduct)).toBe(false);
      expect(wooProductTraits.getSalePrice(fullProduct)).toBeUndefined();
    });

    it('detects sale product', () => {
      expect(wooProductTraits.isOnSale(saleProduct)).toBe(true);
      expect(wooProductTraits.getSalePrice(saleProduct)).toBe('499.99');
    });
  });

  describe('getImageUrl / getImageUrls', () => {
    it('returns the first image src', () => {
      expect(wooProductTraits.getImageUrl(fullProduct)).toBe('https://store.example/espresso.jpg');
    });

    it('returns all image URLs', () => {
      expect(wooProductTraits.getImageUrls(fullProduct)).toEqual([
        'https://store.example/espresso.jpg',
        'https://store.example/espresso-side.jpg',
      ]);
    });

    it('returns undefined / empty for missing images', () => {
      expect(wooProductTraits.getImageUrl(minimalProduct)).toBeUndefined();
      expect(wooProductTraits.getImageUrls(minimalProduct)).toEqual([]);
    });
  });

  describe('getDescription', () => {
    it('prefers short_description', () => {
      expect(wooProductTraits.getDescription(fullProduct)).toBe('High-end espresso machine.');
    });

    it('falls back to description', () => {
      const doc = { ...fullProduct, short_description: '' };
      expect(wooProductTraits.getDescription(doc)).toBe('Full description here.');
    });

    it('returns undefined when neither exists', () => {
      expect(wooProductTraits.getDescription(minimalProduct)).toBeUndefined();
    });
  });

  describe('getStockStatus / getStockQuantity', () => {
    it('returns instock status', () => {
      expect(wooProductTraits.getStockStatus(fullProduct)).toBe('instock');
    });

    it('returns stock quantity', () => {
      expect(wooProductTraits.getStockQuantity(fullProduct)).toBe(15);
    });

    it('returns unknown for unrecognised status', () => {
      expect(wooProductTraits.getStockStatus({ ...fullProduct, stock_status: 'weird' })).toBe('unknown');
    });

    it('returns null quantity when missing', () => {
      expect(wooProductTraits.getStockQuantity(minimalProduct)).toBeNull();
    });
  });

  describe('hasVariants / getType', () => {
    it('simple product has no variants', () => {
      expect(wooProductTraits.hasVariants(fullProduct)).toBe(false);
      expect(wooProductTraits.getType(fullProduct)).toBe('simple');
    });

    it('variable product has variants', () => {
      expect(wooProductTraits.hasVariants(variableProduct)).toBe(true);
      expect(wooProductTraits.getType(variableProduct)).toBe('variable');
    });

    it('defaults to simple for missing type', () => {
      expect(wooProductTraits.getType(minimalProduct)).toBe('simple');
    });
  });

  describe('getBarcode', () => {
    it('returns barcode', () => {
      expect(wooProductTraits.getBarcode(fullProduct)).toBe('1234567890123');
    });

    it('returns undefined when missing', () => {
      expect(wooProductTraits.getBarcode(minimalProduct)).toBeUndefined();
    });
  });

  describe('getCategoryNames', () => {
    it('returns category name strings', () => {
      expect(wooProductTraits.getCategoryNames(fullProduct)).toEqual(['Equipment', 'Coffee']);
    });

    it('returns empty array when no categories', () => {
      expect(wooProductTraits.getCategoryNames(minimalProduct)).toEqual([]);
    });
  });

  describe('getCategories', () => {
    it('returns category pairs with string ids in document order', () => {
      expect(wooProductTraits.getCategories!(fullProduct)).toEqual([
        { id: '1', name: 'Equipment' },
        { id: '2', name: 'Coffee' },
      ]);
    });

    it('returns empty array when no categories', () => {
      expect(wooProductTraits.getCategories!(minimalProduct)).toEqual([]);
    });

    it('drops nameless entries and uses the name for a null id', () => {
      expect(wooProductTraits.getCategories!({ categories: [
        { id: 1, name: '' }, { id: null, name: 'Coffee' },
      ] })).toEqual([{ id: 'Coffee', name: 'Coffee' }]);
    });
  });

  describe('getBrands', () => {
    it('B1 returns brand ids as text and decodes brand names', () => {
      expect(wooProductTraits.getBrands!({ brands: [
        { id: 30, name: 'Acme &amp; Sons', slug: 'acme-sons' },
      ] })).toEqual([{ id: '30', name: 'Acme & Sons' }]);
    });

    it('B2 returns an empty array when brands are empty or missing', () => {
      expect(wooProductTraits.getBrands!({ brands: [] })).toEqual([]);
      expect(wooProductTraits.getBrands!(minimalProduct)).toEqual([]);
    });

    it('B3 drops nameless brands and uses the name for a missing id', () => {
      expect(wooProductTraits.getBrands!({ brands: [
        { id: 1, name: '' }, { name: 'Acme' }, { id: 3 },
      ] })).toEqual([{ id: 'Acme', name: 'Acme' }]);
    });
  });

  describe('getTerms', () => {
    it('returns Tag terms with string ids in document order', () => {
      expect(wooProductTraits.getTerms!({ tags: [
        { id: 12, name: 'Organic', slug: 'organic' },
        { id: 7, name: 'Fair trade', slug: 'fair-trade' },
      ] })).toEqual([
        { group: 'tag', groupName: 'Tag', id: '12', name: 'Organic' },
        { group: 'tag', groupName: 'Tag', id: '7', name: 'Fair trade' },
      ]);
    });

    it('returns an empty array when tags are missing or empty', () => {
      expect(wooProductTraits.getTerms!(minimalProduct)).toEqual([]);
      expect(wooProductTraits.getTerms!({ tags: [] })).toEqual([]);
    });

    it('drops nameless tags and uses the name for a null id', () => {
      expect(wooProductTraits.getTerms!({ tags: [
        { id: 1, name: '' }, { id: null, name: 'Local' }, { id: 3 },
      ] })).toEqual([{ group: 'tag', groupName: 'Tag', id: 'Local', name: 'Local' }]);
    });
  });
});

describe('HTML entities in names', () => {
  it('returns decoded category names', () => {
    expect(wooProductTraits.getCategoryNames({ categories: [
      { id: 3, name: 'Fish &amp; Chips' },
    ] })).toEqual(['Fish & Chips']);
  });

  it('decodes category labels but keeps the raw fallback id', () => {
    expect(wooProductTraits.getCategories!({ categories: [
      { id: 3, name: 'Fish &amp; Chips' }, { id: null, name: 'Tea &amp; Coffee' },
    ] })).toEqual([
      { id: '3', name: 'Fish & Chips' }, { id: 'Tea &amp; Coffee', name: 'Tea & Coffee' },
    ]);
  });

  it('returns decoded tag names', () => {
    expect(wooProductTraits.getTerms!({ tags: [
      { id: 5, name: 'Gluten &amp; dairy free', slug: 'gf' },
    ] })).toEqual([{ group: 'tag', groupName: 'Tag', id: '5', name: 'Gluten & dairy free' }]);
  });
});

describe('WooCommerce neutral price and stock', () => {
  const doc = { regular_price: '20.00', price: '15.99', sale_price: '15.99', on_sale: true,
    stock_status: 'instock', manage_stock: true, stock_quantity: 4 };

  it('maps regular/sale strings to a price list in the store currency', () => {
    expect(wooProductTraits.getPrices(doc, { currency: 'eur' })).toEqual([
      { amount: 2000, currency: 'EUR', kind: 'base' },
      { amount: 1599, currency: 'EUR', kind: 'sale' },
    ]);
  });

  it('has no sale entry when not on sale, and XXX without a store currency', () => {
    expect(wooProductTraits.getPrices({ ...doc, on_sale: false })).toEqual([
      { amount: 2000, currency: 'XXX', kind: 'base' },
    ]);
  });

  it('maps stock_status strings to the neutral enum', () => {
    expect(wooProductTraits.getStock(doc)).toEqual({ status: 'in_stock', quantity: 4 });
    expect(wooProductTraits.getStock({ stock_status: 'outofstock', manage_stock: true, stock_quantity: 0 }))
      .toEqual({ status: 'out_of_stock', quantity: 0 });
    expect(wooProductTraits.getStock({ stock_status: 'onbackorder', manage_stock: false }).status)
      .toBe('backorder');
    expect(wooProductTraits.getStock({}).status).toBe('unknown');
  });

  it('passes WooCommerce backorders through getStock and getVariants', () => {
    expect(wooProductTraits.getStock({ stock_status: 'outofstock', manage_stock: true, stock_quantity: 0, backorders: 'notify' }))
      .toStrictEqual({ status: 'out_of_stock', quantity: 0, backorders: 'notify' });
    expect(wooProductTraits.getStock({ stock_status: 'instock', backorders: 'maybe' }))
      .not.toHaveProperty('backorders');
    const product = { id: 102, type: 'variable', variation_docs: [
      { id: 104, status: 'publish', purchasable: true, backorders: 'yes' },
    ] };
    expect(wooProductTraits.getVariants!(product, { currency: 'EUR' })[0].stock.backorders).toBe('yes');
  });

  it('leaves quantity undefined when stock is not managed', () => {
    expect(wooProductTraits.getStock({ stock_status: 'instock', manage_stock: false, stock_quantity: null }))
      .toEqual({ status: 'in_stock', quantity: undefined });
  });
});
