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

it('X5: two product rules on one product pick the lowest id in either order', () => {
  const lower = { ...bookRate, id: 'txr_a' };
  const taxRatesPpm = { ...standard.taxRatesPpm, 'override:txr_b': 70000, 'override:txr_a': 70000 };
  for (const allTaxRates of [[bookRate, lower], [lower, bookRate]]) {
    expect(hydrated({ ...standard, taxRatesPpm, allTaxRates }).traits.product.getTaxClass!(book)).toBe('override:txr_a');
  }
});

it('X21: two product-type rules on one type pick the lowest id in either order', () => {
  const lower = { ...foodRate, id: 'txr_e' };
  const taxRatesPpm = { ...standard.taxRatesPpm, 'override:txr_f': 50000, 'override:txr_e': 50000 };
  for (const allTaxRates of [[foodRate, lower], [lower, foodRate]]) {
    expect(hydrated({ ...standard, taxRatesPpm, allTaxRates }).traits.product.getTaxClass!(food)).toBe('override:txr_e');
  }
});

it('X22: a product rule beats a type rule with a lower id', () => {
  const allTaxRates = [{ ...foodRate, id: 'txr_a' }, { ...bookRate, id: 'txr_z' }];
  const taxRatesPpm = { ...standard.taxRatesPpm, 'override:txr_a': 50000, 'override:txr_z': 70000 };
  const product = hydrated({ ...standard, taxRatesPpm, allTaxRates }).traits.product;
  expect(product.getTaxClass!({ ...book, type_id: food.type_id })).toBe('override:txr_z');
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

const provinceDefault = { id: 'txr_by', name: 'DE-BY VAT', rate: 18, is_default: true };
const provinceBook = { id: 'txr_bybook', rate: 10, rules: [{ reference: 'product', reference_id: book.id }] };
const combined = { ...provinceDefault, is_combinable: true };

async function liveProvince(rates: Record<string, unknown>[], factory = createMedusaConnector) {
  const context: SyncContext = {
    connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {},
    fetch: async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/admin/stores') return Response.json(fixture.stores);
      if (pathname === '/admin/regions') return Response.json(fixture.regions);
      if (pathname === '/admin/price-preferences') return Response.json(fixture.pricePreferences);
      if (pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
      if (pathname === '/admin/stock-locations/sloc_1') return Response.json({ stock_location: { address: { country_code: 'DE', province: 'DE-BY' } } });
      if (pathname === '/admin/tax-regions') return Response.json({ tax_regions: [
        { id: 'txreg_de', country_code: 'de', province_code: null, tax_rates: [
          { id: 'txr_de', rate: 19, is_default: true },
          { id: 'txr_food', name: ' Food ', rate: 7, rules: [{ reference: 'product_type', reference_id: food.type_id }] },
          { id: 'txr_cbook', name: ' ', rate: 5, rules: [{ reference: 'product', reference_id: book.id }] },
        ] },
        { id: 'txreg_by', country_code: 'de', province_code: 'de-by', parent_id: 'txreg_de', tax_rates: rates },
      ] });
      throw new Error(`Unexpected request: ${pathname}`);
    },
  };
  const connector = factory({ stockLocationId: 'sloc_1' });
  const current = await connector.storeSettings!(context, { country: 'de' });
  return { connector, current, product: connector.traits.product };
}

it.each([
  ['X-P1: province default outranks both country rules', [provinceDefault], undefined, undefined],
  ['X-P2: province book rule overrides the default', [provinceDefault, provinceBook], 'override:txr_bybook', undefined],
  ['X-P3: province default combines with the matching country rule', [combined], 'override:txr_by+txr_cbook', 'override:txr_by+txr_food'],
] as const)('%s; X-P5: JSON hydration preserves both classes', async (_name, rates, bookKey, foodKey) => {
  const { current, product } = await liveProvince([...rates]);
  const restored = hydrated(JSON.parse(JSON.stringify(current)));
  for (const traits of [product, restored.traits.product]) {
    expect(traits.getTaxClass!(food)).toBe(foodKey);
    expect(traits.getTaxClass!(book)).toBe(bookKey);
    expect(traits.getTaxClass!({ id: 'plain' })).toBeUndefined();
  }
  hydrateMedusaTaxOverrides(restored, settings);
  expect(restored.traits.product.getTaxClass!(food)).toBe('override:txr_f');
});

it('X-P4: a null default skipped by allTaxRates still combines at zero percent', async () => {
  const { current, product } = await liveProvince([{ ...combined, rate: null }]);
  expect(current.allTaxRates?.map(({ id }) => id)).not.toContain('txr_by');
  expect(current.taxRatesPpm).toEqual({ default: 190000, 'override:txr_by+txr_food': 70000, 'override:txr_by+txr_cbook': 50000 });
  expect(product.getTaxClass!(food)).toBe('override:txr_by+txr_food');
});

it('X-P6: a missing resolved province key throws the hydration error', async () => {
  const { current } = await liveProvince([combined]);
  const product = hydrated({ ...current, taxRatesPpm: { default: 370000 } }).traits.product;
  expect(() => product.getTaxClass!(food)).toThrow('hydrateMedusaTaxOverrides');
});

it('X-P7: absent allTaxRates throws even when the map has only the default', async () => {
  const { current } = await liveProvince([provinceDefault]);
  const product = hydrated({ ...current, allTaxRates: undefined }).traits.product;
  expect(() => product.getTaxClass!(food)).toThrow('hydrateMedusaTaxOverrides');
});

function bookContext(id: string, rate: number): SyncContext {
  return {
    connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {},
    fetch: async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/admin/stores') return Response.json(fixture.stores);
      if (pathname === '/admin/regions') return Response.json(fixture.regions);
      if (pathname === '/admin/price-preferences') return Response.json(fixture.pricePreferences);
      if (pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
      if (pathname === '/admin/tax-regions') return Response.json({ tax_regions: [{ country_code: 'de', province_code: null, tax_rates: [
        { id, rate, rules: [{ reference: 'product', reference_id: book.id }] },
      ] }] });
      throw new Error(`Unexpected request: ${pathname}`);
    },
  };
}

it('X16: without adoption, a second storeSettings read rebuilds the index', async () => {
  const connector = createMedusaConnector();
  await connector.storeSettings!(bookContext('txr_b', 7), { country: 'de' });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
  await connector.storeSettings!(bookContext('txr_c', 5), { country: 'de' });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_c');
});

it('X17: after adoption, a later read leaves A’s key until adopting B moves it to B’s key', async () => {
  const connector = createMedusaConnector();
  connector.adoptStoreSettings!(settings);
  const settingsB = await connector.storeSettings!(bookContext('txr_c', 5), { country: 'de' });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
  connector.adoptStoreSettings!(settingsB);
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_c');
});

it('X18: after adoption, hydrateMedusaTaxOverrides(connector, other) rebuilds the index', () => {
  const connector = createMedusaConnector();
  connector.adoptStoreSettings!(standard);
  hydrateMedusaTaxOverrides(connector, settings);
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
});

it('X19: createMedusaAdminUserConnector() has adoptStoreSettings, and it drives that instance’s getTaxClass', () => {
  const connector = createMedusaAdminUserConnector();
  connector.adoptStoreSettings!(settings);
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
});

it('X20: a read after cached hydration leaves the index unchanged until adoption', async () => {
  const connector = createMedusaConnector();
  hydrateMedusaTaxOverrides(connector, settings);
  const settingsB = await connector.storeSettings!(bookContext('txr_c', 5), { country: 'de' });
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_b');
  connector.adoptStoreSettings!(settingsB);
  expect(connector.traits.product.getTaxClass!(book)).toBe('override:txr_c');
});

it('X-P8: combined labels use both names, percent for blanks, and 0% for missing parts', async () => {
  const { current } = await liveProvince([combined]);
  expect(medusaTaxClassLabels(current)).toEqual([
    { id: 'override:txr_by+txr_food', label: 'DE-BY VAT + Food' }, { id: 'override:txr_by+txr_cbook', label: 'DE-BY VAT + 5%' },
  ]);
  const missing = { ...current, allTaxRates: current.allTaxRates?.filter(({ id }) => id !== 'txr_by') };
  expect(medusaTaxClassLabels(missing)[0]?.label).toBe('0% + Food');
  expect(medusaTaxClassLabels({ ...current, allTaxRates: undefined })).toEqual([]);
});

it('X-P9: the admin-user connector hydrates the province from its own storeSettings', async () => {
  const { product } = await liveProvince([combined], createMedusaAdminUserConnector);
  expect(product.getTaxClass!(food)).toBe('override:txr_by+txr_food');
});
