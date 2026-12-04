import { act, renderHook, waitFor } from '@testing-library/react';
import { ConnectorUnauthorizedError, type ClosureReads, type Correction, type StoreClosure, type SyncContext, type TallyConnector } from '@tallyui/core';
import { expect, it, vi } from 'vitest';
import type { Closure } from './schemas';
import { useClosureRows, type ClosureRowsOptions } from './use-closure-rows';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const today = '2026-09-17';
const scope = { from: '2026-09-01', to: today, registerId: 'r1' };
const closure: StoreClosure = {
  id: 'c1', registerId: 'r1', sessionId: 's1', number: 1, reason: 'end_of_day', businessDay: today,
  openedAt: `${today}T08:00:00Z`, closedAt: `${today}T17:00:00Z`, printCount: 0, unsyncedCount: 0,
};
const correction: Correction = { id: 8, type: 'recount', reason: '', created_at: closure.closedAt,
  actor: { id: 'ana', name: 'Ana' }, approver: null, figures: { counted: { cash: 100 } } };
const local: Closure = {
  id: 'device', server_closure_id: 'c1', register_id: 'r1', session_id: 's1', number: 1, business_day: today,
  opened_at: closure.openedAt, closed_at: closure.closedAt, print_count: 0, unsynced_count: 0, unsynced_total_minor: 0,
  till_expected: {}, expected: {}, counted: {}, variance: {}, period_sales_total_minor: 0, period_refunds_total_minor: 0,
  perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0, software_version: '1', breakdowns: {}, order_ids: [], movement_ids: [],
};

