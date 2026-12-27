import { describe, expect, it, vi } from 'vitest';
import { medusaConnector } from '@tallyui/connector-medusa';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { createOrderBuilder } from '../order';
import { catalogueEntries } from './catalogue';
import { addEntryToCart, CartError, entryLineName, NOT_FOR_SALE } from './cart';

const traits = medusaConnector.traits.product;
const product = {
  id: 'shirt', title: 'Shirt', thumbnail: 'https://store.test/shirt.jpg',
  variants: [{ id: 'small', title: 'Small', sku: 'SHIRT-S', prices: [{ amount: 10, currency_code: 'eur' }] }],
};
const entry = catalogueEntries([product], traits)[0];
function orderBuilder() {
  return createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
}

describe('entryLineName (#1212)', () => {
  function firstEntry(title: string, variantTitle: string) {
    const multi = { ...product, title, variants: [
      { ...product.variants[0], title: variantTitle },
      { ...product.variants[0], id: 'other', title: 'Other' },
    ] };
    return catalogueEntries([multi], traits)[0];
  }

  it.each([
    ['Tally T-Shirt', 'Tally T-Shirt M White', 'Tally T-Shirt · M White'],
    ['Tally T-Shirt', 'Tally T-Shirt - M / White', 'Tally T-Shirt · M / White'],
    ['Tally T-Shirt', 'Tally T-Shirt', 'Tally T-Shirt'],
    ['Tea', 'Teapot Large', 'Tea · Teapot Large'],
    ['Shirt', 'Small', 'Shirt · Small'],
  ])('names the %s line for variant %s', (title, variantTitle, expected) => {
    expect(entryLineName(firstEntry(title, variantTitle), traits)).toBe(expected);
  });

  it('stores the variant suffix alongside the product name on the cart line', () => {
    const builder = orderBuilder();
    addEntryToCart(builder, firstEntry('Tally T-Shirt', 'Tally T-Shirt M White'), traits, 'EUR');
    expect(builder.getSnapshot().lineItems[0].name).toBe('Tally T-Shirt · M White');
  });
});

