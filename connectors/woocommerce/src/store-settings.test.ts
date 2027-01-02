import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, StoreSettingsError, formatMoney, type SyncContext } from '@tallyui/core';
import { wooStoreSettings, readWooCapabilities, wooPluginSupportsCoupons, wooOnOrderLinesLine, wooOnOrderLines20Line, WOO_ORDER_CREATE_VERSION, WOO_NOTE_ORDER_CREATE_VERSION,
  WOO_TAX_ADDRESS_ORDER_CREATE_VERSION, wooLedgerVersion, wooPluginSupportsStockDelta, WOO_PAYMENT_WITHOUT_SESSION_VERSIONS, WOO_PAYMENT_SESSION_VERSIONS } from './store-settings';
import { createWooCommerceConnector } from './index';
import stores from './__tests__/fixtures/taxes-1.10.20/stores.json';
import taxes from './__tests__/fixtures/taxes-1.10.20/taxes.json';
import classes from './__tests__/fixtures/taxes-1.10.20/tax-classes.json';
import pushedOrder from './__tests__/fixtures/taxes-1.10.20/push-orders-response.json';
import measured from '../scripts/payment-without-session.measured.json';
import sessionMeasured from '../scripts/payment-session.measured.json';

const context: SyncContext = {
  connectorId: 'woocommerce', baseUrl: 'https://settings.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer settings-token', 'X-WCPOS': '1' }, signal: new AbortController().signal,
};
const fetchMock = vi.fn<typeof fetch>();
let storesBody: unknown;
let taxesBody: unknown;
let classesBody: unknown;
let secondPage: unknown;
let statusBody: unknown;
let siteBody: unknown;

