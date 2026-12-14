import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, StoreSettingsError } from '@tallyui/core';
import type { SyncContext } from '@tallyui/core';

import { medusaStoreSettings } from './store-settings';
import { createMedusaConnector } from './index';
import fixture from './store-settings.fixture.json';

const context: SyncContext = { connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: { Authorization: 'Basic abc' } };

const ok = (body: unknown) => new Response(JSON.stringify(body));
const store = (default_region_id: string | null = null, id = 'store_1') => ok({ stores: [{ id, default_region_id }] });
const regions = (list: Array<{ id: string; name?: string; currency_code?: string; countries?: Array<{ iso_2: string }> }>) =>
  ok({ regions: list.map((r) => ({ name: 'Region', currency_code: 'eur', countries: [{ iso_2: 'de' }], ...r })) });
const pricePreferences = (list: Array<Record<string, unknown>> = []) => ok({ price_preferences: list });
const apiKeys = (
  list: Array<{ id: string; title?: string; token?: string; revoked_at?: string | null; sales_channels?: Array<{ id: string; name: string }> }>,
) => ok({ api_keys: list.map((k) => ({ title: 'Key', token: 'pk_x', revoked_at: null, ...k })) });
const taxRegions = (list: Array<Record<string, unknown>> = []) => ok({ tax_regions: list });

const emptyPage = () => ok({ tax_regions: [], count: 0, offset: 0, limit: 100 });

/**
 * Serves each read by its URL. The arguments are, in order, the four parallel reads and the
 * country's tax-regions read; `allPages` are the pages of the all-tax-regions read (#673), by
 * offset / 100, one empty page by default. Any other request rejects.
 */
function routeFetch(responses: Response[], allPages: Response[] = [emptyPage()], stockLocation?: Response, byCountry?: (country: string) => Response) {
  const [storesRes, regionsRes, pricePrefRes, apiKeysRes, countryTaxRegionsRes] = responses;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    const offset = url.searchParams.get('offset');
    if (stockLocation && url.pathname.startsWith('/admin/stock-locations/')) return stockLocation;
    const response =
      url.pathname === '/admin/tax-regions'
        ? offset !== null
          ? allPages[Number(offset) / 100]
          : byCountry ? byCountry(url.searchParams.get('country_code') ?? '') : countryTaxRegionsRes
        : { '/admin/stores': storesRes, '/admin/regions': regionsRes, '/admin/price-preferences': pricePrefRes, '/admin/api-keys': apiKeysRes }[url.pathname];
    if (!response) throw new Error(`Unexpected request: ${url}`);
    return response;
  });
}

function mockFetch(...responses: Response[]) {
  return routeFetch(responses);
}

const requestUrls = (spy: ReturnType<typeof routeFetch>) => spy.mock.calls.map(([input]) => String(input));