describe('addEntryToCart', () => {
  it.each([false, true])('stores the regular price of a variant, on sale: %s', (onSale) => {
    const builder = orderBuilder();
    const variant = { ...entry.variant, prices: [
      { amount: 1000, currency: 'EUR', kind: 'base' as const },
      ...(onSale ? [{ amount: 800, currency: 'EUR', kind: 'sale' as const }] : []),
    ] };
    addEntryToCart(builder, { ...entry, variant }, traits, 'EUR');
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({
      unitPriceMinor: onSale ? 800 : 1000, regularUnitPriceMinor: 1000,
    });
  });

  it('passes the selected variant tax exemption to the line', () => {
    const builder = orderBuilder();
    const addLine = vi.spyOn(builder, 'addLine');
    const getTaxStatus = vi.fn(() => 'none' as const);
    addEntryToCart(builder, entry, { ...traits, getTaxStatus }, 'EUR');
    expect(getTaxStatus).toHaveBeenCalledWith(product, 'small');
    expect(addLine.mock.calls[0][0]).toHaveProperty('taxStatus', 'none');
    expect(builder.getSnapshot().lineItems[0]).toHaveProperty('taxStatus', 'none');
  });

  it.each([
    { label: 'absent', getTaxStatus: undefined },
    { label: 'taxable', getTaxStatus: () => 'taxable' as const },
    { label: 'undefined', getTaxStatus: () => undefined },
  ])('omits the taxStatus key when the trait is $label', ({ getTaxStatus }) => {
    const builder = orderBuilder();
    const addLine = vi.spyOn(builder, 'addLine');
    addEntryToCart(builder, entry, { ...traits, ...(getTaxStatus ? { getTaxStatus } : {}) }, 'EUR');
    expect(addLine.mock.calls[0][0]).not.toHaveProperty('taxStatus');
    expect(builder.getSnapshot().lineItems[0]).not.toHaveProperty('taxStatus');
  });

  it('adds the selected variant with the product fields and integer minor-unit price', () => {
    const builder = orderBuilder();
    const id = addEntryToCart(builder, entry, traits, 'EUR');
    expect(builder.getSnapshot().lineItems).toHaveLength(1);
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({
      id, productId: 'shirt', variantId: 'small', name: 'Shirt', sku: 'SHIRT-S',
      imageUrl: product.thumbnail, unitPriceMinor: 1000, quantity: 1,
    });
  });
  it('increments the same line and lets TallyUI compute 2 × EUR 10 at 19% exclusive', () => {
    const builder = orderBuilder();
    const id = addEntryToCart(builder, entry, traits, 'EUR');
    expect(addEntryToCart(builder, entry, traits, 'EUR')).toBe(id);
    const order = builder.getSnapshot();
    expect(order.lineItems).toHaveLength(1);
    expect(order.lineItems[0].quantity).toBe(2);
    expect(order.totalMinor).toBe(2380);
  });
  it('increments by variant id even if the catalogue price changes', () => {
    const builder = orderBuilder();
    const id = addEntryToCart(builder, entry, traits, 'EUR');
    const changed = { ...product, variants: [{ ...product.variants[0], prices: [{ amount: 12, currency_code: 'eur' }] }] };
    expect(addEntryToCart(builder, catalogueEntries([changed], traits)[0], traits, 'EUR')).toBe(id);
    expect(builder.getSnapshot().lineItems).toHaveLength(1);
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ quantity: 2, unitPriceMinor: 1000 });
  });
  it('A1 adds a separate line at catalogue price and preserves the edited line', () => {
    const builder = orderBuilder();
    const first = addEntryToCart(builder, entry, traits, 'EUR');
    builder.updateQuantity(first, 2);
    builder.setUnitPrice(first, 800);
    builder.applyLineDiscount(first, { type: 'percentage', value: 10 });
    const [before] = builder.getSnapshot().lineItems;
    expect(before).toMatchObject({ quantity: 2, unitPriceMinor: 800, discounts: [{ type: 'percentage', value: 10 }] });
    const id = addEntryToCart(builder, entry, traits, 'EUR', undefined, { separate: true });
    expect(id).not.toBe(first);
    const lines = builder.getSnapshot().lineItems;
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual(before);
    expect(lines[1]).toMatchObject({ id, quantity: 1, unitPriceMinor: 1000, discounts: [] });
  });

  it('A2 adds a separate line to an empty cart', () => {
    const builder = orderBuilder();
    const id = addEntryToCart(builder, entry, traits, 'EUR', undefined, { separate: true });
    expect(builder.getSnapshot().lineItems).toMatchObject([{ id, quantity: 1, unitPriceMinor: 1000, discounts: [] }]);
  });

  it('A3 adds a new line after a split without inheriting the first discount', () => {
    const builder = orderBuilder();
    const first = addEntryToCart(builder, entry, traits, 'EUR');
    builder.updateQuantity(first, 2);
    builder.splitLine(first);
    builder.applyLineDiscount(first, { type: 'percentage', value: 50 });
    const before = builder.getSnapshot().lineItems;
    const id = addEntryToCart(builder, entry, traits, 'EUR');
    const lines = builder.getSnapshot().lineItems;
    expect(lines.map((line) => line.quantity)).toEqual([1, 1, 1]);
    expect(lines.slice(0, 2)).toEqual(before);
    expect(before.map((line) => line.id)).not.toContain(id);
    expect(lines[2]).toMatchObject({ id, unitPriceMinor: 1000, discounts: [] });
  });

  it('A11 adds a new line each time after a plain split, however alike the lines are', () => {
    const builder = orderBuilder();
    const first = addEntryToCart(builder, entry, traits, 'EUR');
    builder.updateQuantity(first, 2);
    builder.splitLine(first);
    const third = addEntryToCart(builder, entry, traits, 'EUR');
    const fourth = addEntryToCart(builder, entry, traits, 'EUR');
    const lines = builder.getSnapshot().lineItems;
    expect(lines.map((line) => line.quantity)).toEqual([1, 1, 1, 1]);
    expect(lines.slice(2).map((line) => line.id)).toEqual([third, fourth]);
  });

  it('A12 increments only the plain line when the other SKU was edited', () => {
    const builder = orderBuilder();
    const edited = addEntryToCart(builder, entry, traits, 'EUR');
    builder.updateLine(edited, { sku: 'SHOP-1' });
    const plain = addEntryToCart(builder, entry, traits, 'EUR');
    expect(addEntryToCart(builder, entry, traits, 'EUR')).toBe(plain);
    expect(builder.getSnapshot().lineItems).toMatchObject([
      { id: edited, sku: 'SHOP-1', quantity: 1 }, { id: plain, sku: 'SHIRT-S', quantity: 2 },
    ]);
  });

  it('A4 increments only the plain line when the other name was edited', () => {
    const builder = orderBuilder();
    const edited = addEntryToCart(builder, entry, traits, 'EUR');
    builder.updateLine(edited, { name: 'Display shirt' });
    const plain = addEntryToCart(builder, entry, traits, 'EUR');
    expect(addEntryToCart(builder, entry, traits, 'EUR')).toBe(plain);
    expect(builder.getSnapshot().lineItems).toMatchObject([
      { id: edited, name: 'Display shirt', quantity: 1 }, { id: plain, name: 'Shirt', quantity: 2 },
    ]);
  });

  it.each([{ separate: false }, {}])('A5 increments the single match with options %j', (options) => {
    const builder = orderBuilder();
    const id = addEntryToCart(builder, entry, traits, 'EUR');
    expect(addEntryToCart(builder, entry, traits, 'EUR', undefined, options)).toBe(id);
    expect(builder.getSnapshot().lineItems).toMatchObject([{ id, quantity: 2 }]);
  });

  it('uses the selected variant price and title for a multi-variant product', () => {
    const multi = { ...product, variants: [...product.variants,
      { id: 'large', title: 'Large', sku: 'SHIRT-L', prices: [{ amount: 15, currency_code: 'eur' }] },
    ] };
    const builder = orderBuilder();
    const entries = catalogueEntries([multi], traits);
    addEntryToCart(builder, entries[0], traits, 'EUR');
    addEntryToCart(builder, entries[1], traits, 'EUR');
    expect(builder.getSnapshot().lineItems).toMatchObject([
      { variantId: 'small', name: 'Shirt · Small', unitPriceMinor: 1000 },
      { variantId: 'large', name: 'Shirt · Large', unitPriceMinor: 1500 },
    ]);
  });
  it("keeps the variant's options as line attributes and leaves the name alone", () => {
    const builder = orderBuilder();
    addEntryToCart(builder, { ...entry, variant: { ...entry.variant, options: { Size: 'M', Color: 'Black' } } }, traits, 'EUR');
    expect(builder.getSnapshot().lineItems[0]).toMatchObject({ name: 'Shirt', attributes: { Size: 'M', Color: 'Black' } });
  });
  it.each([undefined, {}])('adds no attributes key when the options are %s', (options) => {
    const builder = orderBuilder();
    addEntryToCart(builder, { ...entry, variant: { ...entry.variant, options } }, traits, 'EUR');
    expect(builder.getSnapshot().lineItems[0]).not.toHaveProperty('attributes');
    expect(builder.getSnapshot().lineItems[0].name).toBe('Shirt');
  });
  it('uses an empty SKU when the selected variant has none', () => {
    const noSku = { ...product, variants: [{ id: 'plain', prices: [{ amount: 10, currency_code: 'eur' }] }] };
    const builder = orderBuilder();
    addEntryToCart(builder, catalogueEntries([noSku], traits)[0], traits, 'EUR');
    expect(builder.getSnapshot().lineItems[0].sku).toBe('');
  });
  it('refuses a variant with no EUR price as not for sale', () => {
    const unpriced = { ...product, variants: [{ ...product.variants[0], prices: [{ amount: 10, currency_code: 'usd' }] }] };
    const builder = orderBuilder();
    const add = () => addEntryToCart(builder, catalogueEntries([unpriced], traits)[0], traits, 'EUR');
    expect(add).toThrow(CartError);
    expect(add).toThrow(new CartError(NOT_FOR_SALE));
    expect(builder.getSnapshot().lineItems).toHaveLength(0);
  });

  it.each(['draft', 'pending', 'private'])('refuses a %s Woo product', (status) => {
    const simple = { id: 1, name: 'Mug', type: 'simple', status, regular_price: '5' };
    const [item] = catalogueEntries([simple], wooProductTraits, { currency: 'EUR' });
    const builder = orderBuilder();
    const add = () => addEntryToCart(builder, item, wooProductTraits, 'EUR');
    expect(add).toThrow(CartError);
    expect(add).toThrow(new CartError(NOT_FOR_SALE));
    expect(builder.getSnapshot().lineItems).toEqual([]);
  });

  it('refuses only the variant without a price in the sale currency', () => {
    const [priced, unpriced] = catalogueEntries([{ ...product, status: 'published', variants: [
      { ...product.variants[0], id: 'a' }, { id: 'b', prices: [{ amount: 10, currency_code: 'usd' }] },
    ] }], traits);
    const builder = orderBuilder();
    expect(() => addEntryToCart(builder, unpriced, traits, 'EUR')).toThrow(new CartError(NOT_FOR_SALE));
    expect(builder.getSnapshot().lineItems).toEqual([]);
    addEntryToCart(builder, priced, traits, 'EUR');
    expect(builder.getSnapshot().lineItems).toMatchObject([{ variantId: 'a', unitPriceMinor: 1000 }]);
  });

  it('leaves the existing line unchanged when its product becomes a draft', () => {
    const simple = { id: 1, name: 'Mug', type: 'simple', status: 'publish', regular_price: '5' };
    const [item] = catalogueEntries([simple], wooProductTraits, { currency: 'EUR' });
    const builder = orderBuilder();
    addEntryToCart(builder, item, wooProductTraits, 'EUR');
    const before = builder.getSnapshot().lineItems;
    expect(before).toMatchObject([{ quantity: 1 }]);
    const draft = { ...item, product: { ...simple, status: 'draft' } };
    expect(() => addEntryToCart(builder, draft, wooProductTraits, 'EUR')).toThrow(new CartError(NOT_FOR_SALE));
    expect(builder.getSnapshot().lineItems).toEqual(before);
  });
});