function setup() {
  const list = vi.fn<ClosureReads['list']>().mockResolvedValue({ items: [closure], hasMore: false });
  const get = vi.fn<ClosureReads['get']>().mockResolvedValue(null);
  const connector = { closures: { list, get } } as unknown as TallyConnector;
  const options: ClosureRowsOptions = { connector, context, scope, today, timezone: 'UTC', local: [], online: true };
  return { list, get, options };
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Value>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

it('pages closures.list 50 at a time and loadMore reads the next page', async () => {
  const { list, options } = setup();
  list.mockResolvedValueOnce({ items: [closure], hasMore: true })
    .mockResolvedValueOnce({ items: [{ ...closure, id: 'c2' }], hasMore: false });
  const { result } = renderHook(() => useClosureRows(options));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  const query = { registerId: 'r1', after: scope.from, before: scope.to, page: 1, perPage: 50 };
  expect(list).toHaveBeenCalledExactlyOnceWith(context, query);
  expect(result.current.rows.map(row => row.closure.id)).toEqual(['c1']);
  await act(() => result.current.loadMore());
  expect(list).toHaveBeenNthCalledWith(2, context, { ...query, page: 2 });
  expect(result.current.rows.map(row => row.closure.id)).toEqual(['c1', 'c2']);
  expect(result.current).toMatchObject({ status: 'ready', hasMore: false });
});

it('fills pages for the cashier filter until enough rows show or the store has no more', async () => {
  const { list, options } = setup();
  const second = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockResolvedValueOnce({ items: [closure], hasMore: true }).mockReturnValueOnce(second.promise);
  const statuses: string[] = [];
  const { result } = renderHook(() => {
    const state = useClosureRows({ ...options, scope: { ...scope, cashier: 'ana' } });
    statuses.push(state.status);
    return state;
  });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  expect(list.mock.calls[1][1]?.page).toBe(2);
  expect(new Set(statuses)).toEqual(new Set(['loading']));
  expect(result.current).toMatchObject({ rows: [], hasMore: false });
  const match = { ...closure, id: 'match', closedBy: { id: 'ana' } };
  await act(async () => second.resolve({ items: [match], hasMore: false }));
  expect(result.current).toMatchObject({ rows: [{ closure: match }], status: 'ready', hasMore: false });
});

it("fills pages when storeId hides another store's rows", async () => {
  const { list, options } = setup();
  const second = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockResolvedValueOnce({ items: [{ ...closure, storeId: 'store-b' }], hasMore: true }).mockReturnValueOnce(second.promise);
  const { result } = renderHook(() => useClosureRows({ ...options, storeId: 'store-a' }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  expect(list.mock.calls[1][1]?.page).toBe(2);
  expect(result.current).toMatchObject({ rows: [], status: 'loading', hasMore: false });
  await act(async () => second.resolve({ items: [{ ...closure, id: 'c2', storeId: 'store-a' }], hasMore: false }));
  expect(result.current.rows.map(row => row.closure.id)).toEqual(['c2']);
  expect(result.current).toMatchObject({ status: 'ready', hasMore: false });
});

it('a storeId change drops the old page and reads page 1 again', async () => {
  const { list, options } = setup();
  const first = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockReturnValueOnce(first.promise);
  const { result, rerender } = renderHook(({ storeId }) => useClosureRows({ ...options, storeId }),
    { initialProps: { storeId: 'store-a' } });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  rerender({ storeId: 'store-b' });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => first.resolve({ items: [{ ...closure, id: 'stale' }], hasMore: false }));
  expect(list.mock.calls.map(([, query]) => query?.page)).toEqual([1, 1]);
  expect(result.current.rows.map(row => row.closure.id)).toEqual(['c1']);
});

it('reads corrections for corrected rows, at most 3 at a time', async () => {
  const { list, get, options } = setup();
  const items = Array.from({ length: 5 }, (_, index) => ({ ...closure, id: String(index), correctionsCount: 1 }));
  list.mockResolvedValue({ items, hasMore: false });
  const pending = items.map(() => deferred<StoreClosure>());
  get.mockImplementation((_, id) => pending[Number(id)].promise);
  const { result } = renderHook(() => useClosureRows(options));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  expect(get.mock.calls).toEqual(items.slice(0, 3).map(item => [context, item.id]));
  for (const [index, item] of items.entries()) {
    const corrections = [{ ...correction, id: index + 1 }];
    await act(async () => pending[index].resolve({ ...item, corrections }));
    expect(get).toHaveBeenCalledTimes(Math.min(4 + index, items.length));
    expect(result.current.rows[index].closure.corrections).toEqual(corrections);
  }
});

it('a page read in flight across an offline flip is ignored and page 2 is still read', async () => {
  const { list, options } = setup();
  const first = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  const second = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    .mockResolvedValueOnce({ items: [{ ...closure, id: 'c2' }], hasMore: false });
  const { result, rerender } = renderHook(({ online }) => useClosureRows({ ...options, online }),
    { initialProps: { online: true } });
  rerender({ online: false });
  rerender({ online: true });
  expect(list.mock.calls.map(([, query]) => query?.page)).toEqual([1, 1]);
  const page = { items: [closure], hasMore: true };
  await act(async () => first.resolve(page));
  expect(result.current.status).toBe('loading');
  expect(result.current.rows).toEqual([]);
  await act(async () => second.resolve(page));
  await act(() => result.current.loadMore());
  expect(list.mock.calls.map(([, query]) => query?.page)).toEqual([1, 1, 2]);
  expect(result.current.rows.map(row => row.closure.id)).toEqual(['c1', 'c2']);
});

it('a correction read that fails is read again after coming back online', async () => {
  const { get, list, options } = setup();
  list.mockResolvedValue({ items: [{ ...closure, correctionsCount: 1 }], hasMore: false });
  get.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce({ ...closure, corrections: [correction] });
  const { result, rerender } = renderHook(({ online }) => useClosureRows({ ...options, online }),
    { initialProps: { online: true } });
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  rerender({ online: true });
  expect(result.current.rows[0].closure.corrections).toBeUndefined();
  expect(get).toHaveBeenCalledTimes(1);
  rerender({ online: false });
  rerender({ online: true });
  await waitFor(() => expect(result.current.rows[0]?.closure.corrections).toEqual([correction]));
  expect(get).toHaveBeenCalledTimes(2);
});

it('a correction answer from before an offline flip is dropped and read again', async () => {
  const { get, list, options } = setup();
  list.mockResolvedValue({ items: [{ ...closure, correctionsCount: 1 }], hasMore: false });
  const first = deferred<StoreClosure>();
  const second = deferred<StoreClosure>();
  get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { result, rerender } = renderHook(({ online }) => useClosureRows({ ...options, online }),
    { initialProps: { online: true } });
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  rerender({ online: false });
  rerender({ online: true });
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  await act(async () => second.resolve({ ...closure, corrections: [correction] }));
  await act(async () => first.reject(new Error('stale')));
  expect(result.current.rows[0].closure.corrections).toEqual([correction]);
  expect(get).toHaveBeenCalledTimes(2);
});

it('a connector or context change drops the old page and reads page 1 again', async () => {
  const { list, options } = setup();
  const first = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockReturnValueOnce(first.promise);
  const { result, rerender } = renderHook(props => useClosureRows({ ...options, context: props.context }),
    { initialProps: { context } });
  const replacement = { ...context, headers: { Authorization: 'new' } };
  rerender({ context: replacement });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => first.resolve({ items: [{ ...closure, id: 'stale' }], hasMore: true }));
  expect(result.current.rows.map(row => row.closure)).toEqual([closure]);
  expect(list).toHaveBeenNthCalledWith(2, replacement, expect.objectContaining({ page: 1 }));
});

it('the cashier fill stops once enough rows show', async () => {
  const { list, options } = setup();
  const items = Array.from({ length: 50 }, (_, index) => ({ ...closure, id: String(index), closedBy: { id: 'ana' } }));
  list.mockResolvedValueOnce({ items, hasMore: true });
  const { result } = renderHook(() => useClosureRows({ ...options, scope: { ...scope, cashier: 'ana' } }));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.rows).toHaveLength(50);
  expect(result.current.hasMore).toBe(true);
  expect(list).toHaveBeenCalledTimes(1);
});