describe('medusaStoreSettings', () => {
  afterEach(() => vi.restoreAllMocks());

  it("the connector's storeSettings wraps medusaStoreSettings", () => {
    const { storeSettings } = createMedusaConnector();
    expect(typeof storeSettings).toBe('function');
    expect(storeSettings).not.toBe(medusaStoreSettings);
  });

  it('matches the recorded medusa-dev shape with no choice: choice_required, 7 countries and one channel', async () => {
    mockFetch(ok(fixture.stores), ok(fixture.regions), ok(fixture.pricePreferences), ok(fixture.apiKeys));

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      code: 'choice_required',
      choices: {
        countries: ['dk', 'fr', 'de', 'it', 'es', 'se', 'gb'],
        channels: [{ id: 'apk_01M35QW18NZZWSJGQ5XSPND3AJ', name: 'Default Sales Channel' }],
      },
    });
  });

  it("matches the recorded medusa-dev shape with { country: 'de' }", async () => {
    mockFetch(ok(fixture.stores), ok(fixture.regions), ok(fixture.pricePreferences), ok(fixture.apiKeys), ok(fixture.taxRegionsDe));

    await expect(medusaStoreSettings(context, { country: 'de' })).resolves.toEqual({
      currency: 'EUR',
      pricesIncludeTax: false,
      taxRatesPpm: { default: 0 },
      pricingContext: { region_id: 'reg_01M35QW1ACR84WNR3T0SVK6M1C', currency_code: 'eur', publishable_key: 'pk_test_fixture', tax_country: 'de' },
      allTaxRates: [],
    });
  });

  it('default_region_id wins over falling back to a single-region shortcut', async () => {
    mockFetch(
      store('reg_b'),
      regions([{ id: 'reg_a' }, { id: 'reg_b', currency_code: 'usd' }]),
      pricePreferences(),
      apiKeys([{ id: 'k1' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context, { country: 'de' })).resolves.toMatchObject({ currency: 'USD' });
  });

  it('a chosen country outside a single-country region gives choice_required, never the only country (money bug regression)', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]), pricePreferences(), apiKeys([{ id: 'k1' }]));

    await expect(medusaStoreSettings(context, { country: 'dk' })).rejects.toMatchObject({
      code: 'choice_required',
      message: "the chosen country isn't in this region; choose a country",
      choices: { countries: ['de'] },
    });
  });

  it('a single-country region with no country chosen still resolves ready', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a' }]), pricePreferences(), apiKeys([{ id: 'k1' }]), taxRegions());

    await expect(medusaStoreSettings(context)).resolves.toMatchObject({ currency: 'EUR' });
  });

  it('a chosen country matches the single region country case-insensitively', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a' }]), pricePreferences(), apiKeys([{ id: 'k1' }]), taxRegions());

    await expect(medusaStoreSettings(context, { country: 'DE' })).resolves.toMatchObject({ currency: 'EUR' });
  });

  it('a multi-country region with an unmatched country still gives choice_required', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }, { iso_2: 'fr' }] }]), pricePreferences(), apiKeys([{ id: 'k1' }]));

    await expect(medusaStoreSettings(context, { country: 'dk' })).rejects.toMatchObject({
      code: 'choice_required',
      choices: { countries: ['de', 'fr'] },
    });
  });

  it('two regions and no choice give choice_required with regions', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a', name: 'A' }, { id: 'reg_b', name: 'B' }]), pricePreferences(), apiKeys([{ id: 'k1' }]));

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      code: 'choice_required',
      choices: { regions: [{ id: 'reg_a', name: 'A' }, { id: 'reg_b', name: 'B' }] },
    });
  });

  it('a deleted chosen region gives choice_required, not failed', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a' }, { id: 'reg_b' }]), pricePreferences(), apiKeys([{ id: 'k1' }]));

    await expect(medusaStoreSettings(context, { region: 'reg_gone' })).rejects.toMatchObject({ code: 'choice_required' });
  });

  it('a region preference wins over a currency preference', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', currency_code: 'eur' }]),
      pricePreferences([
        { attribute: 'currency_code', value: 'eur', is_tax_inclusive: true },
        { attribute: 'region_id', value: 'reg_a', is_tax_inclusive: false },
      ]),
      apiKeys([{ id: 'k1' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context, { country: 'de' })).resolves.toMatchObject({ pricesIncludeTax: false });
  });

  it('a default rate of 8.375 gives 83750, and every value is an integer', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a' }]),
      pricePreferences(),
      apiKeys([{ id: 'k1' }]),
      taxRegions([{ country_code: 'de', province_code: null, tax_rates: [{ rate: 8.375, is_default: true }] }]),
    );

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 83750 });
    expect(Object.values(settings.taxRatesPpm).every(Number.isInteger)).toBe(true);
  });

  it('a default rate with a product rule stays the default and is also an override key', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a' }]),
      pricePreferences(),
      apiKeys([{ id: 'k1' }]),
      taxRegions([{ country_code: 'de', province_code: null, tax_rates: [{ id: 'txr_r', rate: 10, is_default: true, rules: [{ reference: 'product', reference_id: 'prod_1' }] }] }]),
    );

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 100000, 'override:txr_r': 100000 });
  });

  it('a default rate with only a customer_group rule stays the default without an override key', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a' }]),
      pricePreferences(),
      apiKeys([{ id: 'k1' }]),
      taxRegions([{ country_code: 'de', province_code: null, tax_rates: [{ id: 'txr_d', rate: 19, is_default: true, rules: [{ reference: 'customer_group', reference_id: 'cg_1' }] }] }]),
    );

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 190000 });
  });

  const overrideReads = () => [store(null), regions([{ id: 'reg_a' }]), pricePreferences(), apiKeys([{ id: 'k1' }])];
  const bookRate = { id: 'txr_b', rate: 7, rules: [{ reference: 'product', reference_id: 'prod_book' }] };

  it('S-O1: country product and product-type overrides follow the default in list order, not as custom-line classes', async () => {
    mockFetch(...overrideReads(), taxRegions([{ country_code: 'de', province_code: null, tax_rates: [
      { id: 'txr_de', rate: 19, is_default: true }, bookRate,
      { id: 'txr_f', rate: 5, rules: [{ reference: 'product_type', reference_id: 'ptyp_food' }] },
    ] }]));

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 190000, 'override:txr_b': 70000, 'override:txr_f': 50000 });
    expect(Object.keys(settings.taxRatesPpm)).toEqual(['default', 'override:txr_b', 'override:txr_f']);
    expect(settings.taxClasses).toBeUndefined();
  });

  it('S-O2: a null override rate is zero in both settings representations', async () => {
    const list = [{ country_code: 'de', province_code: null, tax_rates: [{ ...bookRate, rate: null }] }];
    routeFetch([...overrideReads(), taxRegions(list)], [taxRegions(list)]);
    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 0, 'override:txr_b': 0 });
    expect(settings.allTaxRates).toMatchObject([{ id: 'txr_b', rate: '0' }]);
  });

  it('S-O3: a rate with only a shipping-option rule gives no override key', async () => {
    mockFetch(...overrideReads(), taxRegions([{ country_code: 'de', province_code: null, tax_rates: [
      { id: 'txr_s', rate: 5, rules: [{ reference: 'shipping_option', reference_id: 'so_1' }] },
    ] }]));
    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 0 });
  });

  it('S-O4: a province product rule gives no override key', async () => {
    mockFetch(...overrideReads(), taxRegions([{ country_code: 'de', province_code: 'BY', tax_rates: [bookRate] }]));
    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 0 });
  });

  it('a province-level tax region is ignored', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a' }]),
      pricePreferences(),
      apiKeys([{ id: 'k1' }]),
      taxRegions([
        { country_code: 'de', province_code: 'BY', tax_rates: [{ rate: 99, is_default: true }] },
        { country_code: 'de', province_code: null, tax_rates: [] },
      ]),
    );

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual({ default: 0 });
  });

  it('two keys and no choice give choice_required with channels', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]),
      pricePreferences(),
      apiKeys([{ id: 'k1', title: 'One' }, { id: 'k2', title: 'Two' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      code: 'choice_required',
      choices: { channels: [{ id: 'k1', name: 'One' }, { id: 'k2', name: 'Two' }] },
    });
  });

  it('a key with two sales channels joins their names with ", "', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]),
      pricePreferences(),
      apiKeys([{ id: 'k1', sales_channels: [{ id: 'sc_a', name: 'A' }, { id: 'sc_b', name: 'B' }] }, { id: 'k2', title: 'Two' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      choices: { channels: [{ id: 'k1', name: 'A, B' }, { id: 'k2', name: 'Two' }] },
    });
  });

  it('a key with no sales channels falls back to its title', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]),
      pricePreferences(),
      apiKeys([{ id: 'k1', title: 'Fallback Title', sales_channels: [] }, { id: 'k2', title: 'Two' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      choices: { channels: [{ id: 'k1', name: 'Fallback Title' }, { id: 'k2', name: 'Two' }] },
    });
  });

  it('a key with a blank channel name falls back to its title', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]),
      pricePreferences(),
      apiKeys([{ id: 'k1', title: 'Fallback Title', sales_channels: [{ id: 'sc_a', name: '  ' }] }, { id: 'k2', title: 'Two' }]),
      taxRegions(),
    );

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      choices: { channels: [{ id: 'k1', name: 'Fallback Title' }, { id: 'k2', name: 'Two' }] },
    });
  });

  it('a revoked key is excluded, resolving to the only remaining one', async () => {
    mockFetch(
      store(null),
      regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]),
      pricePreferences(),
      apiKeys([{ id: 'k1', token: 'pk_revoked', revoked_at: '2026-01-01T00:00:00Z' }, { id: 'k2', token: 'pk_live' }]),
      taxRegions(),
    );

    const settings = await medusaStoreSettings(context);
    expect(settings.pricingContext?.publishable_key).toBe('pk_live');
  });

  it('no keys gives failed, with the exact message', async () => {
    mockFetch(store(null), regions([{ id: 'reg_a' }]), pricePreferences(), apiKeys([]), taxRegions());

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({
      code: 'failed',
      message: 'Medusa has no publishable API key; create one in the admin',
    });
  });

  it('a non-OK response gives failed', async () => {
    const failing = () => new Response(JSON.stringify({ message: 'nope' }), { status: 500 });
    mockFetch(failing(), failing(), failing(), failing());

    const error = await medusaStoreSettings(context).catch((e) => e);
    expect(error).toBeInstanceOf(StoreSettingsError);
    expect(error).toMatchObject({ code: 'failed' });
  });

  it('never leaks the publishable key token, in a choice_required or a failed error, or on the console', async () => {
    const consoleSpies = ['log', 'warn', 'error', 'info', 'debug'].map((m) => vi.spyOn(console, m as 'log'));
    const token = 'pk_super_secret_token';

    // choice_required: ambiguous country, one channel whose token must not leak.
    mockFetch(store(null), regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }, { iso_2: 'fr' }] }]), pricePreferences(), apiKeys([{ id: 'k1', token }]));
    const choiceError = await medusaStoreSettings(context).catch((e) => e);
    expect(choiceError).toBeInstanceOf(StoreSettingsError);
    expect(choiceError.message).not.toContain(token);
    expect(JSON.stringify(choiceError.choices)).not.toContain(token);

    // failed while the key is loaded: the tax-region request fails after the keys were read.
    const failing = new Response(JSON.stringify({ message: 'tax regions unavailable' }), { status: 500 });
    mockFetch(store(null), regions([{ id: 'reg_a', countries: [{ iso_2: 'de' }] }]), pricePreferences(), apiKeys([{ id: 'k1', token }]), failing);
    const failedError = await medusaStoreSettings(context).catch((e) => e);
    expect(failedError).toMatchObject({ code: 'failed' });
    expect(failedError).toBeInstanceOf(StoreSettingsError);
    expect(failedError.message).not.toContain(token);

    for (const spy of consoleSpies) {
      for (const call of spy.mock.calls) expect(call.join(' ')).not.toContain(token);
    }
  });
});

