import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { wooListRegisters } from './registers';
import { createWooCommerceConnector } from './index';

const context: SyncContext = {
  connectorId: 'woocommerce', baseUrl: 'https://registers.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer registers-token', 'X-WCPOS': '1' }, signal: new AbortController().signal,
};
const fetchMock = vi.fn<typeof fetch>();
let store: Record<string, unknown>;
let registersResponse: () => Response;
let storesResponse: () => Response;
let defaultStoreResponse: () => Response;
const twoRegisters = [
  { id: '0b6f8e2a-1111-4c3d-9e2f-000000000001', name: 'Front counter', store_id: 0, default_float: '150.0000', session: null },
  { id: '0b6f8e2a-2222-4c3d-9e2f-000000000002', name: 'Back bar', store_id: 3, default_float: null, session: null },
];

beforeEach(() => {
  store = { id: 0, currency: 'USD', expected_close_time: '17:30', variance_threshold: '' };
  registersResponse = () => Response.json(twoRegisters);
  storesResponse = () => Response.json([store, { ...store, id: 3 }]);
  defaultStoreResponse = () => { throw new Error('stores/0 is not expected'); };
  fetchMock.mockReset().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/stores')) return storesResponse();
    if (url.pathname.endsWith('/stores/0')) return defaultStoreResponse();
    if (url.pathname.endsWith('/registers')) return registersResponse();
    throw new Error(`Unexpected request: ${url}`);
  });
});

afterEach(() => { vi.restoreAllMocks(); });

const run = () => wooListRegisters({ ...context, fetch: fetchMock });