it('offline it is unavailable and names the rows this device does not hold', async () => {
  const { list, options } = setup();
  list.mockResolvedValue({ items: [closure, { ...closure, id: 'remote' }], hasMore: true });
  const { result, rerender } = renderHook(({ online }) => useClosureRows({ ...options, online, local: [local] }),
    { initialProps: { online: true } });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.unavailableIds.size).toBe(0);
  rerender({ online: false });
  expect(result.current.status).toBe('unavailable');
  expect(result.current.unavailableIds).toEqual(new Set(['remote']));
  await act(() => result.current.loadMore());
  expect(list).toHaveBeenCalledTimes(1);
});

it('a refused read is denied and loadMore stays quiet', async () => {
  const { list, options } = setup();
  list.mockRejectedValue(new ConnectorUnauthorizedError('no', 403));
  const { result } = renderHook(() => useClosureRows(options));
  await waitFor(() => expect(result.current.status).toBe('denied'));
  await act(() => result.current.loadMore());
  expect(list).toHaveBeenCalledTimes(1);
  expect(result.current.hasMore).toBe(false);
});

it('one failed list read hands the cards its Retry', async () => {
  const { list, options } = setup();
  list.mockRejectedValueOnce(new Error('boom'));
  const { result } = renderHook(() => useClosureRows(options));
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.retry).toBe(result.current.loadMore);
  await act(() => result.current.retry());
  expect(list.mock.calls.map(([, query]) => query?.page)).toEqual([1, 1]);
  expect(result.current).toMatchObject({ status: 'ready', rows: [{ closure }] });
});

it("without closures it lists today's local rows for the bound register and never reads the store", async () => {
  const { list, get, options } = setup();
  const connector = {} as TallyConnector;
  const { result } = renderHook(() => useClosureRows({ ...options, connector, boundRegisterId: 'r1',
    scope: { ...scope, registerId: 'r2' }, local: [{ ...local, server_closure_id: 'older', business_day: '2026-09-16' },
      { ...local, server_closure_id: 'other', register_id: 'r2' }, local] }));
  expect(result.current.scope).toMatchObject({ from: today, to: today, registerId: 'r1' });
  expect(result.current).toMatchObject({ status: 'ready', hasMore: false, rows: [{ closure: { id: 'c1' } }] });
  await act(() => result.current.loadMore());
  expect(list).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

it("a scope change drops the old scope's page", async () => {
  const { list, options } = setup();
  const first = deferred<Awaited<ReturnType<ClosureReads['list']>>>();
  list.mockReturnValueOnce(first.promise);
  const { result, rerender } = renderHook(({ from }) => useClosureRows({ ...options, scope: { ...scope, from } }),
    { initialProps: { from: scope.from } });
  rerender({ from: today });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => first.resolve({ items: [{ ...closure, id: 'stale' }], hasMore: true }));
  expect(result.current).toMatchObject({ scope: { from: today }, hasMore: false, rows: [{ closure }] });
  expect(list.mock.calls.map(([, query]) => query?.page)).toEqual([1, 1]);
});

it("refreshRow replaces the row with the store's detail", async () => {
  const { get, options } = setup();
  const detail = { ...closure, printCount: 4, counted: { cash: 200 } };
  get.mockResolvedValue(detail);
  const { result } = renderHook(() => useClosureRows(options));
  await waitFor(() => expect(result.current.rows[0]?.closure).toEqual(closure));
  await act(() => result.current.refreshRow('c1'));
  expect(get).toHaveBeenCalledExactlyOnceWith(context, 'c1');
  expect(result.current.rows).toEqual([{ closure: detail, day: today, unsynced: false }]);
});