// #673: every tax region's rates, for an app's "View all tax rates" table. Display only.
describe('medusaStoreSettings allTaxRates', () => {
  afterEach(() => vi.restoreAllMocks());

  const fixtureReads = () => [ok(fixture.stores), ok(fixture.regions), ok(fixture.pricePreferences), ok(fixture.apiKeys), ok(fixture.taxRegionsDe)];
  const allFields = 'fields=id,country_code,province_code,parent_id,*tax_rates,*tax_rates.rules';

  it('T1: lists every region rate in order, with rules, the province as region, and no null rate', async () => {
    routeFetch(fixtureReads(), [ok(fixture.taxRegionsAll)]);

    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.allTaxRates).toStrictEqual([
      { id: 'txr_de_standard', name: 'Germany', rate: '19', location: { country: 'de' } },
      {
        id: 'txr_de_books', name: 'Books', rate: '7', location: { country: 'de' },
        rules: [{ reference: 'product_type', referenceId: 'ptyp_books' }],
      },
      { id: 'txr_de_by', name: 'Bavaria', rate: '2', location: { country: 'de', region: 'by' } },
      { id: 'txr_fr_standard', name: 'FR-STANDARD', rate: '20', location: { country: 'fr' } },
    ]);
  });

  it('T2: pages by offset until the count is reached, and no further', async () => {
    const region = (i: number) => ({ id: `txreg_${i}`, country_code: 'de', province_code: null, parent_id: null, tax_rates: [] });
    const page = (from: number, length: number) => ok({ tax_regions: Array.from({ length }, (_, i) => region(from + i)), count: 150, offset: from, limit: 100 });
    const spy = routeFetch(fixtureReads(), [page(0, 100), page(100, 50)]);

    await medusaStoreSettings(context, { country: 'de' });
    expect(requestUrls(spy).filter((url) => url.includes('offset='))).toEqual([
      `https://medusa.test/admin/tax-regions?limit=100&offset=0&${allFields}`,
      `https://medusa.test/admin/tax-regions?limit=100&offset=100&${allFields}`,
    ]);
  });

  it("T3: keeps what the cart reads byte-identical for the fixture with { country: 'de' }", async () => {
    routeFetch(fixtureReads(), [ok(fixture.taxRegionsAll)]);

    const { taxRatesPpm, pricesIncludeTax, currency, pricingContext } = await medusaStoreSettings(context, { country: 'de' });
    // Captured from 5c4468e8, before `allTaxRates` existed for Medusa.
    expect(JSON.stringify({ taxRatesPpm, pricesIncludeTax, currency, pricingContext })).toBe(
      '{"taxRatesPpm":{"default":0},"pricesIncludeTax":false,"currency":"EUR",'
      + '"pricingContext":{"region_id":"reg_01M35QW1ACR84WNR3T0SVK6M1C","currency_code":"eur","publishable_key":"pk_test_fixture","tax_country":"de"}}',
    );
  });

  it('T4: a choice_required path makes no all-tax-regions request', async () => {
    const spy = routeFetch([ok(fixture.stores), ok(fixture.regions), ok(fixture.pricePreferences), ok(fixture.apiKeys)], [ok(fixture.taxRegionsAll)]);

    await expect(medusaStoreSettings(context)).rejects.toMatchObject({ code: 'choice_required' });
    expect(requestUrls(spy).some((url) => url.includes('offset='))).toBe(false);
  });

  it('T5: a 401 on the all-tax-regions read rejects with ConnectorUnauthorizedError', async () => {
    routeFetch(fixtureReads(), [new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 })]);

    await expect(medusaStoreSettings(context, { country: 'de' })).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });

  it("the country's tax-regions read asks for country_code, limit=1000 and its fields (#1108)", async () => {
    const spy = routeFetch(fixtureReads(), [ok(fixture.taxRegionsAll)]);

    await medusaStoreSettings(context, { country: 'de' });
    expect(requestUrls(spy).filter((url) => url.includes('/admin/tax-regions') && !url.includes('offset='))).toEqual([
      'https://medusa.test/admin/tax-regions?country_code=de&limit=1000&fields=id,country_code,province_code,parent_id,*tax_rates,*tax_rates.rules',
    ]);
  });
});

