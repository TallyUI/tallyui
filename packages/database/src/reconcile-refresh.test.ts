import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addRxPlugin, createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { RxDBDevModePlugin } from 'rxdb/plugins/dev-mode';
import { RxDBLocalDocumentsPlugin } from 'rxdb/plugins/local-documents';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { ConnectorUnauthorizedError, type StockReconcileAdapter, type SyncContext } from '@tallyui/core';

import { BACKGROUND_CHUNK_SIZE as C } from './chunks';
import { startStockReconcile, type StockReconcileState } from './reconcile';
import { STOCK_LEVELS_LAST_PASS, stockLevelsCollection, type StockLevelRow } from './stock-levels';

addRxPlugin(RxDBDevModePlugin);
addRxPlugin(RxDBLocalDocumentsPlugin);

const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
const context: SyncContext = { connectorId: 'test', baseUrl: 'https://example.com', headers: {} };
type Collections = { stock_levels: RxCollection<StockLevelRow> };
const stock = (values: Record<string, unknown>) => new Map(Object.entries(values));

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

describe('refreshStock', () => {
  let db: RxDatabase<Collections>;
  let collection: RxCollection<StockLevelRow>;
  let runner: ReturnType<typeof startStockReconcile>;

  beforeEach(async () => {
    db = await createRxDatabase<Collections>({ name: `refresh_${Math.random().toString(36).slice(2)}`, storage, multiInstance: false });
    await db.addCollections({ stock_levels: stockLevelsCollection });
    collection = db.stock_levels;
    await collection.bulkInsert([
      { id: 'v1', value: [{ onHand: 5 }], updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'v2', value: 3, updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'gone', value: 1, updatedAt: '2026-01-01T00:00:00.000Z' },
    ]);
  });

  afterEach(async () => {
    runner?.stop();
    vi.restoreAllMocks();
    await db?.close();
  });

  const snapshot = async () => Object.fromEntries(
    (await collection.find().exec()).map((d) => [d.id, { rev: d.revision, value: d.value }]),
  );
  const start = (
    fetchForProducts?: StockReconcileAdapter['fetchForProducts'],
    fetchPages: StockReconcileAdapter['fetchPages'] = async function* () { yield stock({ v2: 8 }); },
  ) => {
    const adapter = { fetchPages, fetchForProducts, overlay: () => undefined };
    runner = startStockReconcile({ collection, adapter, context });
    return runner;
  };

  it('S1: writes only changed and new keys and keeps missing rows', async () => {
    const before = await snapshot();
    const { refreshStock } = start(async () => stock({ v1: [{ onHand: 5 }], v2: 7, v3: 4 }));
    expect(await refreshStock(['p'])).toEqual({ read: 3, written: 2 });
    const after = await snapshot();
    expect(after.v1).toEqual(before.v1);
    expect(after.v2.value).toBe(7);
    expect(after.v3.value).toBe(4);
    expect(after.gone).toEqual(before.gone);
  });

  it('S2: neither success nor unauthorised failure changes state or last-pass', async () => {
    const error = new ConnectorUnauthorizedError('sign in', 401);
    const { reconcileStock, refreshStock, state$ } = start(vi.fn()
      .mockResolvedValueOnce(stock({ v2: 6 })).mockRejectedValueOnce(error));
    const { completedAt } = await reconcileStock();
    const last = await collection.getLocal(STOCK_LEVELS_LAST_PASS);
    const states: StockReconcileState[] = [];
    state$.subscribe((state) => states.push({ ...state }));
    await refreshStock(['p']);
    await expect(refreshStock(['p'])).rejects.toBe(error);
    expect(states).toEqual([{ running: false, truncated: false, lastCompletedAt: completedAt }]);
    expect((await collection.getLocal(STOCK_LEVELS_LAST_PASS))?.revision).toBe(last!.revision);
    expect(last!.get('completedAt')).toBe(completedAt);
  });

  it('S3: skips empty requests, keeps unique ids in order and needs adapter support', async () => {
    const fetch = vi.fn(async () => new Map());
    const { refreshStock, stop } = start(fetch);
    expect(await refreshStock([])).toEqual({ read: 0, written: 0 });
    expect(fetch).not.toHaveBeenCalled();
    await refreshStock(['b', 'b', 'a', 'b']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(['b', 'a'], { ...context, signal: expect.any(AbortSignal) });
    await refreshStock(['a', 'a']);
    expect(fetch).toHaveBeenLastCalledWith(['a'], { ...context, signal: expect.any(AbortSignal) });
    stop();
    expect(await start().refreshStock(['p'])).toEqual({ read: 0, written: 0 });
  });

  it('S4: starts and finishes while the pass is waiting for its page', async () => {
    const requested = gate();
    const release = gate();
    const fetch = vi.fn(async () => stock({ v2: 7 }));
    const { reconcileStock, refreshStock } = start(fetch, async function* () {
      requested.open();
      await release.wait;
      yield stock({ v2: 8 });
    });
    const pass = reconcileStock();
    await requested.wait;
    const refresh = refreshStock(['p']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await refresh).toEqual({ read: 1, written: 1 });
    expect((await snapshot()).v2.value).toBe(7);
    release.open();
    await pass;
  });

  it('S5: a later refresh compares against the completed pass write', async () => {
    const writing = gate();
    const release = gate();
    const upsert = collection.bulkUpsert.bind(collection);
    vi.spyOn(collection, 'bulkUpsert').mockImplementationOnce(async (rows) => {
      writing.open();
      await release.wait;
      return upsert(rows);
    });
    const fetch = vi.fn(async () => stock({ v2: 3 }));
    const { reconcileStock, refreshStock } = start(fetch);
    const pass = reconcileStock();
    await writing.wait;
    const refresh = refreshStock(['p']);
    expect(fetch).toHaveBeenCalledTimes(1);
    await fetch.mock.results[0].value;
    release.open();
    await pass;
    expect(await refresh).toEqual({ read: 1, written: 1 });
    expect((await snapshot()).v2.value).toBe(3);
  });

  it('S6: an earlier page cannot overwrite refreshed keys, even an unchanged one', async () => {
    const requested = gate();
    const release = gate();
    const { reconcileStock, refreshStock } = start(async () => stock({ v2: 7, gone: 1 }), async function* () {
      requested.open();
      await release.wait;
      yield stock({ v1: 2, v2: 8, gone: 9 });
    });
    const pass = reconcileStock();
    await requested.wait;
    await refreshStock(['p']);
    release.open();
    expect(await pass).toMatchObject({ written: 1, removed: 0 });
    expect(await snapshot()).toMatchObject({ v1: { value: 2 }, v2: { value: 7 }, gone: { value: 1 } });
  });

  it('S7: a page requested after the refresh wins even when the pass began earlier', async () => {
    const first = gate();
    const release = gate();
    const { reconcileStock, refreshStock } = start(async () => stock({ v2: 7 }), async function* () {
      first.open();
      await release.wait;
      yield stock({ v1: 2 });
      yield stock({ v2: 8 });
    });
    const pass = reconcileStock();
    await first.wait;
    await refreshStock(['p']);
    release.open();
    await pass;
    expect((await snapshot()).v2.value).toBe(8);
  });

  it('S8: an older refresh cannot undo a later pass write or removal', async () => {
    const requested = gate();
    const release = gate();
    const { reconcileStock, refreshStock } = start(async () => {
      requested.open();
      await release.wait;
      return stock({ v2: 7, gone: 2 });
    });
    const refresh = refreshStock(['p']);
    await requested.wait;
    await reconcileStock();
    release.open();
    expect(await refresh).toEqual({ read: 0, written: 0 });
    const after = await snapshot();
    expect(after.v2.value).toBe(8);
    expect(after.gone).toBeUndefined();
  });

  it('S9: a pass keeps a new key refreshed since its first request', async () => {
    const first = gate();
    const release = gate();
    const { reconcileStock, refreshStock } = start(async () => stock({ v3: 7 }), async function* () {
      first.open();
      await release.wait;
      yield stock({ v1: [{ onHand: 5 }] });
      yield stock({ v2: 8 });
    });
    const pass = reconcileStock();
    await first.wait;
    await refreshStock(['p']);
    release.open();
    expect(await pass).toMatchObject({ written: 1, removed: 1 });
    const after = await snapshot();
    expect(after.v3.value).toBe(7);
    expect(after.gone).toBeUndefined();
  });

  it('S10: the second refresh wins when it finishes first', async () => {
    const release = gate();
    const { refreshStock } = start(vi.fn()
      .mockImplementationOnce(async () => { await release.wait; return stock({ v2: 7 }); })
      .mockResolvedValueOnce(stock({ v2: 9 })));
    const first = refreshStock(['p']);
    await refreshStock(['p']);
    release.open();
    expect(await first).toEqual({ read: 0, written: 0 });
    expect((await snapshot()).v2.value).toBe(9);
  });

  it('S11: failed requests and storage sections leave later refreshes and passes usable', async () => {
    const before = await snapshot();
    const { refreshStock, reconcileStock } = start(vi.fn()
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(stock({ v2: 7 })));
    await expect(refreshStock(['p'])).rejects.toThrow('offline');
    expect(await snapshot()).toEqual(before);
    vi.spyOn(collection, 'bulkUpsert').mockRejectedValueOnce(new Error('write failed'));
    await expect(refreshStock(['p'])).rejects.toThrow('write failed');
    expect(await snapshot()).toEqual(before);
    expect(await refreshStock(['p'])).toEqual({ read: 1, written: 1 });
    expect((await snapshot()).v2.value).toBe(7);
    await reconcileStock();
    expect((await snapshot()).v2.value).toBe(8);
  });

  it('S12: stop aborts the open request and rejects later calls without fetching', async () => {
    const before = await snapshot();
    const release = gate();
    const fetch = vi.fn(async (_ids: string[], _ctx: SyncContext) => {
      await release.wait;
      return stock({ v2: 7 });
    });
    const { refreshStock, stop } = start(fetch);
    const pending = refreshStock(['p']);
    stop();
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    release.open();
    await expect(pending).rejects.toThrow();
    await expect(refreshStock(['p'])).rejects.toThrow();
    await expect(refreshStock([])).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await snapshot()).toEqual(before);
  });

  it('S13: writes all rows in chunks of at most BACKGROUND_CHUNK_SIZE', async () => {
    const values = Array.from({ length: C + 7 }, (_, i) => [`k${i}`, i] as const);
    const { refreshStock } = start(async () => new Map(values));
    const writes = vi.spyOn(collection, 'bulkUpsert');
    expect(await refreshStock(['p'])).toEqual({ read: values.length, written: values.length });
    expect(writes.mock.calls.length).toBeGreaterThan(1);
    for (const [rows] of writes.mock.calls) expect(rows.length).toBeLessThanOrEqual(C);
    const after = await snapshot();
    for (const [id, value] of values) expect(after[id].value).toBe(value);
  });

  it('S14: a later full pass can change a refreshed row', async () => {
    const { refreshStock, reconcileStock } = start(async () => stock({ v2: 7 }));
    await refreshStock(['p']);
    expect((await snapshot()).v2.value).toBe(7);
    expect(await reconcileStock()).toMatchObject({ written: 1 });
    expect((await snapshot()).v2.value).toBe(8);
  });
});
