import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { StoreRefundsUnsupportedError } from '@tallyui/core';
import type { StoreOrder, StoreRefund, StoreRefundOrphan, StoreRefundPage, SyncContext, TallyConnector } from '@tallyui/core';
import { useStoreRefundsInRange, type StoreRefundsRangeQuery } from './use-store-refunds-in-range';
import { salesFigures } from '../reports/sales-figures';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const query: StoreRefundsRangeQuery = { range: { from: '2026-11-10', to: '2026-11-11' }, timezone: 'UTC', currency: 'USD' };
const EMPTY = { orphans: [], unreadable: 0, unscoped: [], otherCurrency: [], progress: null, error: null };
const IDLE = { ...EMPTY, refunds: undefined, complete: false };
const NO_DATED = { ...EMPTY, refunds: undefined, complete: true };
const STARTING = { ...EMPTY, refunds: [], progress: { downloaded: 0, total: null }, complete: false };
const STALLED = 'listRefunds answered hasMore: true with a page that added no new refund';
const AT = '2026-11-10T10:00:00.000Z';
const refund = (id: string, orderId = 'A', amountMinor = 100, currency = 'USD'): StoreRefund =>
  ({ id, orderId, refundedAt: AT, currency, amountMinor });
const orphan = (id: string): StoreRefundOrphan => ({ id, orderId: 'X', refundedAt: AT });
const page = (refunds: StoreRefund[], rest: Partial<StoreRefundPage> = {}): StoreRefundPage =>
  ({ refunds, orphans: [], hasMore: false, ...rest });
const storeOrder = (id: string, registerId?: string) => ({ id, registerId }) as StoreOrder;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function fakeConnector(pages: Promise<StoreRefundPage>[], orders?: StoreOrder[] | (() => Promise<StoreOrder[]>)[]) {
  const listRefunds = vi.fn(() => pages.shift() ?? new Promise<StoreRefundPage>(() => {}));
  const getOrders = vi.fn(async (_context: SyncContext, ids: readonly string[]) => {
    const next = orders?.[0];
    if (typeof next === 'function') return (orders as (() => Promise<StoreOrder[]>)[]).shift()!();
    return (orders as StoreOrder[]).filter((order) => ids.includes(order.id));
  });
  const connector = (orders ? { listRefunds, getOrders } : { listRefunds }) as unknown as TallyConnector;
  return { listRefunds, getOrders, connector };
}

const ids = (rows: { id: string }[] | undefined) => rows?.map((row) => row.id);
const render = (connector: TallyConnector, q: StoreRefundsRangeQuery = query) =>
  renderHook(() => useStoreRefundsInRange(connector, context, q));