describe('stock location tax settings', () => {
  afterEach(() => vi.restoreAllMocks());
  const de = { id: 'txreg_de', country_code: 'de', province_code: null, tax_rates: [
    { id: 'txr_de', rate: 19, is_default: true },
    { id: 'txr_food', rate: 7, rules: [{ reference: 'product_type', reference_id: 'ptyp_food' }] },
    { id: 'txr_cbook', rate: 5, rules: [{ reference: 'product', reference_id: 'prod_book' }] },
  ] };
  const by = { id: 'txr_by', is_default: true, rate: 18 };
  const address = { country_code: 'DE', province: 'DE-BY' };
  const countryPricing = { region_id: 'reg_1', currency_code: 'eur', publishable_key: 'pk_x', tax_country: 'de' };
  const countryRates = { default: 190000, 'override:txr_food': 70000, 'override:txr_cbook': 50000 };
  const provincePricing = { ...countryPricing, tax_country: 'de', tax_province: 'de-by', tax_province_default: 'txr_by', tax_country_default: 'txr_de', tax_combinable: '' };
  const locationOptions = { stockLocationId: 'sloc_1' };
  const locationUrl = 'https://medusa.test/admin/stock-locations/sloc_1?fields=id,*address';
  const read = () => medusaStoreSettings(context, { country: 'de' }, locationOptions);

  const chosenRegion = { id: 'reg_1', countries: [{ iso_2: 'de' }, { iso_2: 'fr' }] };
  const withDk = { ...chosenRegion, countries: [...chosenRegion.countries, { iso_2: 'dk' }] };
  function serve(locationResponse = ok({ stock_location: { address } }), rates: Record<string, unknown>[] = [by], parent = 'txreg_de', regionList: Parameters<typeof regions>[0] = [chosenRegion]) {
    const tax = [de, { id: 'txreg_by', country_code: 'de', province_code: 'de-by', parent_id: parent, tax_rates: rates },
      { id: 'txreg_dk', country_code: 'dk', province_code: null, tax_rates: [
        { id: 'txr_dk', rate: 25, is_default: true }, { id: 'txr_dkbook', rate: 8, rules: [{ reference: 'product', reference_id: 'prod_book' }] },
      ] },
      { id: 'txreg_x', country_code: 'dk', province_code: 'dk-x', parent_id: 'txreg_dk', tax_rates: [{ id: 'txr_x', rate: 2, is_default: true, is_combinable: true }] },
      { id: 'txreg_us', country_code: 'us', province_code: null, tax_rates: [{ id: 'txr_us', rate: 10, is_default: true }] },
    ];
    return routeFetch([store(chosenRegion.id), regions(regionList), pricePreferences(), apiKeys([{ id: 'apk_1' }])], [taxRegions(tax)], locationResponse,
      (country) => taxRegions(tax.filter((entry) => entry.country_code === country)));
  }

  it('S-P1: no stock location request or province keys without a location id', async () => {
    const spy = serve();
    const settings = await medusaStoreSettings(context, { country: 'de' });
    expect(settings.taxRatesPpm).toEqual(countryRates);
    expect(settings.pricingContext).toEqual(countryPricing);
    expect(requestUrls(spy).some((url) => new URL(url).pathname.startsWith('/admin/stock-locations/'))).toBe(false);
  });

  it.each([
    ['S-P2: null province', { address: { ...address, province: null } }],
    ['S-P2: empty province', { address: { ...address, province: '' } }],
    ['S-P3: no matching province region', { address: { ...address, province: 'DE-HE' } }],
    ['P-R8: province is not trimmed', { address: { ...address, province: ' de-by' } }],
  ])('%s keeps country settings', async (_name, stock_location) => {
    const spy = serve(ok({ stock_location }));
    const settings = await read();
    expect(settings.taxRatesPpm).toEqual(countryRates);
    expect(settings.pricingContext).toEqual(countryPricing);
    expect(requestUrls(spy).filter((url) => url.includes('/admin/stock-locations/'))).toEqual([locationUrl]);
  });

  it.each([
    ['S-P4: another country of the chosen region', 'DK', [withDk], { default: 250000, 'override:txr_dkbook': 80000 }],
    ['S-P14: another EUR region covers the location', 'US', [chosenRegion, { id: 'reg_us', currency_code: 'eur', countries: [{ iso_2: 'us' }] }], { default: 100000 }],
    ['S-P15: a covered location without a tax region', 'JP', [{ ...chosenRegion, countries: [...chosenRegion.countries, { iso_2: 'jp' }] }], { default: 0 }],
  ] satisfies [string, string, Parameters<typeof regions>[0], Record<string, number>][])('%s', async (_name, country, regionList, expected) => {
    const spy = serve(ok({ stock_location: { address: { country_code: country } } }), undefined, undefined, regionList);
    const settings = await read();
    expect(settings.taxRatesPpm).toEqual(expected);
    expect(settings.pricingContext).toEqual({ ...countryPricing, tax_country: country.toLowerCase() });
    const requests = requestUrls(spy).map((url) => new URL(url)).filter((url) => url.pathname === '/admin/tax-regions' && !url.searchParams.has('offset'));
    expect(requests.map((url) => url.searchParams.get('country_code'))).toEqual([country.toLowerCase()]);
  });

  it.each([{ address: null }, {}, { address: { province: 'DE-BY' } }])('S-P5: refuses a location without an address country (%j)', async (stock_location) => {
    const spy = serve(ok({ stock_location }));
    const result = read();
    await expect(result).rejects.toBeInstanceOf(StoreSettingsError);
    await expect(result).rejects.toMatchObject({ code: 'failed', message: "the till's stock location has no address with a country; set it in Medusa" });
    expect(requestUrls(spy).some((url) => url.includes('/admin/tax-regions'))).toBe(false);
  });

  it('S-P16: the DK province combines with DK country rates', async () => {
    serve(ok({ stock_location: { address: { country_code: 'DK', province: 'DK-X' } } }), undefined, undefined, [withDk]);
    const settings = await read();
    expect(settings.pricingContext).toEqual({ ...countryPricing, tax_country: 'dk', tax_province: 'dk-x', tax_province_default: 'txr_x', tax_country_default: 'txr_dk', tax_combinable: 'txr_x' });
    expect(settings.taxRatesPpm).toEqual({ default: 270000, 'override:txr_x+txr_dkbook': 100000 });
  });

  it('S-P17: a USD region covering the location cannot serve an EUR order', async () => {
    const spy = serve(ok({ stock_location: { address: { country_code: 'US' } } }), undefined, undefined,
      [chosenRegion, { id: 'reg_us', currency_code: 'usd', countries: [{ iso_2: 'us' }] }]);
    const result = read();
    await expect(result).rejects.toBeInstanceOf(StoreSettingsError);
    await expect(result).rejects.toMatchObject({ code: 'failed', message: "the till's stock location is in US, which no EUR region covers; Medusa refuses POS orders there" });
    expect(requestUrls(spy).some((url) => url.includes('/admin/tax-regions'))).toBe(false);
  });

  it.each([
    ['S-P6: uppercase province matches; its default outranks country rules', [by], 'txreg_de', {}, { default: 180000 }],
    ['S-P7: province book rule', [by, { id: 'txr_bybook', rate: 10, rules: [{ reference: 'product', reference_id: 'prod_book' }] }], 'txreg_de', {}, { default: 180000, 'override:txr_bybook': 100000 }],
    ['S-P8: province default combines with the best country rate', [{ ...by, is_combinable: true }], 'txreg_de', { tax_combinable: by.id }, { default: 370000, 'override:txr_by+txr_food': 250000, 'override:txr_by+txr_cbook': 230000 }],
    ['S-P9: wrong parent disables combination', [{ ...by, is_combinable: true }], 'other', {}, { default: 180000 }],
    ['S-P10: no province default', [], 'txreg_de', { tax_province_default: '' }, countryRates],
    ['S-P11: null province default', [{ ...by, rate: null }], 'txreg_de', {}, { default: 0 }],
  ] satisfies [string, Record<string, unknown>[], string, Record<string, string>, Record<string, number>][])('%s', async (_name, rates, parent, pricing, expected) => {
    serve(undefined, rates, parent);
    const settings = await read();
    expect(settings.taxRatesPpm).toEqual(expected);
    expect(settings.pricingContext).toEqual({ ...provincePricing, ...pricing });
  });

  it.each([401, 404])('S-P12: stock location HTTP %i', async (status) => {
    serve(new Response(null, { status }));
    const result = read();
    if (status === 401) await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    else {
      await expect(result).rejects.toBeInstanceOf(StoreSettingsError);
      await expect(result).rejects.toMatchObject({ code: 'failed' });
    }
  });

  it.each([undefined, { country: 'de' }])('S-P13: no location or tax request while a country or channel choice is required (%j)', async (choice) => {
    const spy = routeFetch([store(), regions([chosenRegion]), pricePreferences(), apiKeys(choice ? [{ id: 'k1' }, { id: 'k2' }] : [{ id: 'k1' }])]);
    await expect(medusaStoreSettings(context, choice, locationOptions)).rejects.toMatchObject({ code: 'choice_required' });
    expect(requestUrls(spy).some((url) => url.includes('/admin/stock-locations/'))).toBe(false);
    expect(requestUrls(spy).some((url) => url.includes('/admin/tax-regions'))).toBe(false);
  });
});