describe('wooListRegisters', () => {
  it('T1: maps ids, names and the USD float, leaving a null float out', async () => {
    expect(await run()).toStrictEqual([
      { id: twoRegisters[0].id, name: 'Front counter', defaultFloatMinor: 15000, expectedCloseTime: '17:30' },
      { id: twoRegisters[1].id, name: 'Back bar', storeId: '3', expectedCloseTime: '17:30' },
    ]);
    expect(fetchMock.mock.calls).toEqual([
      [`${context.baseUrl}/registers`, { method: 'GET', headers: context.headers, signal: context.signal }],
      [`${context.baseUrl}/stores`, { method: 'GET', headers: context.headers, signal: context.signal }],
    ]);
  });

  it('T1: reads the float with the currency digits (JPY has none)', async () => {
    store.currency = 'jpy';
    expect((await run()).map((register) => register.defaultFloatMinor)).toStrictEqual([150, undefined]);
  });

  it('T2: copies the store close time onto every register', async () => {
    expect((await run()).map((register) => register.expectedCloseTime)).toStrictEqual(['17:30', '17:30']);
  });

  it.each(['', null, '5pm'])('T2: leaves the close time out for %j', async (value) => {
    store.expected_close_time = value;
    for (const register of await run()) expect(register).not.toHaveProperty('expectedCloseTime');
  });

  it('T3: returns [] when the store has no registers route (404)', async () => {
    registersResponse = () => Response.json({ code: 'rest_no_route' }, { status: 404 });
    storesResponse = () => new Response(null, { status: 500 });
    expect(await run()).toStrictEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('T3: throws on a 500', async () => {
    registersResponse = () => new Response(null, { status: 500 });
    await expect(run()).rejects.toThrow('WooCommerce registers: HTTP 500');
  });

  it.each([401, 403])('T3: throws the unauthorized error on %i', async (status) => {
    registersResponse = () => new Response(null, { status });
    const result = run();
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status, message: `WooCommerce registers: HTTP ${status}` });
  });

  it('throws when /stores fails after the registers answer', async () => {
    storesResponse = () => new Response(null, { status: 500 });
    await expect(run()).rejects.toThrow('WooCommerce stores: HTTP 500');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws when the registers body is not an array', async () => {
    registersResponse = () => Response.json({ registers: twoRegisters });
    await expect(run()).rejects.toThrow('WooCommerce registers: expected an array');
  });

  it('T4: skips a register with no name, warns once, and maps the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    registersResponse = () => Response.json([{ id: 'nameless', default_float: '10.00' }, ...twoRegisters]);
    expect((await run()).map((register) => register.name)).toStrictEqual(['Front counter', 'Back bar']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  describe('counters', () => {
    const row = (n: number, counters?: unknown) => ({ id: `r${n}`, name: `Till ${n}`, ...(counters === undefined ? {} : { counters }) });
    const good = { last_closure_number: 6, perpetual_sales_total: '1234.50', perpetual_refunds_total: '10.00' };
    const read = { lastClosureNumber: 6, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 };
    const listed = async (...rows: unknown[]) => { registersResponse = () => Response.json(rows); return run(); };

    it('W1: reads the counters in minor units', async () => {
      expect(await listed(row(1, good))).toStrictEqual([{ id: 'r1', name: 'Till 1', expectedCloseTime: '17:30', counters: read }]);
    });

    it.each([['JPY', '1234', '10', 1234, 10], ['KWD', '1234.505', '10.000', 1234505, 10000]])(
      'W2: reads the totals with the %s digits', async (currency, sales, refunds, salesMinor, refundsMinor) => {
        store.currency = currency;
        const [register] = await listed(row(1, { ...good, perpetual_sales_total: sales, perpetual_refunds_total: refunds }));
        expect(register.counters).toStrictEqual({ lastClosureNumber: 6, perpetualSalesTotalMinor: salesMinor, perpetualRefundsTotalMinor: refundsMinor });
      });

    it('W3: carries zeros as zeros', async () => {
      const [register] = await listed(row(1, { last_closure_number: 0, perpetual_sales_total: '0.00', perpetual_refunds_total: '0.00' }));
      expect(register.counters).toStrictEqual({ lastClosureNumber: 0, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0 });
    });

    it.each([
      ['no counters', undefined], ['null', null], ['a number as text', { ...good, last_closure_number: '6' }],
      ['a negative number', { ...good, last_closure_number: -1 }], ['a fractional number', { ...good, last_closure_number: 1.5 }],
      ['sales as a number', { ...good, perpetual_sales_total: 1234.5 }], ['refunds as a number', { ...good, perpetual_refunds_total: 10 }],
      ['empty sales', { ...good, perpetual_sales_total: '' }], ['negative refunds', { ...good, perpetual_refunds_total: '-10.00' }],
      ['sales as words', { ...good, perpetual_sales_total: 'lots' }],
    ])('W4: lists a register with %s without counters, and its siblings with theirs', async (_, counters) => {
      const registers = await listed(row(1, good), row(2, counters), row(3, good));
      expect(registers.map((register) => register.counters)).toStrictEqual([read, undefined, read]);
      expect(registers[1]).toStrictEqual({ id: 'r2', name: 'Till 2', expectedCloseTime: '17:30' });
    });
  });

  describe('each register against its own store (#3335)', () => {
    const till = (id: string, storeId: unknown, float: string, sales = float, refunds = '0.0000') => ({ id, name: `Till ${id}`, store_id: storeId,
      default_float: float, counters: { last_closure_number: 6, perpetual_sales_total: sales, perpetual_refunds_total: refunds } });
    const money = (float: number, sales = float, refunds = 0) => ({ defaultFloatMinor: float,
      counters: { lastClosureNumber: 6, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds } });
    const shop = (id: number, currency: string, closeTime: string) => ({ id, currency, expected_close_time: closeTime });
    const listed = (stores: unknown[], ...rows: unknown[]) => {
      storesResponse = () => Response.json(stores);
      registersResponse = () => Response.json(rows);
      return run();
    };
    const asked = () => fetchMock.mock.calls.map(([url]) => String(url).slice(context.baseUrl.length + 1));

    it('S1: two USD stores each give their own store id, float, counters and close time', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(2, 'USD', '21:00')],
        till('a', 1, '150.0000', '1234.5000', '10.0000'), till('b', 2, '80.0000', '99.0100', '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...money(15000, 123450, 1000) },
        { id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '21:00', ...money(8000, 9901, 0) },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });

    it('S2: a USD till gives no money for a JPY or a KWD register, and every close time', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(2, 'jpy', '20:00'), shop(3, 'KWD', '22:15')],
        till('a', 1, '150.0000'), till('b', 2, '1000.0000'), till('c', 3, '1.2500'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...money(15000) },
        { id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '20:00', currencyMismatch: 'other' },
        { id: 'c', name: 'Till c', storeId: '3', expectedCloseTime: '22:15', currencyMismatch: 'other' },
      ]);
    });

    it.each([['jpy', '1000.0000', 1000], ['KWD', '1.2500', 1250]])('S3: with %s first its register has money and a USD one has none', async (currency, float, minor) => {
      const [own, usd] = await listed([shop(1, currency, '17:30'), shop(2, 'USD', '20:00')], till('a', 1, float), till('b', 2, '150.0000'));
      expect(own).toStrictEqual({ id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...money(minor) });
      expect(usd).toStrictEqual({ id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '20:00', currencyMismatch: 'other' });
    });

    it('S4: two registers without a store ask the default store once and take its currency and close time', async () => {
      defaultStoreResponse = () => Response.json(shop(0, 'usd', '19:45'));
      const stores = [shop(1, 'USD', '17:30')];
      expect(await listed(stores, till('a', null, '150.0000'), till('b', null, '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', ...money(15000) },
        { id: 'b', name: 'Till b', expectedCloseTime: '19:45', ...money(0) },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores', 'stores/0']);
      expect(fetchMock.mock.calls[2][1]).toEqual({ method: 'GET', headers: context.headers, signal: context.signal });
      defaultStoreResponse = () => Response.json(shop(0, 'EUR', '19:45'));
      expect(await listed(stores, till('a', 0, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', currencyMismatch: 'other' }]);
    });

    it('S4: a listed default store is not asked for again', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(0, 'USD', '19:45')], till('a', null, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', ...money(15000) }]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });

    it('S5: a default store the site does not have (404) leaves the currency unknown', async () => {
      defaultStoreResponse = () => Response.json({ code: 'woocommerce_pos_store_not_found' }, { status: 404 });
      expect(await listed([shop(1, 'USD', '17:30')], till('a', null, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', currencyMismatch: 'unknown' }]);
    });

    it.each([401, 403, 500])('S5: throws when the default store answers %i', async (status) => {
      defaultStoreResponse = () => new Response(null, { status });
      const error = await listed([shop(1, 'USD', '17:30')], till('a', null, '150.0000')).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(error instanceof ConnectorUnauthorizedError).toBe(status !== 500);
      expect((error as Error).message).toBe(`WooCommerce stores/0: HTTP ${status}`);
    });

    it('S6: a register of a store that is not listed is unknown, and the default store is not asked', async () => {
      expect(await listed([shop(1, 'USD', '17:30')], till('a', 9, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '9', currencyMismatch: 'unknown' }]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });

    it('S13: a one-store site lists its registers as before', async () => {
      expect(await listed([shop(0, 'USD', '17:30')], till('a', null, '150.0000', '1234.5000', '10.0000'), till('b', 0, '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', defaultFloatMinor: 15000, expectedCloseTime: '17:30',
          counters: { lastClosureNumber: 6, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 } },
        { id: 'b', name: 'Till b', defaultFloatMinor: 0, expectedCloseTime: '17:30',
          counters: { lastClosureNumber: 6, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0 } },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });
  });

  it('is wired into the connector', () => {
    expect(createWooCommerceConnector().listRegisters).toBe(wooListRegisters);
  });
});