beforeEach(() => {
  storesBody = stores;
  taxesBody = taxes;
  classesBody = classes;
  secondPage = [];
  statusBody = { capabilities: ['order_create_v5'] };
  siteBody = { wcpos_version: '1.10.20' };
  fetchMock.mockReset().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/stores')) return Response.json(storesBody);
    if (url.pathname.endsWith('/status')) return Response.json(statusBody);
    if (url.pathname.endsWith('/site')) return Response.json(siteBody);
    if (url.pathname.endsWith('/taxes/classes')) return Response.json(classesBody);
    if (url.pathname.endsWith('/taxes')) return Response.json(url.searchParams.get('page') === '1' ? taxesBody : secondPage);
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('wooStoreSettings', () => {
  it('reads the captured settings and matched rates in WooCommerce order', async () => {
    const settings = await wooStoreSettings(context);
    expect(settings).toStrictEqual({
      currency: 'USD', pricesIncludeTax: false, taxRoundAtSubtotal: false, calcDiscountsSequentially: false, preventOverselling: false, shippingTaxClass: 'inherit',
      timezone: 'America/Los_Angeles',
      moneyFormat: { position: 'left', thousandSeparator: ',', decimalSeparator: '.', decimals: 2, symbol: '$' },
      taxClassSlugs: ['standard', 'reduced-rate', 'zero-rate'],
      taxClasses: [
        { slug: 'standard', name: 'Standard rate' },
        { slug: 'reduced-rate', name: 'Reduced rate' },
        { slug: 'zero-rate', name: 'Zero rate' },
      ],
      taxRatesPpm: { default: 106250, 'reduced-rate': 55000, 'zero-rate': 0 },
      taxRates: expect.any(Object),
      allTaxRates: expect.any(Array),
      taxBasedOn: 'base', baseTaxAddress: { country: 'US', state: 'CA', city: 'San Francisco', postcode: '94105' },
      taxRateTable: taxes,
    });
    expect(settings.taxRates!.standard.map((rate) => rate.id)).toEqual([1, 2, 4]);
    expect(settings.taxRates!['reduced-rate'].map((rate) => rate.id)).toEqual([3]);
    expect(settings.taxRates!['zero-rate'].map((rate) => rate.id)).toEqual([5]);
    expect(settings.taxRates!.standard[2]).toStrictEqual({
      id: 4, code: 'US-CA-COMPOUND TEST-3', label: 'Compound Test', rate: '2.0000',
      priority: 3, compound: true, shipping: false,
    });
  });

  it('reads a comma-decimal, right-symbol CAD store as WooCommerce prints it', async () => {
    storesBody = [{ ...stores[0], currency: 'cad', currency_pos: 'right_space', price_thousand_sep: '.', price_decimal_sep: ',', price_num_decimals: 2 }];
    const settings = await wooStoreSettings(context);
    expect(settings.moneyFormat).toStrictEqual({ position: 'right_space', thousandSeparator: '.', decimalSeparator: ',', decimals: 2, symbol: '$' });
    expect(formatMoney({ amount: 123456, currency: 'CAD' }, 'en-US', settings.moneyFormat)).toBe('1.234,56 $');
  });

  it('keeps an empty thousand separator and leaves out what it cannot read', async () => {
    storesBody = [{ ...stores[0], currency: 'XTS', currency_pos: 'middle', price_thousand_sep: '', price_decimal_sep: 7, price_num_decimals: '2' }];
    const settings = await wooStoreSettings(context);
    expect(settings.moneyFormat).toStrictEqual({ thousandSeparator: '' });
  });

  it('leaves moneyFormat out when no format field is readable', async () => {
    storesBody = [{ ...stores[0], currency: 'XTS', currency_pos: undefined, price_thousand_sep: undefined, price_decimal_sep: undefined, price_num_decimals: undefined }];
    const settings = await wooStoreSettings(context);
    expect('moneyFormat' in settings).toBe(false);
  });

  it('reads moneyFormat when the store does not calculate taxes', async () => {
    storesBody = [{ ...stores[0], calc_taxes: 'no' }];
    const settings = await wooStoreSettings(context);
    expect(settings.moneyFormat?.symbol).toBe('$');
  });

  it('reads prevent_overselling when the store turns it on', async () => {
    storesBody = [{ ...stores[0], prevent_overselling: true }];
    expect((await wooStoreSettings(context)).preventOverselling).toBe(true);
  });

  it.each([
    { woocommerce_calc_discounts_sequentially: 'yes', calc_discounts_sequentially: 'no' },
    { calc_discounts_sequentially: 'yes' },
  ])('reads sequential discounts from %j even without taxes', async (settings) => {
    storesBody = [{ ...stores[0], ...settings, calc_taxes: 'no' }];
    expect((await wooStoreSettings(context)).calcDiscountsSequentially).toBe(true);
  });

  it('uses the rate codes captured from WooCommerce for every fixture rate', async () => {
    const settings = await wooStoreSettings(context);
    const matched = Object.values(settings.taxRates!).flat();
    expect(matched).toHaveLength(taxes.length);
    for (const rate of matched) {
      expect(rate.code).toBe(pushedOrder.document.tax_lines.find((line) => line.rate_id === rate.id)!.rate_code);
    }
  });

  it('uses the base address when the tax address is absent', async () => {
    const expected = await wooStoreSettings(context);
    const { tax_address: _address, ...store } = stores[0];
    storesBody = [store];
    expect((await wooStoreSettings(context)).taxRates).toStrictEqual(expected.taxRates);
    storesBody = [{ ...store, store_postcode: '90001' }];
    expect((await wooStoreSettings(context)).taxRates!.standard.map((rate) => rate.id)).toEqual([1, 4]);
  });

  it('falls back when the tax address has no country', async () => {
    storesBody = [{ ...stores[0], tax_address: { country: '', postcode: '90001' } }];
    expect((await wooStoreSettings(context)).taxRates!.standard.map((rate) => rate.id)).toEqual([1, 2, 4]);
  });

  it('warns once and matches an empty address when neither address has a country', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storesBody = [{ ...stores[0], tax_address: {}, store_country: '' }];
    taxesBody = [...taxes, { ...taxes[0], id: 6, country: '', state: '', priority: 4 }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxRates!.standard.map((rate) => rate.id)).toEqual([6]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('empty address'));
  });

  it('reads classes but does not request rates when tax calculation is disabled', async () => {
    storesBody = [{ ...stores[0], calc_taxes: 'no' }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxRates).toStrictEqual({});
    expect(settings.taxRatesPpm).toStrictEqual({ default: 0 });
    expect(settings).not.toHaveProperty('allTaxRates');
    expect(settings.taxClassSlugs).toEqual(['standard', 'reduced-rate', 'zero-rate']);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${context.baseUrl}/stores`, `${context.baseUrl}/taxes/classes`,
    ]);
  });

  it('reads tax class display names when tax calculation is disabled', async () => {
    storesBody = [{ ...stores[0], calc_taxes: 'no' }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxClasses).toStrictEqual([
      { slug: 'standard', name: 'Standard rate' },
      { slug: 'reduced-rate', name: 'Reduced rate' },
      { slug: 'zero-rate', name: 'Zero rate' },
    ]);
  });

  it('uses the slug verbatim when a tax class name is missing or empty', async () => {
    classesBody = [
      { slug: 'standard', name: 'Standard rate' },
      { slug: 'luxury' },
      { slug: 'food', name: '' },
    ];
    const settings = await wooStoreSettings(context);
    expect(settings.taxClasses).toStrictEqual([
      { slug: 'standard', name: 'Standard rate' },
      { slug: 'luxury', name: 'luxury' },
      { slug: 'food', name: 'food' },
    ]);
    expect(settings.taxClassSlugs).toEqual(['standard', 'luxury', 'food']);
  });

  it('reads all 101 rates across exactly two pages', async () => {
    taxesBody = Array.from({ length: 100 }, (_, index) => ({ ...taxes[0], id: index + 1, priority: index + 1 }));
    secondPage = [{ ...taxes[0], id: 101, priority: 101 }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxRates!.standard.map((rate) => rate.id)).toEqual(Array.from({ length: 101 }, (_, index) => index + 1));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/taxes?')).map(([url]) => url)).toEqual([
      `${context.baseUrl}/taxes?per_page=100&page=1&orderby=order&order=asc`,
      `${context.baseUrl}/taxes?per_page=100&page=2&orderby=order&order=asc`,
    ]);
  });

  it('stops at the page 100 guard', async () => {
    taxesBody = Array.from({ length: 100 }, (_, index) => ({ ...taxes[0], id: index + 1, priority: index + 1 }));
    secondPage = taxesBody;
    await wooStoreSettings(context);
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/taxes?'));
    expect(calls).toHaveLength(100);
    expect(calls[99][0]).toBe(`${context.baseUrl}/taxes?per_page=100&page=100&orderby=order&order=asc`);
  });

  it('normalizes the empty class and missing location arrays and preserves the wire rate string', async () => {
    const { postcodes: _postcodes, cities: _cities, ...rate } = taxes[0];
    taxesBody = [{ ...rate, class: '', name: '', country: '', state: '' }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxRates!.standard).toStrictEqual([{
      id: 1, code: 'TAX-1', label: '', rate: '7.2500', priority: 1, compound: false, shipping: true,
    }]);
    expect(settings.taxRatesPpm).toStrictEqual({ default: 72500 });
  });

  // #669: every rate, with its location, for an app's "View all tax rates" table (v2 tax-rates/rate-table.tsx).
  const listedRates = [
    { ...taxes[1], postcodes: ['94105', '94107'], cities: ['SAN FRANCISCO', 'OAKLAND'] },
    { ...taxes[0], id: 6, country: '', state: '', name: 'Everywhere', rate: '1.0000', priority: 4 },
    taxes[3],
    taxes[2],
    { ...taxes[0], id: 7, country: 'GB', state: '', name: 'VAT', rate: '20.0000' },
  ];

  it('lists every rate with its location, matched by the tax address or not', async () => {
    taxesBody = listedRates;
    const settings = await wooStoreSettings(context);
    expect(settings.allTaxRates).toStrictEqual([
      {
        id: '2', name: 'SF District', rate: '1.3750', taxClass: 'standard', priority: 2, compound: false, shipping: true,
        location: { country: 'US', region: 'CA', postcodes: ['94105', '94107'], cities: ['SAN FRANCISCO', 'OAKLAND'] },
      },
      { id: '6', name: 'Everywhere', rate: '1.0000', taxClass: 'standard', priority: 4, compound: false, shipping: true, location: {} },
      {
        id: '4', name: 'Compound Test', rate: '2.0000', taxClass: 'standard', priority: 3, compound: true, shipping: false,
        location: { country: 'US', region: 'CA' },
      },
      {
        id: '3', name: 'CA Reduced', rate: '5.5000', taxClass: 'reduced-rate', priority: 1, compound: false, shipping: false,
        location: { country: 'US', region: 'CA' },
      },
      { id: '7', name: 'VAT', rate: '20.0000', taxClass: 'standard', priority: 1, compound: false, shipping: true, location: { country: 'GB' } },
    ]);
  });

  it('lists the empty class as standard and leaves missing location lists out', async () => {
    const { postcodes: _postcodes, cities: _cities, ...rate } = taxes[0];
    taxesBody = [{ ...rate, class: '' }];
    expect((await wooStoreSettings(context)).allTaxRates).toStrictEqual([
      { id: '1', name: 'CA State', rate: '7.2500', taxClass: 'standard', priority: 1, compound: false, shipping: true, location: { country: 'US', region: 'CA' } },
    ]);
  });

  // #673: `rules` is a Medusa field; WooCommerce has no rate rules, so its rows never carry the key.
  it('T6: lists no rate with a rules key', async () => {
    const { allTaxRates } = await wooStoreSettings(context);
    expect(allTaxRates!.length).toBeGreaterThan(0);
    for (const row of allTaxRates!) expect('rules' in row).toBe(false);
  });

  it('keeps the filtered rates the cart reads byte-identical', async () => {
    taxesBody = listedRates;
    const { taxRates, taxRatesPpm } = await wooStoreSettings(context);
    // Captured from origin/main f498b201, before `allTaxRates` existed.
    expect(JSON.stringify({ taxRates, taxRatesPpm })).toBe(
      '{"taxRates":{"standard":[{"id":2,"code":"US-CA-SF DISTRICT-2","label":"SF District","rate":"1.3750","priority":2,"compound":false,"shipping":true},'
      + '{"id":4,"code":"US-CA-COMPOUND TEST-3","label":"Compound Test","rate":"2.0000","priority":3,"compound":true,"shipping":false},'
      + '{"id":6,"code":"EVERYWHERE-4","label":"Everywhere","rate":"1.0000","priority":4,"compound":false,"shipping":true}],'
      + '"reduced-rate":[{"id":3,"code":"US-CA-CA REDUCED-1","label":"CA Reduced","rate":"5.5000","priority":1,"compound":false,"shipping":false}]},'
      + '"taxRatesPpm":{"default":43750,"reduced-rate":55000}}',
    );
  });

  // #722: with a base address, the whole rate table comes too, for re-taxing a sale on the customer's address (order.create 8).
  it.each([
    ['billing', 'billing'], ['shipping', 'shipping'], ['base', 'base'], ['bogus', 'base'], [undefined, 'base'],
  ] as const)('reads tax_based_on %s as %s when taxes are on', async (taxBasedOn, expected) => {
    const { tax_based_on: _basis, ...store } = stores[0];
    storesBody = [taxBasedOn === undefined ? store : { ...store, tax_based_on: taxBasedOn }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxBasedOn).toBe(expected);
    expect(settings.taxRateTable).toStrictEqual(taxes);
  });

  it('takes the base tax address from a tax address that has a country', async () => {
    storesBody = [{ ...stores[0], tax_address: { country: 'US', state: 'CA', postcode: '90001', city: 'Los Angeles' } }];
    const settings = await wooStoreSettings(context);
    expect(settings.baseTaxAddress).toStrictEqual({ country: 'US', state: 'CA', city: 'Los Angeles', postcode: '90001' });
    expect(settings.taxRates!.standard.map((rate) => rate.id)).toEqual([1, 4]);
    expect(settings.taxRateTable).toStrictEqual(taxes);
  });

  it('takes the base tax address from the store fields when the tax address is absent', async () => {
    const { tax_address: _address, ...store } = stores[0];
    storesBody = [store];
    expect((await wooStoreSettings(context)).baseTaxAddress).toStrictEqual({ country: 'US', state: 'CA', city: 'San Francisco', postcode: '94105' });
    storesBody = [{ ...store, store_postcode: '90001' }];
    const settings = await wooStoreSettings(context);
    expect(settings.baseTaxAddress).toStrictEqual({ country: 'US', state: 'CA', city: 'San Francisco', postcode: '90001' });
    expect(settings.taxRateTable).toStrictEqual(taxes);
  });

  it('turns a non-string base address field into an empty string', async () => {
    storesBody = [{ ...stores[0], tax_address: { country: 'US', state: 'CA', postcode: 94105, city: 'San Francisco' } }];
    const settings = await wooStoreSettings(context);
    expect(settings.baseTaxAddress).toStrictEqual({ country: 'US', state: 'CA', city: 'San Francisco', postcode: '' });
    expect(settings.taxRateTable).toStrictEqual(taxes);
  });

  it('leaves the base tax address out but still reads the basis when no address has a country', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    storesBody = [{ ...stores[0], tax_address: {}, store_country: '', tax_based_on: 'billing' }];
    const settings = await wooStoreSettings(context);
    expect(settings).not.toHaveProperty('baseTaxAddress');
    expect(settings.taxBasedOn).toBe('billing');
    expect(settings).not.toHaveProperty('taxRateTable');
  });

  it('fills the table with every page of rates, unfiltered, and leaves the missing location lists empty', async () => {
    const { postcodes: _postcodes, cities: _cities, ...bare } = taxes[0];
    taxesBody = Array.from({ length: 100 }, (_, index) => ({ ...taxes[1], id: 100 + index }));
    secondPage = [{ ...bare, id: 7, country: 'GB', state: '' }];
    const settings = await wooStoreSettings(context);
    expect(settings.taxRateTable).toHaveLength(101);
    expect(settings.taxRateTable![100]).toStrictEqual({ ...bare, id: 7, country: 'GB', state: '', postcodes: [], cities: [] });
  });

  it.each(['no', undefined])('reads neither the basis nor the base address when calc_taxes is %s', async (calcTaxes) => {
    storesBody = [{ ...stores[0], calc_taxes: calcTaxes, tax_based_on: 'billing' }];
    const settings = await wooStoreSettings(context);
    expect(settings).not.toHaveProperty('taxBasedOn');
    expect(settings).not.toHaveProperty('baseTaxAddress');
    expect(settings).not.toHaveProperty('taxRateTable');
  });

  it('uppercases currency, reads yes flags and omits a non-string shipping class', async () => {
    storesBody = [{ ...stores[0], currency: 'usd', prices_include_tax: 'yes', tax_round_at_subtotal: 'yes', shipping_tax_class: null }];
    const settings = await wooStoreSettings(context);
    expect(settings).toMatchObject({ currency: 'USD', pricesIncludeTax: true, taxRoundAtSubtotal: true });
    expect(settings).not.toHaveProperty('shippingTaxClass');
  });

  it('warns about a decimal count mismatch and changes only the display decimals', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const expected = await wooStoreSettings(context);
    expect(warn).not.toHaveBeenCalled();
    storesBody = [{ ...stores[0], price_num_decimals: 3 }];
    expect(await wooStoreSettings(context)).toStrictEqual({ ...expected, moneyFormat: { ...expected.moneyFormat, decimals: 3 } });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('the till rounds USD to 2 digits'));
  });

  it('sends GET with the context base URL, headers and signal for every endpoint', async () => {
    await wooStoreSettings(context);
    expect(fetchMock.mock.calls).toEqual([
      [`${context.baseUrl}/stores`, { method: 'GET', headers: context.headers, signal: context.signal }],
      [`${context.baseUrl}/taxes/classes`, { method: 'GET', headers: context.headers, signal: context.signal }],
      [`${context.baseUrl}/taxes?per_page=100&page=1&orderby=order&order=asc`, { method: 'GET', headers: context.headers, signal: context.signal }],
    ]);
  });

  it.each([
    ['stores', 401], ['stores', 403], ['classes', 401], ['classes', 403], ['taxes', 401], ['taxes', 403],
  ] as const)('propagates HTTP %s %i as an auth error', async (endpoint, status) => {
    if (endpoint !== 'stores') fetchMock.mockResolvedValueOnce(Response.json(stores));
    if (endpoint === 'taxes') fetchMock.mockResolvedValueOnce(Response.json(classes));
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    const result = wooStoreSettings(context);
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status });
  });

  it.each(['stores', 'classes', 'taxes'])('wraps HTTP 500 from %s as failed', async (endpoint) => {
    if (endpoint !== 'stores') fetchMock.mockResolvedValueOnce(Response.json(stores));
    if (endpoint === 'taxes') fetchMock.mockResolvedValueOnce(Response.json(classes));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const result = wooStoreSettings(context);
    await expect(result).rejects.toBeInstanceOf(StoreSettingsError);
    await expect(result).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('500') });
  });

  it.each(['stores', 'classes', 'taxes'])('rejects the wrong body shape for %s', async (endpoint) => {
    if (endpoint === 'stores') storesBody = [];
    if (endpoint === 'classes') classesBody = {};
    if (endpoint === 'taxes') taxesBody = {};
    await expect(wooStoreSettings(context)).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('array') });
  });

  it('wraps a network failure with its reason', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'));
    await expect(wooStoreSettings(context)).rejects.toMatchObject({ code: 'failed', message: 'Network unavailable' });
  });

  const siteReads = () => fetchMock.mock.calls.filter(([url]) => String(url) === `${context.baseUrl}/site`);
  const { timezone: _timezone, ...storeWithoutZone } = stores[0];

  it('Z1: takes the store zone over the site zone and makes no /site request', async () => {
    storesBody = [{ ...stores[0], timezone: 'Europe/Madrid' }];
    siteBody = { timezone_string: 'America/New_York' };
    expect((await wooStoreSettings(context)).timezone).toBe('Europe/Madrid');
    expect(siteReads()).toHaveLength(0);
  });

  it('Z2: takes the site zone when the store zone is empty, with one /site request', async () => {
    storesBody = [{ ...stores[0], timezone: '' }];
    siteBody = { timezone_string: 'Australia/Sydney', gmt_offset: '2' };
    expect((await wooStoreSettings(context)).timezone).toBe('Australia/Sydney');
    expect(siteReads()).toEqual([[`${context.baseUrl}/site`, { method: 'GET', headers: context.headers, signal: context.signal }]]);
  });

  it('Z3: takes the site offset when the store sends no zone and the site has no zone name', async () => {
    storesBody = [storeWithoutZone];
    siteBody = { timezone_string: '', gmt_offset: '5.5' };
    expect((await wooStoreSettings(context)).timezone).toBe('+05:30');
  });

  it('Z6: replaces an unusable store zone with the site zone, or leaves the field out', async () => {
    storesBody = [{ ...stores[0], timezone: 'Mars/Base' }];
    siteBody = { timezone_string: 'Europe/Paris' };
    expect((await wooStoreSettings(context)).timezone).toBe('Europe/Paris');
    siteBody = { timezone_string: 'Mars/Base' };
    expect(await wooStoreSettings(context)).not.toHaveProperty('timezone');
  });

  it.each(['HTTP 500', 'network', 'null'])('Z7: a failed /site read (%s) only leaves the zone out', async (failure) => {
    const { timezone: _zone, ...expected } = await wooStoreSettings(context);
    storesBody = [{ ...stores[0], timezone: '' }];
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (!String(input).endsWith('/site')) return answer(input, init);
      if (failure === 'network') throw new TypeError('Network unavailable');
      return failure === 'null' ? Response.json(null) : new Response(null, { status: 500 });
    });
    expect(await wooStoreSettings(context)).toStrictEqual(expected);
    expect(siteReads()).toHaveLength(1);
  });

  it.each(['no', 'yes'])('Z9: carries the zone when calc_taxes is %s', async (calc_taxes) => {
    storesBody = [{ ...stores[0], calc_taxes, timezone: 'Europe/Madrid' }];
    expect((await wooStoreSettings(context)).timezone).toBe('Europe/Madrid');
    storesBody = [{ ...stores[0], calc_taxes, timezone: '' }];
    siteBody = { timezone_string: 'Australia/Sydney' };
    expect((await wooStoreSettings(context)).timezone).toBe('Australia/Sydney');
  });
});

describe('readWooCapabilities', () => {
  it('reads the captured rounding flag and the supported order version with context requests', async () => {
    expect(WOO_ORDER_CREATE_VERSION).toBe(5);
    expect(WOO_NOTE_ORDER_CREATE_VERSION).toBe(7);
    expect(WOO_TAX_ADDRESS_ORDER_CREATE_VERSION).toBe(8);
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
    });
    expect(fetchMock.mock.calls).toEqual([
      [`${context.baseUrl}/stores`, { method: 'GET', headers: context.headers, signal: context.signal }],
      [`${context.baseUrl}/status`, { method: 'GET', headers: context.headers, signal: context.signal }],
      [`${context.baseUrl}/site`, { method: 'GET', headers: context.headers, signal: context.signal }],
    ]);
  });

  it.each([
    [{}, '1.8.99'], [{}, '1.10.20'], [{}, '2.0.4'], [{ capabilities: ['order_payments_list'] }, '2.0.7'],
    [{ capabilities: ['order_create_v5'] }, '2.0.11'],
  ])("T1 declares that the store copies a customer's tax ids with status %j on plugin %s (#3317)", async (status, wcpos_version) => {
    statusBody = status;
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ customerTaxIdsCopied: true });
  });

  it.each([
    [{ capabilities: [] }, false],
    [{ capabilities: ['order_payments_list'] }, true],
    [{ capabilities: ['products_id_fast_path'] }, false],
  ])('uses order version 3 without the v5 flag in %j', async (body, multiplePayments) => {
    statusBody = body;
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 3, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments,
      coupons: true, taxExempt: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
  });

  it.each([
    ['2.0.12', { capabilities: ['tender_correction'] }, true], ['unreadable', { capabilities: ['tender_correction'] }, true],
    ['2.0.12', { capabilities: ['order_payments_list'] }, false], ['2.0.12', {}, false], ['2.0.12', { capabilities: 'tender_correction' }, false],
  ])('TCC17 changing a payment method is declared only when the store lists it: plugin %s, status %j', async (wcpos_version, status, declared) => {
    statusBody = status;
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    if (declared) expect(caps).toHaveProperty('tenderCorrection', true);
    else expect(caps).not.toHaveProperty('tenderCorrection');
  });

  it.each([
    ['K1', '1.10.20', {}], ['K2', '2.0.5', {}], ['K2', '2.0.5', { capabilities: ['products_id_fast_path'] }],
    ['K2', '2.0.6', {}], ['K2', '2.0.6', { capabilities: ['products_id_fast_path'] }],
  ])('%s declares tax exemption without coupons for %s, status %j', async (_row, wcpos_version, status) => {
    statusBody = status;
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    expect(caps).toHaveProperty('taxExempt', true);
    expect(caps).not.toHaveProperty('taxExemptCoupons');
  });

  it.each(['2.0.4', '1.10.19', '1.10.20-beta.1', '2.1.0', 'unreadable'])('K3 omits tax exemption on %s', async wcpos_version => {
    statusBody = {};
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).not.toHaveProperty('taxExempt');
  });

  it('K3 omits tax exemption when /site answers 404', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(storesBody)).mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await readWooCapabilities(context)).not.toHaveProperty('taxExempt');
  });

  it('K4 omits tax exemption for inclusive prices', async () => {
    statusBody = {};
    storesBody = [{ ...stores[0], prices_include_tax: 'yes' }];
    expect(await readWooCapabilities(context)).not.toHaveProperty('taxExempt');
  });

  it('K5 omits tax exemption on the fork', async () => {
    statusBody = { capabilities: ['order_create_v5'] };
    expect(await readWooCapabilities(context)).not.toHaveProperty('taxExempt');
  });

  it('K6 omits tax exemption when /status answers 500', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(storesBody)).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await readWooCapabilities(context)).not.toHaveProperty('taxExempt');
  });

  it.each([
    {},
    { capabilities: 'order_create_v5' },
    { capabilities: { order_create_v5: true } },
    { order_create_v5: true },
  ])('uses order version 3 when the v5 capability list is missing in %j', async (body) => {
    siteBody = { wcpos_version: '1.10.19' };
    statusBody = body;
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 3, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
  });

  it('advertises v8 with an explicit v5 advertisement and the coupons gate', async () => {
    statusBody = { capabilities: ['order_create_v5'] };
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
    });
  });

  it('accepts an explicit v5 advertisement with payment lists', async () => {
    statusBody = { capabilities: ['order_create_v5', 'order_payments_list'] };
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: true,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(['1.10.19', '1.11.0'])('uses order version 3 without the flag regardless of site version %s, which only decides coupons', async (wcpos_version) => {
    statusBody = {};
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 3, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
    expect(fetchMock.mock.calls.map(([input]) => String(input)).some((url) => url.endsWith('/site'))).toBe(true);
  });

  it('reads subtotal rounding enabled', async () => {
    storesBody = [{ ...stores[0], tax_round_at_subtotal: 'yes' }];
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: true },
      multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
    });
  });

  it.each([
    [{ capabilities: ['order_payments_list'] }, true],
    [{}, false],
    [{ capabilities: ['products_id_fast_path'] }, false],
    [{ capabilities: 'order_payments_list' }, false],
  ])('reads the payment list advertisement from %j', async (body, multiplePayments) => {
    siteBody = { wcpos_version: '1.10.19' };
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(Response.json(body));
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 3, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
  });

  it.each(['HTTP 500', 'network', 'bad JSON'])('keeps capabilities without payment lists on status %s', async (failure) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores));
    if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'));
    else fetchMock.mockResolvedValueOnce(failure === 'HTTP 500'
      ? new Response(null, { status: 500 }) : new Response('invalid JSON'));
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 3, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
  });

  it.each(['1.9.0', '1.9', '1.9.0+build.5', '1.9.1', '1.10.0', '2.0', ' 1.10.20 '])('accepts coupons for site version %s', async (version) => {
    siteBody = { wcpos_version: version };
    expect(await readWooCapabilities(context)).toMatchObject({ coupons: true });
  });

  it.each([
    [['order_create_v5'], '1.9.0', 8, true],
    [['order_create_v5'], '1.8.99', 5, false],
    [[], '1.9.0', 3, true],
  ])('uses capabilities %j and site %s to advertise order version %i, coupons=%s', async (capabilities, wcpos_version, orderCreate, coupons) => {
    statusBody = { capabilities };
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate, coupons });
  });

  it.each(['1.8.11', '1.8.8', '1.9.0-beta.1', '1.9.0-rc.2', '0.9.9', '', 'v1.10.0', '1.x', 'latest'])('rejects coupons for site version %s', async (version) => {
    siteBody = { wcpos_version: version };
    expect(await readWooCapabilities(context)).toMatchObject({ coupons: false });
  });

  it.each([{}, { wcpos_version: 190 }, { wcpos_version: null }, [], null].map((body) => [body]))('rejects coupons for site body %j', async (body) => {
    siteBody = body;
    expect(await readWooCapabilities(context)).toMatchObject({ coupons: false });
  });

  it('rejects coupons and cash rounding when site answers 404 without changing the other capabilities', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(stores))
      .mockResolvedValueOnce(Response.json(statusBody))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 5, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      multiplePayments: false, coupons: false, lineTax: { none: true, classes: true }, customerTaxIdsCopied: true,
    });
  });

  it.each([404, 500, 503])('rejects coupons when site answers HTTP %i even with a supported version', async (status) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores))
      .mockResolvedValueOnce(Response.json(statusBody))
      .mockResolvedValueOnce(Response.json({ wcpos_version: '1.10.20' }, { status }));
    expect(await readWooCapabilities(context)).toMatchObject({ coupons: false });
  });

  it.each([401, 403])('resolves with coupons rejected when site answers HTTP %i', async (status) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores))
      .mockResolvedValueOnce(Response.json(statusBody))
      .mockResolvedValueOnce(new Response(null, { status }));
    await expect(readWooCapabilities(context)).resolves.toMatchObject({ coupons: false });
  });

  it('resolves with coupons rejected when the site fetch throws', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(stores))
      .mockResolvedValueOnce(Response.json(statusBody))
      .mockRejectedValueOnce(new TypeError('network'));
    await expect(readWooCapabilities(context)).resolves.toMatchObject({ coupons: false });
  });

  it('rejects coupons when site answers non-JSON', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(stores))
      .mockResolvedValueOnce(Response.json(statusBody))
      .mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    expect(await readWooCapabilities(context)).toMatchObject({ coupons: false });
  });

  it.each([401, 403])('propagates status HTTP %i as an auth error', async (status) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(new Response(null, { status }));
    const result = readWooCapabilities(context);
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status });
  });

  it.each([401, 403])('propagates HTTP %i as an auth error', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    const result = readWooCapabilities(context);
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status });
  });

  it('returns undefined for HTTP 500', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await readWooCapabilities(context)).toBeUndefined();
    expect(fetchMock.mock.calls.map(([input]) => String(input))).not.toContain(`${context.baseUrl}/site`);
  });

  it('returns undefined for a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'));
    expect(await readWooCapabilities(context)).toBeUndefined();
  });

  it.each([[], {}, null, [null], ['store'], [[]]].map((body) => [body]))('returns undefined for a malformed body (%j)', async (body) => {
    storesBody = body;
    expect(await readWooCapabilities(context)).toBeUndefined();
  });

  it('returns undefined for invalid JSON', async () => {
    fetchMock.mockResolvedValueOnce(new Response('invalid JSON'));
    expect(await readWooCapabilities(context)).toBeUndefined();
  });

  it.each([
    ['20.00', 'USD', 2000],
    ['0', 'USD', 0],
    ['20.005', 'USD', 2000],
    ['5', 'JPY', 5],
  ])('T5: reads variance_threshold %j in %s as registerApproval %i, truncated', async (variance_threshold, currency, thresholdMinor) => {
    storesBody = [{ ...stores[0], currency, variance_threshold }];
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
      registerApproval: { thresholdMinor },
    });
  });

  it.each([[''], [undefined], ['abc']])('T5: leaves registerApproval out for variance_threshold %j', async (variance_threshold) => {
    storesBody = [{ ...stores[0], variance_threshold }];
    expect(await readWooCapabilities(context)).not.toHaveProperty('registerApproval');
  });

  // Woo 16: stock WCPOS 1.10.20+ sends no capabilities array; its version is the fallback, capped at 7.
  it.each(['1.10.20', '1.10.27'])('G1: takes order version 7 and coupons from stock site version %s with no capabilities key', async (wcpos_version) => {
    statusBody = {};
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 7, coupons: true });
  });

  it.each([
    { wcpos_version: '1.10.19' }, { wcpos_version: '1.10.0' }, { wcpos_version: '1.10.20-beta.1' }, { wcpos_version: '1.10.21-beta.1' },
    { wcpos_version: '1.11.0' }, {}, { wcpos_version: 'latest' },
  ])('G2: uses order version 3 with no capabilities key and site %j', async (body) => {
    statusBody = {};
    siteBody = body;
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3 });
  });

  it.each([
    [['order_create_v5'], '1.10.20', 8], [['order_create_v5'], '1.10.19', 8], [['order_create_v5'], '2.0.4', 8],
    [['order_create_v5'], '1.8.99', 5], [['products_id_fast_path'], '2.0.4', 6], [[], '1.10.20', 3],
  ])('G3: lets the capabilities %j decide over site version %s, giving %i', async (capabilities, wcpos_version, orderCreate) => {
    statusBody = { capabilities };
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate });
  });

  it('G4: keeps order version 3 when status answers HTTP 500 on a 1.10.20 site', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3, coupons: true });
  });

  it.each(['HTTP 500', 'network'])('G4: keeps order version 3 when site fails (%s) with no capabilities key', async (failure) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(Response.json({}));
    if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('network'));
    else fetchMock.mockResolvedValueOnce(Response.json({ wcpos_version: '1.10.20' }, { status: 500 }));
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3, coupons: false });
  });

  // Woo 16b: stock WCPOS 2.0.4+ (2.0 line) sends ['products_id_fast_path'] or no array; its version is the fallback.
  // Coupons-off cases are not tested: only the /site version gates coupons (1.9.0+), so a 2.0.4 store always has them.
  it.each([
    [['products_id_fast_path'], '2.0.9', 14], [['products_id_fast_path'], '2.0.10', 14], [undefined, '2.0.10', 14],
    [undefined, '2.0.4', 6], [['order_create_v5'], '2.0.4', 8],
    [['products_id_fast_path'], '2.0.6', 6], [['products_id_fast_path'], '2.0.7', 14],
    [undefined, '2.0.7', 14], [['order_create_v5'], '2.0.7', 8],
  ])('H1/H3: with capabilities %j, stock site version %s gives order version %i', async (capabilities, wcpos_version, orderCreate) => {
    statusBody = capabilities === undefined ? {} : { capabilities };
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate, coupons: true });
  });

  it.each([
    [['products_id_fast_path'], '2.0.7', 14],
    [undefined, '2.0.10', 14],
    [['products_id_fast_path'], '2.0.4', 6],
    [['order_create_v5'], '2.0.7', 8],
  ])('H4: an inclusive-price store with capabilities %j on stock %s gives order version %i (#1667)', async (capabilities, wcpos_version, orderCreate) => {
    storesBody = [{ ...stores[0], prices_include_tax: 'yes' }];
    statusBody = capabilities === undefined ? {} : { capabilities };
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate });
  });

  it('H4: an exclusive-price store on stock 2.0.7 gives order version 14 (#1667)', async () => {
    storesBody = [{ ...stores[0], prices_include_tax: 'no' }];
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version: '2.0.7' };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 14 });
  });

  // ADR-099 d2/d7: customLineFacts only at cap 14; the fixtures are the H/G rows above.
  it.each([
    ['failed status', 3, undefined, undefined, '2.0.7', 'no'],
    ['fork on 1.8.99', 5, ['order_create_v5'], undefined, '1.8.99', 'no'],
    ['stock 1.10.x', 7, undefined, {}, '1.10.20', 'no'],
    ['inclusive stock 2.0.6', 6, undefined, {}, '2.0.6', 'yes'],
    ['fork on 2.0.7', 8, ['order_create_v5'], undefined, '2.0.7', 'no'],
  ] as const)('H6: no customLineFacts below cap 14 (fork 5/8, 1.10.x 7, stock 2.0.4-2.0.6 6): %s gives %i', async (_name, orderCreate, capabilities, status, wcpos_version, prices_include_tax) => {
    storesBody = [{ ...stores[0], prices_include_tax }];
    if (orderCreate === 3) fetchMock.mockResolvedValueOnce(Response.json(storesBody)).mockResolvedValueOnce(new Response(null, { status: 500 }));
    statusBody = status ?? { capabilities };
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate });
    expect(caps).not.toHaveProperty('customLineFacts');
  });

  it.each(['no', 'yes'])('H7: a stock 2.0.7+ store with prices_include_tax %s gives order version 14 and customLineFacts virtual and downloadable', async (prices_include_tax) => {
    storesBody = [{ ...stores[0], prices_include_tax }];
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version: '2.0.7' };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate: 14 });
    expect(caps?.customLineFacts).toStrictEqual({ virtual: true, downloadable: true });
  });

  it.each([
    ['2.0.7', { capabilities: ['products_id_fast_path'] }],
    ['2.0.10', {}],
  ] as const)('D1: a stock %s store with decimal_qty on declares order version 16 and decimalQuantity 1', async (wcpos_version, status) => {
    storesBody = [{ ...stores[0], decimal_qty: true }];
    statusBody = status;
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 16, decimalQuantity: 1 });
  });

  it.each([false, undefined, 'yes'])('D2: a stock 2.0.7 store with decimal_qty %j declares no decimalQuantity', async (decimal_qty) => {
    if (decimal_qty !== undefined) storesBody = [{ ...stores[0], decimal_qty }];
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version: '2.0.7' };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate: 14 });
    expect(caps).not.toHaveProperty('decimalQuantity');
  });

  it.each([
    ['stock 2.0.6', 6, {}, '2.0.6'],
    ['stock 1.10.20', 7, {}, '1.10.20'],
    ['fork on 2.0.7', 8, { capabilities: ['order_create_v5'] }, '2.0.7'],
    ['failed /status on 2.0.7', 3, undefined, '2.0.7'],
  ] as const)('D3: %s with decimal_qty on declares no decimalQuantity', async (_name, orderCreate, status, wcpos_version) => {
    storesBody = [{ ...stores[0], decimal_qty: true }];
    if (status === undefined) fetchMock.mockResolvedValueOnce(Response.json(storesBody)).mockResolvedValueOnce(new Response(null, { status: 500 }));
    else statusBody = status;
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate });
    expect(caps).not.toHaveProperty('decimalQuantity');
  });

  it('D4: a stock 2.0.7 store with decimal_qty on still declares customLineFacts', async () => {
    storesBody = [{ ...stores[0], decimal_qty: true }];
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version: '2.0.7' };
    expect((await readWooCapabilities(context))?.customLineFacts).toEqual({ virtual: true, downloadable: true });
  });

  // Desk ruling, 3 Dec 2026: no exemption-reason capability on Woo. Every stock 2.0.7 exclusive store declares taxExempt,
  // so the off row is the inclusive store (K4).
  it.each([
    ['on', 'no', 14], ['off', 'yes', 14],
  ])('H5: stock 2.0.7 with tax exemption %s declares no taxExemptReason (prices_include_tax %s, order version %i)', async (exempt, prices_include_tax, orderCreate) => {
    storesBody = [{ ...stores[0], prices_include_tax }];
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version: '2.0.7' };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate });
    if (exempt === 'on') expect(caps).toHaveProperty('taxExempt', true);
    else expect(caps).not.toHaveProperty('taxExempt');
    expect(caps).not.toHaveProperty('taxExemptReason');
  });

  it.each([
    { wcpos_version: '2.0.3' }, { wcpos_version: '2.0.0' }, { wcpos_version: '2.0.4-beta.1' }, { wcpos_version: '2.0.5-beta.1' },
    { wcpos_version: '2.1.0' }, { wcpos_version: '3.0.0' }, { wcpos_version: 'x' }, {},
  ])('H2: uses order version 3 with capabilities [products_id_fast_path] and site %j', async (body) => {
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = body;
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3 });
  });

  it.each([
    ['2.0.6', false], ['2.0.7-beta.1', false], ['1.10.20', false], ['2.0.7', true], ['2.0.11', true],
  ])('declares orderPay only from WCPOS 2.0.7: %s', async (wcpos_version, has) => {
    siteBody = { wcpos_version };
    const capabilities = await readWooCapabilities(context);
    if (has) expect(capabilities).toHaveProperty('orderPay', true);
    else expect(capabilities).not.toHaveProperty('orderPay');
  });

  it.each(['2.0.7-beta.1', '2.0.7+build.1'])('keeps order version 3 for site version %s', async (wcpos_version) => {
    statusBody = { capabilities: ['products_id_fast_path'] };
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3 });
  });

  it('H5: keeps order version 3 when status answers HTTP 500 on a 2.0.4 site', async () => {
    siteBody = { wcpos_version: '2.0.4' };
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3, coupons: true });
  });

  it('H5: keeps order version 3 when site answers HTTP 500 with capabilities [products_id_fast_path]', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(Response.json({ capabilities: ['products_id_fast_path'] }))
      .mockResolvedValueOnce(Response.json({ wcpos_version: '2.0.4' }, { status: 500 }));
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3, coupons: false });
  });

  it.each([
    ['2.0.4', true], ['2.0.9', true], [' 2.0.4 ', true], ['2.0.3', false], ['2.0.4-beta.1', false], ['2.0.4+build.1', false],
    ['2.1.0', false], ['3.0.0', false], ['1.10.20', false], ['2.0', false], [undefined, false],
  ])('wooOnOrderLines20Line(%j) is %s', (version, expected) => {
    expect(wooOnOrderLines20Line(version)).toBe(expected);
  });

  it.each([
    ['1.10.20', true], ['1.10.99', true], [' 1.10.20 ', true], ['1.10.19', false], ['1.10.20+build.1', false],
    ['1.10.21-rc.1', false], ['1.10', false], ['1.11.0', false], [undefined, false],
  ])('wooOnOrderLinesLine(%j) is %s', (version, expected) => {
    expect(wooOnOrderLinesLine(version)).toBe(expected);
  });

  it('wires both readers into the connector', () => {
    const connector = createWooCommerceConnector();
    expect(connector.storeSettings).toBe(wooStoreSettings);
    expect(connector.capabilities).toBe(readWooCapabilities);
  });

  // Woo 23: WCPOS 2.0.4's per-store register_sessions setting (Abstracts/Store.php:76,179).
  it('T9, N1: reads register_sessions true as register 5 without take over from the one /stores read', async () => {
    storesBody = [{ ...stores[0], register_sessions: true }];
    expect(await readWooCapabilities(context)).toStrictEqual({
      orderCreate: 8, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false }, multiplePayments: false,
      coupons: true,
      lineTax: { none: true, classes: true }, customerTaxIdsCopied: true, cashRounding: true,
      register: 5, registerTakeOver: false,
    });
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/stores'))).toHaveLength(1);
  });

  it.each([[false], ['yes'], [undefined]])('T9, N2: leaves register and registerTakeOver out for register_sessions %j', async (register_sessions) => {
    storesBody = [{ ...stores[0], register_sessions }];
    const capabilities = await readWooCapabilities(context);
    expect(capabilities).toHaveProperty('orderCreate');
    expect(capabilities).not.toHaveProperty('register');
    expect(capabilities).not.toHaveProperty('registerTakeOver');
  });

  // ADR-094 PR B: only the fork's order_create_v5 store was proven to take a tax-none Rounding fee line (22 Nov fork proofs).
  it.each([
    [['order_create_v5'], 8],
    [['order_create_v5', 'order_payments_list'], 8],
  ])('W1: declares cashRounding for capabilities %j (with coupons, order version %i)', async (capabilities, orderCreate) => {
    statusBody = { capabilities };
    siteBody = { wcpos_version: '1.10.20' };
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate, coupons: true, cashRounding: true });
  });

  it('W1: declares cashRounding on the fork without the coupons gate', async () => {
    statusBody = { capabilities: ['order_create_v5'] };
    siteBody = { wcpos_version: '1.8.99' };
    expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 5, coupons: false, cashRounding: true });
  });

  it.each([
    ['stock 1.10.20 with no array', {}, '1.10.20'],
    ['stock 1.10.27 with no array', {}, '1.10.27'],
    ['stock 2.0.4 with no array', {}, '2.0.4'],
    ['stock 2.0.4 with an array', { capabilities: ['products_id_fast_path'] }, '2.0.4'],
    ['an array without order_create_v5', { capabilities: ['order_payments_list'] }, '1.10.20'],
    ['an empty array', { capabilities: [] }, '1.10.20'],
  ])('W2: leaves cashRounding out for %s', async (_name, body, wcpos_version) => {
    statusBody = body;
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    expect(caps).toBeDefined();
    expect('cashRounding' in caps!).toBe(false);
  });

  it.each(['2.0.4', '2.0.0', '2.1.0-beta.1', ' 3.0 '])('W2: leaves cashRounding out on a fork store reporting WCPOS %j (a ledger store; the transport refuses cashRoundings there)', async (wcpos_version) => {
    statusBody = { capabilities: ['order_create_v5'] };
    siteBody = { wcpos_version };
    const caps = await readWooCapabilities(context);
    expect(caps).toBeDefined();
    expect('cashRounding' in caps!).toBe(false);
  });

  it('W2: declares cashRounding on a fork store reporting WCPOS 1.11.0', async () => {
    statusBody = { capabilities: ['order_create_v5'] };
    siteBody = { wcpos_version: '1.11.0' };
    expect(await readWooCapabilities(context)).toMatchObject({ cashRounding: true });
  });

  it.each([[{}], [{ wcpos_version: 'garbage' }], [{ wcpos_version: '' }], [{ wcpos_version: 2 }], [null]])('W2: leaves cashRounding out on a fork store whose /site version cannot be read (%j): fail closed', async (body) => {
    statusBody = { capabilities: ['order_create_v5'] };
    siteBody = body;
    const caps = await readWooCapabilities(context);
    expect(caps).toBeDefined();
    expect('cashRounding' in caps!).toBe(false);
  });

  it.each(['HTTP 500', 'network'])('W2: leaves cashRounding out when /status fails (%s)', async (failure) => {
    fetchMock.mockResolvedValueOnce(Response.json(stores));
    if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('network'));
    else fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const caps = await readWooCapabilities(context);
    expect(caps).toMatchObject({ orderCreate: 3 });
    expect('cashRounding' in caps!).toBe(false);
  });

  describe('multiplePayments and the payment ledger (#3500)', () => {
    // What the released plugin 2.0.11 answers on /status.
    const released = { capabilities: ['products_id_fast_path', 'order_cashier_reassignment', 'order_sale_day_correction', 'tender_correction'] };

    it('D1 a 2.0.11 store without the list word takes several payments', async () => {
      statusBody = released;
      siteBody = { wcpos_version: '2.0.11' };
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: true });
    });

    it.each(['HTTP 500', 'network', 'bad JSON'])('D2 a 2.0.11 store whose status failed (%s) takes several payments', async (failure) => {
      siteBody = { wcpos_version: '2.0.11' };
      fetchMock.mockResolvedValueOnce(Response.json(stores));
      if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'));
      else fetchMock.mockResolvedValueOnce(failure === 'HTTP 500' ? new Response(null, { status: 500 }) : new Response('invalid JSON'));
      expect(await readWooCapabilities(context)).toMatchObject({ orderCreate: 3, multiplePayments: true });
    });

    it.each([[{}], [released]])('D3 a 1.10.20 store without the list word takes one payment (status %j)', async (body) => {
      statusBody = body;
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: false });
    });

    it('D4 a 1.10.20 store with the list word takes several payments', async () => {
      statusBody = { capabilities: ['order_payments_list'] };
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: true });
    });

    it.each(['HTTP 500', 'network'])('D5 a failed site read (%s) without the list word declares one payment', async (failure) => {
      fetchMock.mockResolvedValueOnce(Response.json(stores)).mockResolvedValueOnce(Response.json(released));
      if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'));
      else fetchMock.mockResolvedValueOnce(Response.json({ wcpos_version: '2.0.11' }, { status: 500 }));
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: false });
    });

    it.each([[{}], [{ wcpos_version: 'garbage' }], [{ wcpos_version: 2 }]])('D5 an unreadable version %j without the list word declares one payment', async (body) => {
      statusBody = released;
      siteBody = body;
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: false });
    });

    it.each([
      ['2.0.11', 'USD', 0, [], false], ['2.0.11', 'USD', 0, ['order_payments_list'], false], ['2.0.11', 'USD', 1, [], false],
      ['2.0.11', 'USD', 2, [], true], ['2.0.11', 'USD', 3, [], true], ['2.0.11', 'USD', undefined, [], true], ['2.0.11', 'USD', '0', [], true],
      ['2.0.11', 'JPY', 0, [], true], ['2.0.11', 'KWD', 2, [], false], ['2.0.11', undefined, 2, [], true],
      ['1.10.20', 'USD', 0, ['order_payments_list'], true],
    ])('D6 a %s store in %s at %j decimals (capabilities %j) declares %s', async (version, currency, price_num_decimals, capabilities, expected) => {
      storesBody = [{ ...stores[0], currency, price_num_decimals }];
      statusBody = { capabilities };
      siteBody = { wcpos_version: version };
      expect(await readWooCapabilities(context)).toMatchObject({ multiplePayments: expected });
    });
  });
});

describe('wooLedgerVersion', () => {
  it.each([
    ['2.0.4', true], ['2.0', true], [' 2.0.4 ', true], ['2.1.0-beta.1', true], ['2.0.4+b7', true], ['10.0.0', true],
    ['1.11.0', false], ['1.10.20', false], ['0.9', false],
    ['2', undefined], ['v2.0.4', undefined], ['', undefined], [200, undefined], [null, undefined], [undefined, undefined],
  ])('%j gives %s', (input, expected) => {
    expect(wooLedgerVersion(input)).toBe(expected);
  });
});

describe('wooPluginSupportsCoupons', () => {
  it.each([
    ['1.9.0', true], ['1.9.0-beta.1', false], ['1.8.99', false],
    ['10.0.0', true], [undefined, false], [190, false],
  ])('%s gives %s', (version, supported) => {
    expect(wooPluginSupportsCoupons(version)).toBe(supported);
  });
});

describe('wooPluginSupportsStockDelta', () => {
  it.each([
    ['2.0.7', false], ['2.0.8-beta.1', false], ['2.0.8', true], ['2.0.11', true], [undefined, false],
  ])('%s gives %s', (version, supported) => {
    expect(wooPluginSupportsStockDelta(version)).toBe(supported);
  });
});

describe('paymentWithoutSession (ADR-107)', () => {
  const figures = ['expectedCash', 'sales', 'runningRise'] as const;
  /** The versions with no measured row, or with a figure that is not the same at the till and the store. */
  const unproven = (versions: readonly unknown[], rows: readonly Pick<(typeof measured)[number], 'version' | 'till' | 'store'>[] = measured) => versions.filter((version) => {
    const own = rows.filter((row) => row.version === version);
    return own.length === 0 || own.some(({ till, store }) => figures.some((figure) => !till[figure] || till[figure] !== store[figure]));
  });

  it.each(['2.0.12', '2.1.0-beta.1', '2.0.11', '2.0.13', '2.1.0-beta.2', '2.1.0', 'garbage', undefined, 212])('PW59: is not given for %s', async (wcpos_version) => {
    siteBody = { wcpos_version };
    expect(await readWooCapabilities(context)).not.toHaveProperty('paymentWithoutSession');
  });
  it('PW60: every version in the list has a measured row whose three figures agree', () => {
    expect(unproven(WOO_PAYMENT_WITHOUT_SESSION_VERSIONS)).toEqual([]);
  });
  it('PW61: a version with a figure that differs, or with no row, is unproven; one whose figures agree is not', () => {
    expect(unproven(['2.0.12', '9.9.9'])).toEqual(['2.0.12', '9.9.9']);
    const same = { expectedCash: '107.00', sales: '12.00', runningRise: '12.00' };
    const row = { version: '9.9.9', measured: '2026-12-30', till: same, store: same };
    expect(unproven(['9.9.9'], [row])).toEqual([]);
    for (const figure of figures) expect(unproven(['9.9.9'], [{ ...row, store: { ...same, [figure]: '7.00' } }])).toEqual(['9.9.9']);
  });
});

describe('paymentSession (#3664)', () => {
  type Figures = { expectedCash: string; sales: string };
  type Side = { s1: Figures; s2?: Figures };
  type Row = { version: string; measured: string; case: string; till: Side; store: Side };
  const figures = ['expectedCash', 'sales'] as const;
  /** The sessions each case reports on: case 2 finishes the sale without one. */
  const cases = { 2: ['s1'], 3: ['s1', 's2'], race: ['s1', 's2'] } as const;
  /** The versions without a row for each case, or with a figure that is missing or not the same at the till and the store. */
  const unproven = (versions: readonly unknown[], rows: readonly Row[] = sessionMeasured) => versions.filter((version) =>
    Object.entries(cases).some(([name, sessions]) => {
      const own = rows.filter((row) => row.version === version && row.case === name);
      return own.length === 0 || own.some(({ till, store }) => sessions.some((session) => figures.some((figure) =>
        !till[session]?.[figure] || till[session][figure] !== store[session]?.[figure])));
    }));
  const s1 = { expectedCash: '105.00', sales: '5.00' }, s2 = { expectedCash: '107.00', sales: '7.00' };
  const row = (name: string, side: Side): Row => ({ version: '9.9.9', measured: '2027-01-01', case: name, till: side, store: side });
  const proven = [row('2', { s1 }), row('3', { s1, s2 }), row('race', { s1, s2 })];

  it('PS5: is given for 2.0.12, the version it was measured on', async () => {
    siteBody = { wcpos_version: '2.0.12' };
    expect(await readWooCapabilities(context)).toMatchObject({ paymentSession: 1 });
  });
  it.each(['2.0.12-beta.1', '2.1.0-beta.1', '2.0.11', '2.0.13', '2.1.0', 'garbage', undefined, 212])('PS1: is not given for %s', async (wcpos_version) => {
    siteBody = { wcpos_version };
    const capabilities = await readWooCapabilities(context);
    expect(capabilities).toBeDefined();
    expect(capabilities).not.toHaveProperty('paymentSession');
  });
  it('PS2: every version in the list has a measured row for cases 2, 3 and race whose figures agree', () => {
    expect(unproven(WOO_PAYMENT_SESSION_VERSIONS)).toEqual([]);
  });
  it('PS3: a version whose figures agree in all three cases is proven; with a case missing it is not', () => {
    expect(unproven(['9.9.9'], proven)).toEqual([]);
    expect(unproven(['9.9.8'], proven)).toEqual(['9.9.8']);
    for (const missing of proven) expect(unproven(['9.9.9'], proven.filter((entry) => entry !== missing))).toEqual(['9.9.9']);
  });
  it('PS4: a version with a figure that differs, or a session that is missing, is unproven', () => {
    for (const changed of proven) {
      const withStore = (store: Side) => proven.map((entry) => entry === changed ? { ...entry, store } : entry);
      for (const figure of figures) {
        expect(unproven(['9.9.9'], withStore({ ...changed.store, s1: { ...s1, [figure]: '1.00' } }))).toEqual(['9.9.9']);
        if (changed.store.s2) expect(unproven(['9.9.9'], withStore({ s1, s2: { ...s2, [figure]: '1.00' } }))).toEqual(['9.9.9']);
      }
      if (changed.store.s2) expect(unproven(['9.9.9'], withStore({ s1 }))).toEqual(['9.9.9']);
    }
  });
});