describe('useStoreRefundsInRange', () => {
  it('7 carries the kind through to salesFigures for T2', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([
      refund('r', 'A', 1000), { ...refund('c', 'A', -1000), kind: 'correction' },
    ]))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    const figures = salesFigures({ ...query, orders: [
      { id: 'A', at: AT, totalMinor: 10000, taxMinor: 0, discountMinor: 0, lines: [], payments: [], taxes: [], refunds: [] },
    ], refunds: result.current.refunds });
    expect(figures.refunds).toMatchObject({ count: 1, orders: 1, amountMinor: 0, rows: [{ id: 'r' }, { id: 'c', kind: 'correction' }] });
    expect(figures.totals.grossAfterRefundsMinor).toBe(10000);
    expect(figures.totals).not.toHaveProperty('uncountedRefunds');
  });

  it('8 keeps a fresh minus without a kind once in refunds, counts it in downloaded and continues paging', async () => {
    const invalid = refund('bad', 'A', -1000);
    const next = deferred<StoreRefundPage>();
    const { connector, listRefunds } = fakeConnector([
      Promise.resolve(page([invalid], { hasMore: true, total: 2 })), next.promise,
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(listRefunds).toHaveBeenCalledTimes(2));
    expect(result.current).toEqual({ ...STARTING, refunds: [{ id: 'bad', orderId: 'A', at: AT, amountMinor: -1000 }], progress: { downloaded: 1, total: 2 } });
    await act(async () => next.resolve(page([invalid, refund('r')])));
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.unreadable).toBe(0);
    expect(ids(result.current.refunds)).toEqual(['bad', 'r']);
  });

  it('9 sums signed other currencies and counts refunds alone even when a currency has only a correction', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([
      refund('r', 'A', 1000, 'EUR'), { ...refund('c1', 'A', -400, 'EUR'), kind: 'correction' },
      { ...refund('c2', 'B', -400, 'GBP'), kind: 'correction' },
    ]))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.otherCurrency).toEqual([
      { currency: 'EUR', count: 1, amountMinor: 600 }, { currency: 'GBP', count: 0, amountMinor: -400 },
    ]);
  });

  it('8 counts a bad row in another currency as unreadable, and one on another register nowhere', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([
      refund('r', 'A'), refund('other-register', 'B', -1000), refund('other-currency', 'A', -1000, 'EUR'),
    ]))], [storeOrder('A', '5'), storeOrder('B', '6')]);
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.unreadable).toBe(1);
    expect(ids(result.current.refunds)).toEqual(['r']);
    expect(result.current.otherCurrency).toEqual([]);
  });

  it('9 scopes each correction with the refund on the same order', async () => {
    const rows = ['A', 'B', 'C'].flatMap(id => [
      refund('r' + id, id), { ...refund('c' + id, id, -100), kind: 'correction' as const },
    ]);
    const { connector } = fakeConnector([Promise.resolve(page(rows))], [storeOrder('A', '5'), storeOrder('B', '6'), storeOrder('C')]);
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['rA', 'cA']);
    expect(result.current.refunds?.map((row) => row.kind)).toEqual([undefined, 'correction']);
    expect(result.current.unscoped).toEqual(rows.slice(4));
    expect(result.current.otherCurrency).toEqual([]);
    expect(result.current.unreadable).toBe(0);
  });

  it("H1 reads page 1 over the report's store days as UTC bounds", async () => {
    const { listRefunds, connector } = fakeConnector([]);
    render(connector, { ...query, timezone: 'Europe/Berlin' });
    await waitFor(() => expect(listRefunds).toHaveBeenCalledTimes(1));
    expect(listRefunds).toHaveBeenCalledWith(context, {
      page: 1, perPage: 100, dateRange: { after: '2026-11-09T23:00:00.000Z', before: '2026-11-11T23:00:00.000Z' },
    });
  });

  it('H2 pages, keeps the first copy of a refund or orphan id, and reports progress', async () => {
    const page2 = deferred<StoreRefundPage>();
    const { listRefunds, connector } = fakeConnector([
      Promise.resolve(page([refund('r1'), refund('r2', 'B', 200)], { orphans: [orphan('o1')], hasMore: true, total: 6 })),
      page2.promise,
    ]);
    const { result } = render(connector);
    expect(result.current).toEqual(STARTING);
    await waitFor(() => expect(result.current.progress).toEqual({ downloaded: 3, total: 6 }));

    await act(async () => page2.resolve(page([refund('r2', 'B', 999), refund('r3')], { orphans: [orphan('o1'), orphan('o2')] })));
    expect(result.current.refunds).toEqual([
      { id: 'r1', orderId: 'A', at: AT, amountMinor: 100 },
      { id: 'r2', orderId: 'B', at: AT, amountMinor: 200 },
      { id: 'r3', orderId: 'A', at: AT, amountMinor: 100 },
    ]);
    expect(ids(result.current.orphans)).toEqual(['o1', 'o2']);
    expect(result.current).toMatchObject({ progress: null, complete: true, error: null });
    expect(listRefunds).toHaveBeenNthCalledWith(2, context, expect.objectContaining({ page: 2, perPage: 100 }));
  });

  it('H3 counts only the report currency and sums the others per currency', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([
      refund('e1', 'A', 250, 'EUR'), refund('g1', 'A', 100, 'GBP'), refund('u1', 'A', 500), refund('e2', 'A', 500, 'EUR'),
    ]))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['u1']);
    expect(result.current.otherCurrency).toEqual([
      { currency: 'EUR', count: 2, amountMinor: 750 }, { currency: 'GBP', count: 1, amountMinor: 100 },
    ]);
  });

  it('H4 counts a scoped refund only when its order matches; a missing order or field is unscoped', async () => {
    const { getOrders, connector } = fakeConnector(
      [Promise.resolve(page([refund('rA', 'A'), refund('rB', 'B'), refund('rC', 'C'), refund('rD', 'D'), refund('rA2', 'A')]))],
      [storeOrder('A', '5'), storeOrder('B', '6'), storeOrder('C')],
    );
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(getOrders).toHaveBeenCalledTimes(1);
    expect(getOrders).toHaveBeenCalledWith(context, ['A', 'B', 'C', 'D'], { onUnreadable: expect.any(Function) });
    expect(ids(result.current.refunds)).toEqual(['rA', 'rA2']);
    expect(ids(result.current.unscoped)).toEqual(['rC', 'rD']);
    expect(result.current.otherCurrency).toEqual([]);
  });

  it('H4b puts a refund outside the report when one set field differs, even with another missing', async () => {
    const { connector } = fakeConnector(
      [Promise.resolve(page([refund('rP', 'P'), refund('rQ', 'Q'), refund('rR', 'R')]))],
      [{ id: 'P', storeId: '2' } as StoreOrder, { id: 'Q', storeId: '1' } as StoreOrder,
        { id: 'R', storeId: '1', registerId: '5' } as StoreOrder],
    );
    const { result } = render(connector, { ...query, scope: { storeId: '1', registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['rR']);
    expect(ids(result.current.unscoped)).toEqual(['rQ']);
  });

  it('H4c applies the scope before the currency', async () => {
    const { connector } = fakeConnector(
      [Promise.resolve(page([refund('e6', 'S6', 250, 'EUR'), refund('eN', 'SN', 300, 'EUR'), refund('e5', 'S5', 400, 'EUR')]))],
      [storeOrder('S6', '6'), storeOrder('SN'), storeOrder('S5', '5')],
    );
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.refunds).toEqual([]);
    expect(ids(result.current.unscoped)).toEqual(['eN']);
    expect(result.current.otherCurrency).toEqual([{ currency: 'EUR', count: 1, amountMinor: 400 }]);
  });

  const from = (id: string, createdVia?: string, storeId?: string) => ({ id, createdVia, storeId }) as StoreOrder;

  it('CV1 counts only refunds of orders made where the scope says; a missing order or createdVia is unscoped', async () => {
    const { connector } = fakeConnector(
      [Promise.resolve(page([refund('r1', 'A'), refund('r2', 'B'), refund('r3', 'C'), refund('r4', 'D')]))],
      [from('A', 'woocommerce-pos'), from('B', 'checkout'), from('C')],
    );
    const { result } = render(connector, { ...query, scope: { createdVia: 'woocommerce-pos' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['r1']);
    expect(ids(result.current.unscoped)).toEqual(['r3', 'r4']);
    expect(result.current.otherCurrency).toEqual([]);
  });

  it('CV5 sorts by createdVia and storeId together; a different value wins over a missing one', async () => {
    const { connector } = fakeConnector(
      [Promise.resolve(page([refund('r5', 'A'), refund('r6', 'B'), refund('r7', 'C'), refund('r8', 'D')]))],
      [from('A', 'checkout'), from('B', 'woocommerce-pos', '2'), from('C', 'woocommerce-pos'), from('D', 'woocommerce-pos', '1')],
    );
    const { result } = render(connector, { ...query, scope: { createdVia: 'woocommerce-pos', storeId: '1' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['r8']);
    expect(ids(result.current.unscoped)).toEqual(['r7']);
    expect(result.current.otherCurrency).toEqual([]);
  });

  it.each([[undefined], [{}], [{ createdVia: undefined }]])('CV9 counts every refund when createdVia is not set: %o', async (scope) => {
    const { connector } = fakeConnector(
      [Promise.resolve(page([refund('r1', 'A'), refund('r2', 'B'), refund('r3', 'C')]))],
      [from('A', 'checkout'), from('B', 'woocommerce-pos'), from('C')],
    );
    const { result } = render(connector, { ...query, scope });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['r1', 'r2', 'r3']);
    expect(result.current.unscoped).toEqual([]);
  });

  it('H5 asks for each order once per read', async () => {
    const { getOrders, connector } = fakeConnector(
      [Promise.resolve(page([refund('r1', 'A')], { hasMore: true })), Promise.resolve(page([refund('r2', 'A'), refund('r3', 'E')]))],
      [storeOrder('A', '5'), storeOrder('E', '5')],
    );
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(getOrders.mock.calls.map(([, asked]) => asked)).toEqual([['A'], ['E']]);
    expect(ids(result.current.refunds)).toEqual(['r1', 'r2', 'r3']);
  });

  it('H6 without a set scope field fetches parent orders only for their numbers', async () => {
    for (const scope of [undefined, {}, { registerId: undefined }]) {
      const { getOrders, connector } = fakeConnector(
        [Promise.resolve(page([refund('r1', 'A'), refund('r2', 'B'), refund('r3', 'C')]))],
        [{ ...storeOrder('A'), reference: '1042' }, { ...storeOrder('B'), reference: '' }],
      );
      const { result } = render(connector, { ...query, scope });
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect(getOrders.mock.calls).toEqual([[context, ['A', 'B', 'C'], { onUnreadable: expect.any(Function) }]]);
      const rows = result.current.refunds!;
      expect(ids(rows)).toEqual(['r1', 'r2', 'r3']);
      expect(result.current.unscoped).toEqual([]);
      expect(rows[0].orderReference).toBe('1042');
      for (const row of rows.slice(1)) expect('orderReference' in row).toBe(false);
    }
  });

  it('H6b counts every refund after a failed unscoped parent lookup and asks only for new ids on the next page', async () => {
    const { getOrders, connector } = fakeConnector([
      Promise.resolve(page([refund('r1', 'A')], { hasMore: true })),
      Promise.resolve(page([refund('r2', 'A'), refund('r3', 'B')])),
    ], [() => Promise.reject(new Error('order read failed')), () => Promise.resolve([])]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.error).toBeNull();
    expect(getOrders.mock.calls).toEqual([[context, ['A'], { onUnreadable: expect.any(Function) }], [context, ['B'], { onUnreadable: expect.any(Function) }]]);
    expect(ids(result.current.refunds)).toEqual(['r1', 'r2', 'r3']);
    for (const row of result.current.refunds!) expect('orderReference' in row).toBe(false);
  });

  it('H6c includes the store number of a parent that matches the scope', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([refund('r1', 'A')]))], [{ ...storeOrder('A', '5'), reference: '7' }]);
    const { result } = render(connector, { ...query, scope: { registerId: '5' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.refunds).toMatchObject([{ id: 'r1', orderReference: '7' }]);
  });

  it('H7 makes every scoped refund unscoped when the connector has no getOrders', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([refund('r1'), refund('r2')]))]);
    const { result } = render(connector, { ...query, scope: { storeId: '1' } });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.refunds).toEqual([]);
    expect(ids(result.current.unscoped)).toEqual(['r1', 'r2']);
  });

  it('H8 keeps orphans apart and counts them in downloaded', async () => {
    const { connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { orphans: [orphan('o1'), orphan('o2')], hasMore: true })),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.progress).toEqual({ downloaded: 3, total: null }));
    expect(ids(result.current.orphans)).toEqual(['o1', 'o2']);
    expect(ids(result.current.refunds)).toEqual(['r1']);
    expect(result.current).toMatchObject({ unscoped: [], otherCurrency: [] });
  });

  it('H9 adds a later page\'s unreadable only when it adds a new id, and stops on a stalled page', async () => {
    const { listRefunds, connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { unreadable: 2, hasMore: true })),
      Promise.resolve(page([refund('r2')], { unreadable: 1, hasMore: true })),
      Promise.resolve(page([refund('r2')], { unreadable: 4, hasMore: true })),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect((result.current.error as Error).message).toBe(STALLED);
    expect(result.current).toMatchObject({ unreadable: 3, progress: null, complete: false });
    expect(ids(result.current.refunds)).toEqual(['r1', 'r2']);
    await act(async () => {});
    expect(listRefunds).toHaveBeenCalledTimes(3);
  });

  it.each([[2, 2], [5, 5], [1, 2]])("H9b W3 a last page that only repeats and reports %i after page 1's 2 gives %i", async (onLast, unreadable) => {
    const { connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { unreadable: 2, hasMore: true })),
      Promise.resolve(page([refund('r1')], { unreadable: onLast, hasMore: false })),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current).toMatchObject({ unreadable, complete: true, error: null });
    expect(ids(result.current.refunds)).toEqual(['r1']);
  });

  it('H9c a last page with a repeated and a new refund adds its whole unreadable count', async () => {
    const { connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { unreadable: 2, hasMore: true })),
      Promise.resolve(page([refund('r1'), refund('r2')], { unreadable: 1, hasMore: false })),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current).toMatchObject({ unreadable: 3, complete: true, error: null });
    expect(ids(result.current.refunds)).toEqual(['r1', 'r2']);
  });

  it('H10 treats an unsupported store as one with no dated refunds', async () => {
    const { connector } = fakeConnector([Promise.reject(new StoreRefundsUnsupportedError('x'))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current).toEqual(NO_DATED);
  });

  it('H10b drops the pages already read when a later page is unsupported, so dated and embedded never mix', async () => {
    const { connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { hasMore: true })),
      Promise.reject(new StoreRefundsUnsupportedError('x')),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current).toEqual(NO_DATED);
  });

  it('H11 stops at a rejection from listRefunds or getOrders and keeps what was counted', async () => {
    const boom = new Error('boom');
    const fromList = fakeConnector([Promise.resolve(page([refund('r1')], { hasMore: true })), Promise.reject(boom)]);
    const fromOrders = fakeConnector(
      [Promise.resolve(page([refund('r1', 'A')], { hasMore: true })), Promise.resolve(page([refund('r2', 'E')]))],
      [async () => [storeOrder('A', '5')], () => Promise.reject(boom)],
    );
    for (const [connector, q] of [[fromList.connector, query], [fromOrders.connector, { ...query, scope: { registerId: '5' } }]] as const) {
      const { result } = render(connector, q);
      await waitFor(() => expect(result.current.error).toBe(boom));
      expect(ids(result.current.refunds)).toEqual(['r1']);
      expect(result.current).toMatchObject({ progress: null, complete: false });
    }
  });

  describe('with an order the connector cannot read', () => {
    type Options = Parameters<NonNullable<TallyConnector['getOrders']>>[2];
    /** A store where the orders in `bad` are unreadable: named to onUnreadable, or the whole call rejects without it. */
    function store(pages: StoreRefundPage[], orders: StoreOrder[], bad: string[]) {
      const getOrders = vi.fn(async (_context: SyncContext, asked: readonly string[], options?: Options) => {
        for (const id of asked.filter((each) => bad.includes(each))) {
          if (!options?.onUnreadable) throw new Error('unexpected response');
          options.onUnreadable(id);
        }
        return orders.filter((order) => asked.includes(order.id));
      });
      const listRefunds = vi.fn(async () => pages.shift()!);
      return { listRefunds, getOrders } as unknown as TallyConnector;
    }
    const scoped = { ...query, scope: { registerId: '5' } };

    it('GO11 counts the other refunds, keeps its own refund unscoped and names the order', async () => {
      const connector = store([page([refund('rA', 'A', 300), refund('rX', 'X', 200), refund('rB', 'B', 100)])],
        [storeOrder('A', '5'), storeOrder('B', '6')], ['X']);
      const { result } = render(connector, scoped);
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect(result.current.error).toBeNull();
      expect(ids(result.current.refunds)).toEqual(['rA']);
      expect(result.current.unscoped).toEqual([refund('rX', 'X', 200)]);
      expect(result.current.unreadable).toBe(0);
      expect(result.current.unreadableOrders).toEqual(['X']);
    });

    it('GO12 names each order once over several pages, in the order met, and a missing order not at all', async () => {
      const connector = store([
        page([refund('r1', 'X'), refund('r2', 'gone')], { hasMore: true }),
        page([refund('r3', 'X'), refund('r4', 'Y'), refund('r5', 'A')]),
      ], [storeOrder('A', '5')], ['X', 'Y']);
      const { result } = render(connector, scoped);
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect(ids(result.current.refunds)).toEqual(['r5']);
      expect(ids(result.current.unscoped)).toEqual(['r1', 'r2', 'r3', 'r4']);
      expect(result.current.unreadableOrders).toEqual(['X', 'Y']);
    });

    it('GO13 without a scope counts every refund and leaves out only that order number', async () => {
      const connector = store([page([refund('rA', 'A'), refund('rX', 'X')])], [{ ...storeOrder('A'), reference: '1042' }], ['X']);
      const { result } = render(connector);
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect(ids(result.current.refunds)).toEqual(['rA', 'rX']);
      expect(result.current.refunds![0].orderReference).toBe('1042');
      expect('orderReference' in result.current.refunds![1]).toBe(false);
      expect(result.current.unscoped).toEqual([]);
      expect(result.current.unreadableOrders).toEqual(['X']);
    });

    it('GO14 has no unreadableOrders key when every order was read, and none from an abandoned read', async () => {
      const good = store([page([refund('rA', 'A')])], [storeOrder('A', '5')], []);
      const bad = store([page([refund('rX', 'X')])], [], ['X']);
      const { result, rerender } = renderHook(({ connector }) => useStoreRefundsInRange(connector, context, scoped),
        { initialProps: { connector: bad } });
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect(result.current.unreadableOrders).toEqual(['X']);
      rerender({ connector: good });
      expect('unreadableOrders' in result.current).toBe(false);
      await waitFor(() => expect(result.current.complete).toBe(true));
      expect('unreadableOrders' in result.current).toBe(false);
    });

    it('GO16 still names an unreadable order of an earlier page when a later page fails', async () => {
      const boom = new Error('boom');
      const pages = [Promise.resolve(page([refund('rX', 'X')], { hasMore: true })), Promise.reject(boom)];
      const connector = { ...store([], [], ['X']), listRefunds: () => pages.shift()! } as unknown as TallyConnector;
      const { result } = render(connector, scoped);
      await waitFor(() => expect(result.current.error).toBe(boom));
      expect(ids(result.current.unscoped)).toEqual(['rX']);
      expect(result.current.unreadableOrders).toEqual(['X']);
    });

    it('GO15 stops as before with a connector that rejects whatever it is passed', async () => {
      const boom = new Error('unexpected response');
      const connector = { listRefunds: async () => page([refund('rX', 'X')]), getOrders: () => Promise.reject(boom) } as unknown as TallyConnector;
      const { result } = render(connector, scoped);
      await waitFor(() => expect(result.current.error).toBe(boom));
      expect(result.current.complete).toBe(false);
    });
  });

  describe('when the order numbers cannot be looked up', () => {
    const twoPages = () => [
      Promise.resolve(page([refund('r1', 'A')], { hasMore: true })),
      Promise.resolve(page([refund('r2', 'B')])),
    ];
    const withLookup = (getOrders: () => unknown, pages = twoPages()) => {
      const lookup = vi.fn(getOrders);
      const { connector } = fakeConnector(pages);
      return { lookup, connector: { ...connector, getOrders: lookup } as unknown as TallyConnector };
    };
    const allCountedWithoutNumbers = (read: ReturnType<typeof useStoreRefundsInRange>) => {
      expect(read).toMatchObject({ complete: true, error: null, progress: null, unscoped: [] });
      expect(ids(read.refunds)).toEqual(['r1', 'r2']);
      for (const row of read.refunds!) expect('orderReference' in row).toBe(false);
    };
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    it('GO19 a lookup that throws at once leaves only the numbers out', async () => {
      const { lookup, connector } = withLookup(() => { throw new Error('no such call'); });
      const { result } = render(connector);
      await waitFor(() => expect(result.current.progress).toBeNull());
      allCountedWithoutNumbers(result.current);
      expect(lookup).toHaveBeenCalledTimes(2);
    });

    it.each([['undefined', undefined], ['null', null], ['an object', { A: {} }]])(
      'GO20 a lookup that answers %s leaves only the numbers out', async (_name, answer) => {
        const { connector } = withLookup(() => Promise.resolve(answer));
        const { result } = render(connector);
        await waitFor(() => expect(result.current.progress).toBeNull());
        allCountedWithoutNumbers(result.current);
      });

    it('GO21 a lookup that never answers holds the read for 15 seconds once, and no later page asks again', async () => {
      vi.useFakeTimers();
      try {
        const { lookup, connector } = withLookup(() => new Promise(() => {}));
        const { result } = render(connector);
        await wait(14_999);
        expect(result.current.complete).toBe(false);
        await wait(1);
        allCountedWithoutNumbers(result.current);
        expect(lookup).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('GO22 a lookup that answers within 15 seconds gives its numbers', async () => {
      vi.useFakeTimers();
      try {
        const { connector } = withLookup(
          () => new Promise((resolve) => { setTimeout(() => resolve([{ ...storeOrder('A'), reference: '1042' }]), 14_000); }),
          [Promise.resolve(page([refund('r1', 'A')]))],
        );
        const { result } = render(connector);
        await wait(14_000);
        expect(result.current).toMatchObject({ complete: true, refunds: [{ id: 'r1', orderReference: '1042' }] });
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('GO23 with a scope a lookup that throws at once still stops the read', async () => {
      const { connector } = withLookup(() => { throw new Error('no such call'); });
      const { result } = render(connector, { ...query, scope: { registerId: '5' } });
      await waitFor(() => expect(result.current.error).toEqual(new Error('no such call')));
      expect(result.current.complete).toBe(false);
    });

    it('GO24 with a scope a lookup is waited for, however long it takes', async () => {
      vi.useFakeTimers();
      try {
        const answer = deferred<StoreOrder[]>();
        const { connector } = withLookup(() => answer.promise, [Promise.resolve(page([refund('r1', 'A')]))]);
        const { result } = render(connector, { ...query, scope: { registerId: '5' } });
        await wait(60_000);
        expect(result.current).toMatchObject({ complete: false, error: null, unscoped: [] });
        await act(async () => { answer.resolve([storeOrder('A', '5')]); });
        expect(result.current).toMatchObject({ complete: true, refunds: [{ id: 'r1' }] });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('H12 calls nothing without listRefunds, and is idle without a connector, context or query', async () => {
    const { listRefunds, connector } = fakeConnector([]);
    const none = renderHook(() => useStoreRefundsInRange({} as TallyConnector, context, query));
    const idle = [
      renderHook(() => useStoreRefundsInRange(connector, context, null)),
      renderHook(() => useStoreRefundsInRange(connector, null, query)),
      renderHook(() => useStoreRefundsInRange(null, context, query)),
    ];
    await act(async () => {});
    expect(none.result.current).toEqual(NO_DATED);
    for (const { result } of idle) expect(result.current).toEqual(IDLE);
    expect(listRefunds).not.toHaveBeenCalled();
  });

  it('H13 starts again on a new query value, shows no old row, and ignores an equal object', async () => {
    const q1Page1 = deferred<StoreRefundPage>();
    const { listRefunds, connector } = fakeConnector([q1Page1.promise, deferred<StoreRefundPage>().promise]);
    const q2: StoreRefundsRangeQuery = { ...query, currency: 'EUR' };
    const { result, rerender } = renderHook(({ q }) => useStoreRefundsInRange(connector, context, q), {
      initialProps: { q: query },
    });
    await waitFor(() => expect(listRefunds).toHaveBeenCalledTimes(1));
    await act(async () => q1Page1.resolve(page([refund('r1')], { hasMore: true })));
    expect(ids(result.current.refunds)).toEqual(['r1']);

    rerender({ q: q2 });
    expect(result.current).toEqual(STARTING);
    await waitFor(() => expect(listRefunds).toHaveBeenCalledTimes(3));
    expect(listRefunds).toHaveBeenLastCalledWith(context, expect.objectContaining({ page: 1 }));
    rerender({ q: { ...q2 } });
    await act(async () => {});
    expect(listRefunds).toHaveBeenCalledTimes(3);
  });

  it('H13c ignores the orders of an abandoned read that resolve after the new query starts', async () => {
    const old = deferred<StoreOrder[]>();
    const { getOrders, connector } = fakeConnector(
      [Promise.resolve(page([refund('r1', 'A')])), Promise.resolve(page([refund('r2', 'B')]))],
      [() => old.promise, () => Promise.resolve([storeOrder('B', '5')])],
    );
    const q1: StoreRefundsRangeQuery = { ...query, scope: { registerId: '5' } };
    const q2: StoreRefundsRangeQuery = { ...q1, timezone: 'Europe/Berlin' };
    const { result, rerender } = renderHook(({ q }) => useStoreRefundsInRange(connector, context, q), {
      initialProps: { q: q1 },
    });
    await waitFor(() => expect(getOrders).toHaveBeenCalledTimes(1));
    rerender({ q: q2 });
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(ids(result.current.refunds)).toEqual(['r2']);

    await act(async () => old.resolve([storeOrder('A', '5')]));
    expect(ids(result.current.refunds)).toEqual(['r2']);
    expect(result.current.complete).toBe(true);
  });

  it('H13b makes one page-1 call under StrictMode and none after unmount', async () => {
    const page1 = deferred<StoreRefundPage>();
    const { listRefunds, connector } = fakeConnector([page1.promise]);
    const { unmount } = renderHook(() => useStoreRefundsInRange(connector, context, query), { wrapper: StrictMode });
    await act(async () => {});
    expect(listRefunds).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => page1.resolve(page([refund('r1')], { hasMore: true })));
    expect(listRefunds).toHaveBeenCalledTimes(1);
  });
});

describe('useStoreRefundsInRange reason', () => {
  it("P3 carries a store refund's reason as given, and sets no reason key for '', '   ' or none", async () => {
    const { connector } = fakeConnector([Promise.resolve(page([
      { ...refund('r1'), reason: 'Damaged' }, { ...refund('r2'), reason: '' }, { ...refund('r3'), reason: '   ' }, refund('r4'),
      { ...refund('r5'), reason: ' Wrong size ' },
    ]))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    const rows = result.current.refunds!;
    expect(rows[0].reason).toBe('Damaged');
    expect(rows[4].reason).toBe(' Wrong size ');
    for (const row of rows.slice(1, 4)) expect(row).not.toHaveProperty('reason');
  });
});

describe('useStoreRefundsInRange rows that cannot be counted', () => {
  const register5 = { ...query, scope: { registerId: '5' } };
  const bad = (id = 'bad', orderId = 'A', currency = 'USD') => refund(id, orderId, -1000, currency);
  /** Reads the pages with the real hook, then builds the report with and without the read's `unreadable`. */
  async function report(pages: StoreRefundPage[], q = query, orders?: StoreOrder[]) {
    const { connector } = fakeConnector(pages.map((item) => Promise.resolve(item)), orders);
    const { result } = render(connector, q);
    await waitFor(() => expect(result.current.complete).toBe(true));
    const input = { range: q.range, timezone: q.timezone, orders: [], refunds: result.current.refunds };
    return { read: result.current, figures: salesFigures(input), passed: salesFigures({ ...input, unreadableRefunds: result.current.unreadable }) };
  }

  it('U1 keeps a minus without a kind in refunds, so the report names it', async () => {
    const { read, figures } = await report([page([bad()])]);
    expect(read.refunds).toEqual([{ id: 'bad', orderId: 'A', at: AT, amountMinor: -1000 }]);
    expect(read.unreadable).toBe(0);
    expect(figures.totals.uncountedRefunds).toBe(1);
  });

  it('U2 keeps a bad row between two good ones and sums only the good ones', async () => {
    const { read, figures } = await report([page([refund('r1', 'A', 1000), bad(), refund('r2', 'A', 500)])]);
    expect(ids(read.refunds)).toEqual(['r1', 'bad', 'r2']);
    expect(read.unreadable).toBe(0);
    expect(figures.refunds).toMatchObject({ count: 2, amountMinor: 1500 });
    expect(figures.totals).toMatchObject({ uncountedRefunds: 1, refundsMinor: 1500, grossAfterRefundsMinor: -1500 });
  });

  it.each([
    ['an unknown kind', { kind: 'future', amountMinor: 1000 }],
    ['an empty kind', { kind: '', amountMinor: 1000 }],
    ['a correction above zero', { kind: 'correction', amountMinor: 1000 }],
    ['a fraction', { amountMinor: 10.5 }],
    ['NaN', { amountMinor: NaN }],
  ])('U3 keeps a row with %s as the store sent it', async (_, sent) => {
    const { read, figures } = await report([page([{ ...refund('bad'), ...sent } as StoreRefund])]);
    expect(read.refunds).toStrictEqual([{ id: 'bad', orderId: 'A', at: AT, ...sent }]);
    expect(read.unreadable).toBe(0);
    expect(figures.refunds).toMatchObject({ count: 0, amountMinor: 0 });
    expect(figures.totals).toMatchObject({ uncountedRefunds: 1, refundsMinor: 0 });
  });

  it('U4 leaves a bad row of another register out of every list and count', async () => {
    const { read, passed } = await report([page([bad('bad', 'B')])], register5, [storeOrder('B', '6')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 0, unscoped: [], otherCurrency: [] });
    expect(passed.totals).not.toHaveProperty('uncountedRefunds');
  });

  it('U5 counts a bad row it cannot place as unreadable, not as unscoped', async () => {
    const { read, passed } = await report([page([bad('gone', 'D'), bad('no-register', 'C')])], register5, [storeOrder('C')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 2, unscoped: [] });
    expect(passed.totals.uncountedRefunds).toBe(2);
  });

  it('U6 keeps a bad row of this register with its order number and reason', async () => {
    const { read, figures } = await report([page([{ ...bad(), reason: 'Damaged' }])], register5, [{ ...storeOrder('A', '5'), reference: '1042' }]);
    expect(read.refunds).toEqual([{ id: 'bad', orderId: 'A', at: AT, amountMinor: -1000, orderReference: '1042', reason: 'Damaged' }]);
    expect(read.unreadable).toBe(0);
    expect(figures.totals.uncountedRefunds).toBe(1);
  });

  it('U7 counts a bad row in another currency as unreadable, not as otherCurrency', async () => {
    const { read, passed } = await report([page([bad('bad', 'A', 'EUR')])]);
    expect(read).toMatchObject({ refunds: [], unreadable: 1, otherCurrency: [] });
    expect(passed.totals.uncountedRefunds).toBe(1);
  });

  it("U8 adds the connector's unreadable rows to the bad row in the report", async () => {
    const { read, passed } = await report([page([bad()], { unreadable: 2 })]);
    expect(ids(read.refunds)).toEqual(['bad']);
    expect(read.unreadable).toBe(2);
    expect(passed.totals.uncountedRefunds).toBe(3);
  });

  it('U9 keeps a bad row sent on two pages once', async () => {
    const { read, figures } = await report([page([bad()], { hasMore: true }), page([bad()])]);
    expect(ids(read.refunds)).toEqual(['bad']);
    expect(read.unreadable).toBe(0);
    expect(figures.totals.uncountedRefunds).toBe(1);
  });

  it.each([['V1', undefined, 1], ['V2', 2, 3]])('%s counts the unreadable row alone on the last page', async (_, onPage1, unreadable) => {
    const { read } = await report([
      page([refund('r1')], { unreadable: onPage1, hasMore: true }), page([], { unreadable: 1 }),
    ]);
    expect(read).toMatchObject({ unreadable, complete: true, error: null });
    expect(ids(read.refunds)).toEqual(['r1']);
  });

  it('V3 stops on an empty page with hasMore, its unreadable row not counted', async () => {
    const { connector } = fakeConnector([
      Promise.resolve(page([refund('r1')], { hasMore: true })), Promise.resolve(page([], { unreadable: 1, hasMore: true })),
    ]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect((result.current.error as Error).message).toBe(STALLED);
    expect(result.current).toMatchObject({ unreadable: 0, complete: false });
  });

  it('V4 names the unreadable row alone on the last page when every refund is of another register', async () => {
    const { read, passed } = await report(
      [page([refund('r1', 'B')], { hasMore: true }), page([], { unreadable: 1 })], register5, [storeOrder('B', '6')],
    );
    expect(read.refunds).toEqual([]);
    expect(passed.totals.uncountedRefunds).toBe(1);
  });

  it.each([undefined, null, 'garbage', '2026-11-10T10:00:00+00:00'])('V5 counts a bad row dated %s as unreadable, so the report does not throw', async (refundedAt) => {
    const { read, passed } = await report([page([{ ...refund('bad', 'A', -5), refundedAt } as StoreRefund])]);
    expect(read).toMatchObject({ refunds: [], unreadable: 1, unscoped: [], otherCurrency: [] });
    expect(passed.totals.uncountedRefunds).toBe(1);
  });

  it('V6 keeps a bad row whose date has no Z', async () => {
    const { read, figures } = await report([page([{ ...bad(), refundedAt: '2026-11-10T10:00:00' }])]);
    expect(ids(read.refunds)).toEqual(['bad']);
    expect(read.unreadable).toBe(0);
    expect(figures.totals.uncountedRefunds).toBe(1);
  });

  it('V7 leaves a bad row with a bad date of another register out of every list and count', async () => {
    const { read } = await report([page([{ ...bad('bad', 'B'), refundedAt: 'garbage' }])], register5, [storeOrder('B', '6')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 0, unscoped: [], otherCurrency: [] });
  });

  it.each(['1000', undefined, null])('V8 keeps a row whose amount is not a number (%j), in no sum', async (amountMinor) => {
    const { read, figures } = await report([page([{ ...refund('bad'), amountMinor } as unknown as StoreRefund])]);
    expect(ids(read.refunds)).toEqual(['bad']);
    expect(read.unreadable).toBe(0);
    expect(figures.refunds).toMatchObject({ count: 0, amountMinor: 0 });
    expect(figures.totals).toMatchObject({ uncountedRefunds: 1, refundsMinor: 0, grossAfterRefundsMinor: 0 });
  });

  it('V9 leaves a bad row in another currency and of another register out of every list and count', async () => {
    const { read } = await report([page([bad('bad', 'B', 'EUR')])], register5, [storeOrder('B', '6')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 0, unscoped: [], otherCurrency: [] });
  });

  it.each([{ cashierId: '7' }, { storeId: '1' }])('V10 counts a bad row whose order lacks the scope field as unreadable: %j', async (scope) => {
    const { read } = await report([page([bad()])], { ...query, scope }, [storeOrder('A', '5')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 1, unscoped: [] });
  });

  it('W1 counts an unreadable row next to a repeated refund on the last page', async () => {
    const { read, passed } = await report([page([refund('r1')], { unreadable: 0, hasMore: true }), page([refund('r1')], { unreadable: 1 })]);
    expect(read).toMatchObject({ unreadable: 1, complete: true, error: null });
    expect(ids(read.refunds)).toEqual(['r1']);
    expect(passed.refunds).toMatchObject({ count: 1, amountMinor: 100 });
    expect(passed.totals.uncountedRefunds).toBe(1);
  });

  it.each([[0, 1, 1], [1, 2, 2]])('W2 counts it next to a repeated orphan: page 1 reports %i, the last page %i, together %i', async (onPage1, onLast, unreadable) => {
    const { read } = await report([
      page([], { orphans: [orphan('o1')], unreadable: onPage1, hasMore: true }), page([], { orphans: [orphan('o1')], unreadable: onLast }),
    ]);
    expect(read).toMatchObject({ unreadable, complete: true, error: null });
    expect(ids(read.orphans)).toEqual(['o1']);
  });

  it('W4 does not take a bad row the hook counted itself for one the store reported', async () => {
    const { read } = await report([
      page([refund('r1'), { ...bad(), refundedAt: 'garbage' }], { unreadable: 0, hasMore: true }), page([refund('r1')], { unreadable: 1 }),
    ]);
    expect(read).toMatchObject({ unreadable: 2, complete: true, error: null });
    expect(ids(read.refunds)).toEqual(['r1']);
  });

  it.each([[0, 3], [2, 5]])('W5 counts every unreadable row of a last page with no row at all, after page 1 reports %i: %i', async (onPage1, unreadable) => {
    const { read } = await report([page([refund('r1')], { unreadable: onPage1, hasMore: true }), page([], { unreadable: 3 })]);
    expect(read).toMatchObject({ unreadable, complete: true, error: null });
  });

  it('W6 keeps a good amount whose date cannot be read in refunds', async () => {
    const { connector } = fakeConnector([Promise.resolve(page([{ ...refund('r1'), refundedAt: 'garbage' }]))]);
    const { result } = render(connector);
    await waitFor(() => expect(result.current.complete).toBe(true));
    expect(result.current.refunds).toEqual([{ id: 'r1', orderId: 'A', at: 'garbage', amountMinor: 100 }]);
    expect(result.current).toMatchObject({ otherCurrency: [], unreadable: 0 });
  });

  it('W7 keeps a bad row whose date has a space instead of T in refunds', async () => {
    const { read, figures } = await report([page([{ ...bad(), refundedAt: '2026-11-11 09:00:00' }])]);
    expect(ids(read.refunds)).toEqual(['bad']);
    expect(read.unreadable).toBe(0);
    expect(figures.totals.uncountedRefunds).toBe(1);
  });

  it('W15 a last page with a repeated refund and a new orphan adds its whole unreadable count', async () => {
    const { read } = await report([
      page([refund('r1')], { unreadable: 1, hasMore: true }), page([refund('r1')], { orphans: [orphan('o1')], unreadable: 1 }),
    ]);
    expect(read).toMatchObject({ unreadable: 2, complete: true, error: null });
    expect(ids(read.orphans)).toEqual(['o1']);
  });

  it('W16 does not take a bad row it could not place in the scope for one the store reported', async () => {
    const { read } = await report([
      page([refund('r1'), bad()], { unreadable: 0, hasMore: true }), page([refund('r1')], { unreadable: 1 }),
    ], { ...query, scope: { cashierId: '7' } }, [storeOrder('A', '5')]);
    expect(read).toMatchObject({ refunds: [], unreadable: 2, complete: true, error: null });
  });

  it('W8 takes away what every page before the last one added, not page 1 alone', async () => {
    const { read } = await report([
      page([refund('r1')], { unreadable: 1, hasMore: true }),
      page([refund('r2')], { unreadable: 1, hasMore: true }),
      page([refund('r2')], { unreadable: 3 }),
    ]);
    expect(read).toMatchObject({ unreadable: 3, complete: true, error: null });
    expect(ids(read.refunds)).toEqual(['r1', 'r2']);
  });
});
