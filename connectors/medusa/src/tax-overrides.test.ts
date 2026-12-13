import { expect, it } from 'vitest';
import type { StoreSettings, SyncContext } from '@tallyui/core';
import { createMedusaAdminUserConnector, createMedusaConnector, hydrateMedusaTaxOverrides, medusaProductTraits, medusaTaxClassLabels } from './index';
import fixture from './store-settings.fixture.json';

const book = { id: 'prod_book', title: 'Book', status: 'published', variants: [{ id: 'variant_1' }] };
const food = { id: 'prod_apple', title: 'Apple', type_id: 'ptyp_food' };
const standard: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 190000 } };
const bookRate = { id: 'txr_b', name: 'Books', rate: '7', location: { country: 'de' }, rules: [{ reference: 'product', referenceId: book.id }] };
const foodRate = { id: 'txr_f', name: 'Food', rate: '5', location: { country: 'de' }, rules: [{ reference: 'product_type', referenceId: food.type_id }] };
const settings: StoreSettings = {
  ...standard, taxRatesPpm: { default: 190000, 'override:txr_b': 70000, 'override:txr_f': 50000 }, allTaxRates: [foodRate, bookRate],
};

it('TL1: labels follow allTaxRates order', () => {
  expect(medusaTaxClassLabels(settings)).toEqual([
    { id: 'override:txr_f', label: 'Food' }, { id: 'override:txr_b', label: 'Books' },
  ]);
});

it('TL2: a blank name uses the percentage, even if a later duplicate has a name', () => {
  expect(medusaTaxClassLabels({ ...settings, allTaxRates: [{ ...foodRate, name: '  ' }, foodRate] }))
    .toEqual([{ id: 'override:txr_f', label: '5%' }]);
});

it('TL3: labels require both an override key and its rate', () => {
  expect(medusaTaxClassLabels({ ...settings, taxRatesPpm: { default: 190000, 'override:txr_b': 70000, 'override:txr_gone': 50000 } }))
    .toEqual([{ id: 'override:txr_b', label: 'Books' }]);
});

it('TL4: missing rates or no override keys give no labels', () => {
  expect(medusaTaxClassLabels({ ...settings, allTaxRates: undefined })).toEqual([]);
  expect(medusaTaxClassLabels({ ...standard, allTaxRates: [bookRate] })).toEqual([]);
});

function hydrated(current: StoreSettings = settings) {
  const connector = createMedusaConnector();
  hydrateMedusaTaxOverrides(connector, current);
  return connector;
}

it('X1: without override keys every product uses the default', () => {
  const product = hydrated({ ...standard, allTaxRates: [bookRate, foodRate] }).traits.product;
  expect(product.getTaxClass!(book)).toBeUndefined();
  expect(product.getTaxClass!(food)).toBeUndefined();
});

it('X2: a product rule selects its rate for the product and its variants', () => {
  const product = hydrated().traits.product;
  expect(product.getTaxClass!(book)).toBe('override:txr_b');
  expect(product.getTaxClass!(book, 'variant_1')).toBe('override:txr_b');
});

it('X3: a type rule selects its rate for a product of that type', () => {
  expect(hydrated().traits.product.getTaxClass!(food)).toBe('override:txr_f');
});

it('X4: a product match beats an earlier product-type match', () => {
  expect(hydrated().traits.product.getTaxClass!({ ...book, type_id: food.type_id })).toBe('override:txr_b');
});

it('X5: the first allTaxRates match wins between two product rules', () => {
  const connector = hydrated({ ...settings, allTaxRates: [{ ...foodRate, rules: bookRate.rules }, bookRate] });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_f');
});

it('X6: a zero-percent override still selects its own key', () => {
  const connector = hydrated({ ...standard, taxRatesPpm: { default: 190000, 'override:txr_b': 0 }, allTaxRates: [{ ...bookRate, rate: '0' }] });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
});

it('X7: missing allTaxRates with override keys throws and names the hydration call', () => {
  const connector = hydrated({ ...settings, allTaxRates: undefined });
  expect(() => connector.traits.product.getTaxClass!(book)).toThrow('hydrateMedusaTaxOverrides');
});

it('X8: a missing override rate makes even known matches throw', () => {
  const connector = hydrated({ ...settings, allTaxRates: [bookRate] });
  expect(() => connector.traits.product.getTaxClass!(book)).toThrow('hydrateMedusaTaxOverrides');
});

it('X9: before hydration the instance knows no overrides', () => {
  expect(createMedusaConnector().traits.product.getTaxClass!(book)).toBeUndefined();
});

it('X10: restoring JSON settings on a fresh instance restores the same matches', () => {
  const live = hydrated();
  const restored = createMedusaConnector();
  hydrateMedusaTaxOverrides({ ...restored }, JSON.parse(JSON.stringify(settings)));
  for (const doc of [book, food]) {
    expect(restored.traits.product.getTaxClass!(doc)).toBe(live.traits.product.getTaxClass!(doc));
  }
  expect(restored.traits.product.getTaxClass!(book)).toBe('override:txr_b');
  expect(restored.traits.product.getTaxClass!(food)).toBe('override:txr_f');
});

it('X11: rehydrating without overrides clears product and type matches and incomplete state', () => {
  const connector = hydrated();
  const product = connector.traits.product;
  hydrateMedusaTaxOverrides(connector, standard);
  expect(product.getTaxClass!(book)).toBeUndefined();
  expect(product.getTaxClass!(food)).toBeUndefined();
  hydrateMedusaTaxOverrides(connector, { ...settings, allTaxRates: undefined });
  hydrateMedusaTaxOverrides(connector, standard);
  expect(product.getTaxClass!(book)).toBeUndefined();
});

it('X12: hydrating one instance does not change another', () => {
  const other = createMedusaConnector();
  expect(hydrated().traits.product.getTaxClass!(book)).toBe('override:txr_b');
  expect(other.traits.product.getTaxClass!(book)).toBeUndefined();
});

it('X13: a connector without registered product traits is rejected', () => {
  const foreign = { ...createMedusaConnector(), traits: { product: medusaProductTraits } };
  expect(() => hydrateMedusaTaxOverrides(foreign, settings)).toThrow(TypeError);
});

it.each([
  ['X14: storeSettings hydrates its connector', createMedusaConnector],
  ['X15: storeSettings hydrates its admin-user connector', createMedusaAdminUserConnector],
] as const)('%s', async (_name, createConnector) => {
  const context: SyncContext = {
    connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {},
    fetch: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/admin/stores') return Response.json(fixture.stores);
      if (url.pathname === '/admin/regions') return Response.json(fixture.regions);
      if (url.pathname === '/admin/price-preferences') return Response.json(fixture.pricePreferences);
      if (url.pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
      if (url.pathname === '/admin/tax-regions') return Response.json({ tax_regions: [{ country_code: 'de', province_code: null, tax_rates: [
        { id: 'txr_b', rate: 7, rules: [{ reference: 'product', reference_id: book.id }] },
      ] }] });
      throw new Error(`Unexpected request: ${url}`);
    },
  };
  const connector = createConnector();
  await connector.storeSettings!(context, { country: 'de' });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
});
