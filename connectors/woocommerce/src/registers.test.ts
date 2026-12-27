import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { wooListRegisters, wooRegisterTotals } from './registers';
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
let storeById: (id: string) => Response;
const twoRegisters = [
  { id: '0b6f8e2a-1111-4c3d-9e2f-000000000001', name: 'Front counter', store_id: 0, default_float: '150.0000', session: null },
  { id: '0b6f8e2a-2222-4c3d-9e2f-000000000002', name: 'Back bar', store_id: 3, default_float: null, session: null },
];

beforeEach(() => {
  store = { id: 0, currency: 'USD', expected_close_time: '17:30', variance_threshold: '' };
  registersResponse = () => Response.json(twoRegisters);
  storesResponse = () => Response.json([store, { ...store, id: 3 }]);
  defaultStoreResponse = () => { throw new Error('stores/0 is not expected'); };
  storeById = (id) => { throw new Error(`stores/${id} is not expected`); };
  fetchMock.mockReset().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/stores')) return storesResponse();
    if (url.pathname.endsWith('/stores/0')) return defaultStoreResponse();
    if (/\/stores\/\d+$/.test(url.pathname)) return storeById(url.pathname.split('/').pop()!);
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
    beforeEach(() => { storesResponse = () => Response.json([store]); });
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
    /** At a site with Pro stores: the float and the number, no totals. */
    const numbered = (float: number) => ({ defaultFloatMinor: float, counters: { lastClosureNumber: 6 } });
    const shop = (id: number, currency: string, closeTime: string) => ({ id, currency, expected_close_time: closeTime });
    const listed = (stores: unknown[], ...rows: unknown[]) => {
      storesResponse = () => Response.json(stores);
      registersResponse = () => Response.json(rows);
      return run();
    };
    const asked = () => fetchMock.mock.calls.map(([url]) => String(url).slice(context.baseUrl.length + 1));

    it('S1: two USD stores each give their own store id, float, number and close time', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(2, 'USD', '21:00')],
        till('a', 1, '150.0000', '1234.5000', '10.0000'), till('b', 2, '80.0000', '99.0100', '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...numbered(15000) },
        { id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '21:00', ...numbered(8000) },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });

    it('S2: a USD till gives no money for a JPY or a KWD register, and every close time', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(2, 'jpy', '20:00'), shop(3, 'KWD', '22:15')],
        till('a', 1, '150.0000'), till('b', 2, '1000.0000'), till('c', 3, '1.2500'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...numbered(15000) },
        { id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '20:00', currencyMismatch: 'other' },
        { id: 'c', name: 'Till c', storeId: '3', expectedCloseTime: '22:15', currencyMismatch: 'other' },
      ]);
    });

    it.each([['jpy', '1000.0000', 1000], ['KWD', '1.2500', 1250]])('S3: with %s first its register has money and a USD one has none', async (currency, float, minor) => {
      const [own, usd] = await listed([shop(1, currency, '17:30'), shop(2, 'USD', '20:00')], till('a', 1, float), till('b', 2, '150.0000'));
      expect(own).toStrictEqual({ id: 'a', name: 'Till a', storeId: '1', expectedCloseTime: '17:30', ...numbered(minor) });
      expect(usd).toStrictEqual({ id: 'b', name: 'Till b', storeId: '2', expectedCloseTime: '20:00', currencyMismatch: 'other' });
    });

    it('S4: two registers without a store ask the default store once and take its currency and close time', async () => {
      defaultStoreResponse = () => Response.json(shop(0, 'usd', '19:45'));
      const stores = [shop(1, 'USD', '17:30')];
      expect(await listed(stores, till('a', null, '150.0000'), till('b', null, '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', ...numbered(15000) },
        { id: 'b', name: 'Till b', expectedCloseTime: '19:45', ...numbered(0) },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores', 'stores/0']);
      expect(fetchMock.mock.calls[2][1]).toEqual({ method: 'GET', headers: context.headers, signal: context.signal });
      defaultStoreResponse = () => Response.json(shop(0, 'EUR', '19:45'));
      expect(await listed(stores, till('a', 0, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', currencyMismatch: 'other' }]);
    });

    it('S4: a listed default store is not asked for again', async () => {
      expect(await listed([shop(1, 'USD', '17:30'), shop(0, 'USD', '19:45')], till('a', null, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', expectedCloseTime: '19:45', ...numbered(15000) }]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });

    it('S5: a default store the site does not have (404) leaves the currency unknown', async () => {
      defaultStoreResponse = () => Response.json({ code: 'woocommerce_pos_store_not_found' }, { status: 404 });
      expect(await listed([shop(1, 'USD', '17:30')], till('a', null, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', counters: { lastClosureNumber: 6 }, currencyMismatch: 'unknown' }]);
    });

    it.each<[string, () => Response]>([['403', () => new Response(null, { status: 403 })], ['500', () => new Response(null, { status: 500 })],
      ['no connection', () => { throw new TypeError('Failed to fetch'); }], ['not JSON', () => new Response('<html>')],
    ])('F1: the default store failing (%s) is unknown and leaves the other registers whole', async (_, answer) => {
      defaultStoreResponse = answer;
      expect(await listed([shop(1, 'USD', '17:30')], till('a', null, '150.0000'), till('b', 1, '80.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', counters: { lastClosureNumber: 6 }, currencyMismatch: 'unknown' },
        { id: 'b', name: 'Till b', storeId: '1', expectedCloseTime: '17:30', ...numbered(8000) },
      ]);
    });

    it('F1: a 401 of the default store is the unauthorized error', async () => {
      defaultStoreResponse = () => new Response(null, { status: 401 });
      await expect(listed([shop(1, 'USD', '17:30')], till('a', null, '150.0000'))).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    });

    it('S6: a register of a store that is not listed is asked for by its id, never the default store', async () => {
      storeById = () => Response.json({ code: 'woocommerce_pos_store_not_found' }, { status: 404 });
      expect(await listed([shop(1, 'USD', '17:30')], till('a', 9, '150.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', storeId: '9', counters: { lastClosureNumber: 6 }, currencyMismatch: 'unknown' }]);
      expect(asked()).toStrictEqual(['registers', 'stores', 'stores/9']);
    });

    describe('Pro not activated: only store 0 is listed (lap 2a)', () => {
      const one = [shop(0, 'USD', '17:30')];

      it("T2: a cashier's stores/18 is asked once for two registers and gives their currency", async () => {
        storeById = (id) => Response.json(shop(Number(id), 'usd', '20:15'));
        expect(await listed(one, till('a', 18, '150.0000'), till('b', 18, '80.0000'))).toStrictEqual([
          { id: 'a', name: 'Till a', storeId: '18', expectedCloseTime: '20:15', ...numbered(15000) },
          { id: 'b', name: 'Till b', storeId: '18', expectedCloseTime: '20:15', ...numbered(8000) },
        ]);
        expect(asked()).toStrictEqual(['registers', 'stores', 'stores/18']);
        expect(fetchMock.mock.calls[2][1]).toEqual({ method: 'GET', headers: context.headers, signal: context.signal });
      });

      it("T2: a manager's stores/18 answers with store 0, so the currency is unknown", async () => {
        storeById = () => Response.json(one[0]);
        expect(await listed(one, till('a', 18, '150.0000'), till('b', 18, '80.0000'))).toStrictEqual(['a', 'b'].map((id) => (
          { id, name: `Till ${id}`, storeId: '18', counters: { lastClosureNumber: 6 }, currencyMismatch: 'unknown' })));
        expect(asked()).toStrictEqual(['registers', 'stores', 'stores/18']);
      });

      it('T3: stores/32 in yen gives a USD till no counters', async () => {
        storeById = (id) => Response.json(shop(Number(id), 'JPY', '20:15'));
        expect(await listed(one, till('a', 32, '150.0000'))).toStrictEqual([
          { id: 'a', name: 'Till a', storeId: '32', expectedCloseTime: '20:15', currencyMismatch: 'other' }]);
      });

      it.each<[string, () => Response]>([
        ['403', () => new Response(null, { status: 403 })], ['404', () => new Response(null, { status: 404 })],
        ['500', () => new Response(null, { status: 500 })], ['no connection', () => { throw new TypeError('Failed to fetch'); }],
        ['not JSON', () => new Response('<html>')],
      ])('T4: stores/<id> failing (%s) is unknown and leaves the other registers whole', async (_, answer) => {
        storeById = answer;
        expect(await listed(one, till('a', 18, '150.0000'), till('b', 0, '80.0000'))).toStrictEqual([
          { id: 'a', name: 'Till a', storeId: '18', counters: { lastClosureNumber: 6 }, currencyMismatch: 'unknown' },
          { id: 'b', name: 'Till b', expectedCloseTime: '17:30', ...numbered(8000) },
        ]);
      });

      it('C3: a register without a store gives its number only, before and after one at store 18', async () => {
        storeById = (id) => Response.json(shop(Number(id), 'USD', '20:15'));
        const none = { id: 'a', name: 'Till a', expectedCloseTime: '17:30', ...numbered(15000) };
        const other = { id: 'b', name: 'Till b', storeId: '18', expectedCloseTime: '20:15', ...numbered(8000) };
        expect(await listed(one, till('a', null, '150.0000'), till('b', 18, '80.0000'))).toStrictEqual([none, other]);
        expect(await listed(one, till('b', 18, '80.0000'), till('a', null, '150.0000'))).toStrictEqual([other, none]);
      });

      it('C3: only registers without a store give both totals, with the same two requests', async () => {
        expect(await listed(one, till('a', null, '150.0000'), till('b', 0, '80.0000'))).toStrictEqual([
          { id: 'a', name: 'Till a', expectedCloseTime: '17:30', ...money(15000) },
          { id: 'b', name: 'Till b', expectedCloseTime: '17:30', ...money(8000) },
        ]);
        expect(asked()).toStrictEqual(['registers', 'stores']);
      });

      it('T4: stores/<id> answering 401 is the unauthorized error', async () => {
        storeById = () => new Response(null, { status: 401 });
        const result = listed(one, till('a', 18, '150.0000'));
        await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
        await expect(result).rejects.toMatchObject({ status: 401 });
      });
    });

    it('S13, T1: a one-store site lists its registers as before', async () => {
      expect(await listed([shop(0, 'USD', '17:30')], till('a', null, '150.0000', '1234.5000', '10.0000'), till('b', 0, '0.0000'))).toStrictEqual([
        { id: 'a', name: 'Till a', defaultFloatMinor: 15000, expectedCloseTime: '17:30',
          counters: { lastClosureNumber: 6, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 } },
        { id: 'b', name: 'Till b', defaultFloatMinor: 0, expectedCloseTime: '17:30',
          counters: { lastClosureNumber: 6, perpetualSalesTotalMinor: 0, perpetualRefundsTotalMinor: 0 } },
      ]);
      expect(asked()).toStrictEqual(['registers', 'stores']);
    });
  });

  describe('registerTotals (#3335)', () => {
    type Report = { number?: unknown; breakdowns?: { currency?: unknown } | null };
    const reports = (from: number, to: number, currency: unknown = 'USD'): Report[] =>
      Array.from({ length: to - from + 1 }, (_, index) => ({ number: from + index, breakdowns: { currency } }));
    /** Asks for the totals of register `r 1` of store 18; `list` is every report the user sees, served in pages like the store. */
    const totals = async (list: Report[], { n = list.length, sales = '132.0000', refunds = '5.0000', currency = 'USD', own = undefined as string | undefined,
      answers = {} as Record<string, () => Response> } = {}) => {
      const pages: string[] = [], asked: string[] = [];
      const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const path = String(input).slice(context.baseUrl.length + 1), page = Number(new URL(String(input)).searchParams.get('page'));
        expect(init).toEqual({ method: 'GET', headers: context.headers, signal: context.signal });
        (page ? pages : asked).push(path);
        const answer = answers[page ? `page ${page}` : path];
        if (answer) return answer();
        if (path === 'registers/r%201') return Response.json({ id: 'r 1', name: 'Till', store_id: 18,
          counters: { last_closure_number: n, perpetual_sales_total: sales, perpetual_refunds_total: refunds } });
        if (path === 'stores') return Response.json([{ id: 0, currency }]);
        if (path === 'stores/18') return Response.json({ id: 18, currency: own ?? currency });
        return Response.json(list.slice((page - 1) * 100, page * 100));
      });
      return { counters: await wooRegisterTotals({ ...context, fetch }, 'r 1'), pages, asked };
    };
    const whole = (n: number, sales = 13200, refunds = 500) =>
      ({ lastClosureNumber: n, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds });
    const page = (number: number) => `closures?register_id=r%201&_fields=number,breakdowns.currency&per_page=100&page=${number}`;

    it('T5: nine reports in the currency give both totals', async () => {
      expect(await totals(reports(1, 9, 'usd').reverse())).toStrictEqual(
        { counters: whole(9), pages: [page(1)], asked: ['registers/r%201', 'stores', 'stores/18'] });
    });

    it('T5: 101 reports are read on two pages, 1,000 on ten, and 1,001 not at all', async () => {
      expect(await totals(reports(1, 101))).toMatchObject({ counters: whole(101), pages: [page(1), page(2)] });
      expect(await totals(reports(1, 1000))).toMatchObject({ counters: whole(1000), pages: Array.from({ length: 10 }, (_, index) => page(index + 1)) });
      expect(await totals(reports(1, 1001))).toMatchObject({ counters: undefined, pages: [] });
    });

    it('T6: a register that moved, nine yen reports and then a tenth in dollars, gives a USD till nothing', async () => {
      expect((await totals(reports(1, 9, 'JPY'))).counters).toBeUndefined();
      expect((await totals([...reports(10, 10), ...reports(1, 9, 'JPY').reverse()])).counters).toBeUndefined();
    });

    it('T7: a report missing from the list, or newer than the row, gives nothing', async () => {
      expect((await totals(reports(10, 10), { n: 10 })).counters).toBeUndefined();
      expect((await totals([...reports(1, 2), ...reports(4, 4)], { n: 4 })).counters).toBeUndefined();
      expect((await totals(reports(1, 10), { n: 9 })).counters).toBeUndefined();
      // Nine numbers for a row at nine, but 9 is missing and 10 is newer.
      expect((await totals([...reports(10, 10), ...reports(1, 8)], { n: 9 })).counters).toBeUndefined();
      expect((await totals([], { n: 9 })).counters).toBeUndefined();
    });

    it('F14: a report that comes twice does not stand in for a missing one', async () => {
      expect((await totals([...reports(3, 3), ...reports(3, 3), ...reports(1, 1)], { n: 3 })).counters).toBeUndefined();
    });

    it.each<[string, Report]>([['no breakdowns', { number: 2 }], ['null breakdowns', { number: 2, breakdowns: null }],
      ['a null currency', reports(2, 2, null)[0]], ['an empty currency', reports(2, 2, '')[0]]])('T8: a report with %s gives nothing', async (_, report) => {
      expect((await totals([...reports(1, 1), report, ...reports(3, 3)])).counters).toBeUndefined();
    });

    it.each<[string, () => Response]>([['500', () => new Response(null, { status: 500 })], ['403', () => new Response(null, { status: 403 })],
      ['no connection', () => { throw new TypeError('Failed to fetch'); }], ['not JSON', () => new Response('<html>')],
      ['not a list', () => Response.json({})]])('T8: a second page that fails (%s) gives nothing', async (_, answer) => {
      expect(await totals(reports(1, 101), { answers: { 'page 2': answer } })).toMatchObject({ counters: undefined, pages: [page(1), page(2)] });
    });

    it('T9: a register without reports gives zeros and asks for none', async () => {
      expect(await totals([], { sales: '0.0000', refunds: '0.0000' })).toMatchObject({ counters: whole(0, 0, 0), pages: [] });
    });

    it.each([['JPY', '1234.0000', 1234, '10.0000', 10], ['USD', '1234.5000', 123450, '0.0100', 1], ['KWD', '1234.5050', 1234505, '10.0000', 10000]])(
      'T10: a %s till reads the totals in its own minor units', async (currency, sales, salesMinor, refunds, refundsMinor) => {
        expect((await totals(reports(1, 3, currency), { currency, sales, refunds })).counters).toStrictEqual(whole(3, salesMinor, refundsMinor));
      });

    it('T5: a store in another currency, or one that cannot be told, gives nothing and reads no report', async () => {
      expect(await totals(reports(1, 9), { own: 'JPY' })).toMatchObject({ counters: undefined, pages: [] });
      expect(await totals(reports(1, 9), { answers: { 'stores/18': () => new Response(null, { status: 403 }) } })).toMatchObject({ counters: undefined, pages: [] });
    });

    it.each(['registers/r%201', 'stores', 'stores/18', 'page 1'])('T5: %s answering 401 is the unauthorized error; 403 and 500 give nothing', async (path) => {
      const answering = (status: number) => totals(reports(1, 9), { answers: { [path]: () => new Response(null, { status }) } });
      await expect(answering(401)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
      for (const status of [403, 500]) expect((await answering(status)).counters).toBeUndefined();
    });
  });

  it('is wired into the connector', () => {
    expect(createWooCommerceConnector().listRegisters).toBe(wooListRegisters);
    expect(createWooCommerceConnector().registerTotals).toBe(wooRegisterTotals);
  });
});
