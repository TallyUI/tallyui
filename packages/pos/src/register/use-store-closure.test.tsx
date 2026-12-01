import { act, renderHook, waitFor } from '@testing-library/react';
import type { ClosureReads, StoreClosure, SyncContext, TallyConnector } from '@tallyui/core';
import { describe, expect, it, vi } from 'vitest';
import { useStoreClosure } from './use-store-closure';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const closure: StoreClosure = {
  id: 'c1', number: 1, registerId: 'r1', sessionId: 's1', reason: '', openedAt: '', closedAt: '', printCount: 0, unsyncedCount: 0,
};
function setup() {
  const get = vi.fn<ClosureReads['get']>().mockResolvedValue(closure);
  const last = vi.fn<ClosureReads['last']>().mockResolvedValue(closure);
  return { get, last, connector: { closures: { get, last } } as unknown as TallyConnector };
}
function deferred() {
  let resolve!: (value: StoreClosure) => void;
  const promise = new Promise<StoreClosure>(done => { resolve = done; });
  return { promise, resolve };
}

describe('useStoreClosure', () => {
  it('S1: gets the closure by id', async () => {
    const { get, last, connector } = setup();
    const { result } = renderHook(() => useStoreClosure(connector, context, { id: 'c1' }));
    expect(result.current).toMatchObject({ closure: null, loading: true });
    await waitFor(() => expect(result.current).toMatchObject({ closure, loading: false, error: undefined }));
    expect(get).toHaveBeenCalledExactlyOnceWith(context, 'c1');
    expect(last).not.toHaveBeenCalled();
  });
  it('S2: follows last with get to read corrections', async () => {
    const { get, last, connector } = setup();
    const detailed: StoreClosure = { ...closure, corrections: [{ type: 'recount', id: 1, created_at: '', reason: 'note',
      actor: { id: '1', name: 'Ana' }, approver: null, figures: { counted: { cash: 100 } } }] };
    get.mockResolvedValue(detailed);
    const { result } = renderHook(() => useStoreClosure(connector, context, { last: 'r1' }));
    await waitFor(() => expect(result.current.closure).toEqual(detailed));
    expect(last).toHaveBeenCalledExactlyOnceWith(context, 'r1');
    expect(get).toHaveBeenCalledExactlyOnceWith(context, 'c1');
  });
  it('S2: a register with no last closure needs no get', async () => {
    const { get, last, connector } = setup();
    last.mockResolvedValue(null);
    const { result } = renderHook(() => useStoreClosure(connector, context, { last: 'r1' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.closure).toBeNull();
    expect(last).toHaveBeenCalledExactlyOnceWith(context, 'r1');
    expect(get).not.toHaveBeenCalled();
  });
  it('S3: no closures, context or target means no read', () => {
    const { get, last, connector } = setup();
    const idle = { closure: null, loading: false };
    expect(renderHook(() => useStoreClosure({} as TallyConnector, context, { id: 'c1' })).result.current).toMatchObject(idle);
    expect(renderHook(() => useStoreClosure(connector, null, { id: 'c1' })).result.current).toMatchObject(idle);
    expect(renderHook(() => useStoreClosure(connector, context, null)).result.current).toMatchObject(idle);
    expect(get).not.toHaveBeenCalled();
    expect(last).not.toHaveBeenCalled();
  });
  it('S4: a later target wins even if the earlier read resolves last', async () => {
    const { get, connector } = setup();
    const first = deferred(), second = deferred();
    get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ id }) => useStoreClosure(connector, context, { id }), { initialProps: { id: 'a' } });
    rerender({ id: 'b' });
    const latest = { ...closure, id: 'b' };
    await act(async () => second.resolve(latest));
    expect(result.current.closure).toBe(latest);
    await act(async () => first.resolve({ ...closure, id: 'a' }));
    expect(result.current.closure).toBe(latest);
  });
  it('S5: an equivalent target object does not read again', async () => {
    const { get, connector } = setup();
    const { result, rerender } = renderHook(() => useStoreClosure(connector, context, { id: 'c1' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('S6: refetch resolves after failure, retains the same closure and clears error on recovery', async () => {
    const { get, connector } = setup();
    const { result } = renderHook(() => useStoreClosure(connector, context, { id: 'c1' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const offline = new Error('offline');
    get.mockRejectedValueOnce(offline);
    await act(async () => { await expect(result.current.refetch()).resolves.toBeUndefined(); });
    expect(result.current).toMatchObject({ closure, loading: false, error: offline });
    const updated = { ...closure, printCount: 1 };
    get.mockResolvedValueOnce(updated);
    await act(async () => { await result.current.refetch(); });
    expect(result.current).toMatchObject({ closure: updated, loading: false, error: undefined });
    expect(get).toHaveBeenCalledTimes(3);
  });
  it('settles a superseded refetch without carrying the old closure into a failed read', async () => {
    const { get, connector } = setup();
    const { result, rerender } = renderHook(({ id }) => useStoreClosure(connector, context, { id }), { initialProps: { id: 'c1' } });
    await waitFor(() => expect(result.current.closure).toBe(closure));
    const stale = deferred();
    const offline = new Error('offline');
    get.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(offline);
    let refetch!: Promise<void>;
    act(() => { refetch = result.current.refetch(); });
    expect(result.current).toMatchObject({ loading: true, closure });
    rerender({ id: 'other' });
    await act(async () => { await refetch; });
    expect(result.current).toMatchObject({ loading: false, closure: null, error: offline });
    await act(async () => stale.resolve(closure));
    expect(result.current.closure).toBeNull();
  });
  it('S7: a kept refetch reads the new target', async () => {
    const { get, connector } = setup();
    get.mockImplementation(async (_, id) => ({ ...closure, id }));
    const { result, rerender } = renderHook(({ id }) => useStoreClosure(connector, context, { id }), { initialProps: { id: 'a' } });
    const refetch = result.current.refetch;
    rerender({ id: 'b' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => refetch());
    expect(get.mock.calls).toEqual([[context, 'a'], [context, 'b'], [context, 'b']]);
    expect(result.current).toMatchObject({ loading: false, closure: { ...closure, id: 'b' } });
  });
  it('S8: a kept refetch resolves without reading after unmount', async () => {
    const { get, last, connector } = setup();
    const { result, unmount } = renderHook(() => useStoreClosure(connector, context, { last: 'r1' }));
    const refetch = result.current.refetch;
    await waitFor(() => expect(result.current.loading).toBe(false));
    unmount();
    await expect(refetch()).resolves.toBeUndefined();
    expect(last).toHaveBeenCalledExactlyOnceWith(context, 'r1');
    expect(get).toHaveBeenCalledExactlyOnceWith(context, 'c1');
  });
  it('S9: refetch keeps its identity across targets', async () => {
    const { connector } = setup();
    const { result, rerender } = renderHook(({ id }) => useStoreClosure(connector, context, { id }), { initialProps: { id: 'a' } });
    const refetch = result.current.refetch;
    rerender({ id: 'b' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.refetch).toBe(refetch);
  });
  it('S10: keeps the current closure until the refetch settles', async () => {
    const { get, connector } = setup();
    const { result } = renderHook(() => useStoreClosure(connector, context, { id: 'c1' }));
    await waitFor(() => expect(result.current.closure).toBe(closure));
    const pending = deferred();
    get.mockReturnValueOnce(pending.promise);
    act(() => { void result.current.refetch(); });
    expect(result.current).toMatchObject({ loading: true, closure });
    const updated = { ...closure, printCount: 1 };
    await act(async () => pending.resolve(updated));
    expect(result.current).toMatchObject({ loading: false, closure: updated });
  });
  it.each([{ id: '' }, { last: '' }])('S11: an empty target %j stays idle', target => {
    const { get, last, connector } = setup();
    const { result } = renderHook(() => useStoreClosure(connector, context, target));
    expect(result.current).toMatchObject({ closure: null, loading: false });
    expect(get).not.toHaveBeenCalled();
    expect(last).not.toHaveBeenCalled();
  });
});