describe('addEntryToCart with Any picks (#495)', () => {
  const groups = [{ id: '1', name: 'Size', values: ['S', 'M'] }, { name: 'Colour', values: ['Black', 'Red'] },
    { name: 'Logo', values: ['Cat', 'Dog'] }, { name: 'Lace', values: ['Flat', 'Round'] }];
  const anyTraits = { ...traits, getVariantOptions: () => groups };
  const picked = (picks: Record<string, string>) => ({ ...entry, variant: { ...entry.variant, options: { Colour: 'Black' } }, picks });

  it('A6 keeps picks and attributes on a separate line', () => {
    const builder = orderBuilder();
    const item = picked({ Logo: 'Cat' });
    const first = addEntryToCart(builder, item, anyTraits, 'EUR');
    const id = addEntryToCart(builder, item, anyTraits, 'EUR', undefined, { separate: true });
    expect(id).not.toBe(first);
    expect(builder.getSnapshot().lineItems).toMatchObject([first, id].map((lineId) => ({
      id: lineId, quantity: 1, attributes: { Colour: 'Black', Logo: 'Cat' }, anyAttributes: ['Logo'],
    })));
  });

  it('puts the picks in attributes and their names in anyAttributes, in group order', () => {
    const builder = orderBuilder();
    addEntryToCart(builder, picked({ Lace: 'Round', Logo: 'Cat' }), anyTraits, 'EUR');
    const [line] = builder.getSnapshot().lineItems;
    expect(Object.entries(line.attributes!)).toEqual([['Colour', 'Black'], ['Logo', 'Cat'], ['Lace', 'Round']]);
    expect(line.anyAttributes).toEqual(['Logo', 'Lace']);
  });

  it.each([
    [{ Colour: 'Red' }, 'Colour is not an option to choose for this item'],
    [{ Size: 'S' }, 'Size is not an option to choose for this item'],
    [{ Engraving: 'Yes' }, 'Engraving is not an option to choose for this item'],
    [{ Logo: 'Fish' }, 'Fish is not a choice for Logo'],
    [{ Logo: '' }, ' is not a choice for Logo'],
  ])('refuses the pick %j', (picks, message) => {
    const builder = orderBuilder();
    expect(() => addEntryToCart(builder, picked(picks), anyTraits, 'EUR')).toThrow(message);
    expect(() => addEntryToCart(builder, picked(picks), anyTraits, 'EUR')).toThrow(CartError);
    expect(builder.getSnapshot().lineItems).toHaveLength(0);
  });

  it('merges the same picks only, and keeps a picked and an unpicked line of the variant apart', () => {
    const builder = orderBuilder();
    const plain = addEntryToCart(builder, picked({}), anyTraits, 'EUR');
    const cat = addEntryToCart(builder, picked({ Logo: 'Cat' }), anyTraits, 'EUR');
    expect(cat).not.toBe(plain);
    expect(addEntryToCart(builder, picked({ Logo: 'Cat' }), anyTraits, 'EUR')).toBe(cat);
    addEntryToCart(builder, picked({ Logo: 'Dog' }), anyTraits, 'EUR');
    expect(addEntryToCart(builder, picked({}), anyTraits, 'EUR')).toBe(plain);
    expect(builder.getSnapshot().lineItems.map((line) => [line.attributes, line.anyAttributes, line.quantity])).toEqual([
      [{ Colour: 'Black' }, undefined, 2], [{ Colour: 'Black', Logo: 'Cat' }, ['Logo'], 2], [{ Colour: 'Black', Logo: 'Dog' }, ['Logo'], 1],
    ]);
  });
});
