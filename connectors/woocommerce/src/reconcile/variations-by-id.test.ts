// @vitest-environment node
// A product read again by id keeps its variations, as the pull brings them. The row numbers are the spec's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type ReplicationAdapter } from '@tallyui/core';
import { startCatalogueReconcile, type CatalogueReconcileEvent } from '@tallyui/database';
import { closeTills, context, createFakeStore, stamp, startTill, type FakeStore } from '../__tests__/fake-store';
import { createWooCommerceConnector } from '../index';
import { createWooReconcileFeed, wooFetchByIds } from './feed';

afterEach(closeTills);

type Till = Awaited<ReturnType<typeof startTill>>;
interface Variation { id: number; parent_id: number; price: string; status: string }

/** One pass, started by hand (as in catalogue.replication.test.ts), and a sync; the keys it read again. */
async function reconcile(till: Till) {
  const events: CatalogueReconcileEvent[] = [];
  const runner = startCatalogueReconcile({
    collection: till.collection, adapter: till.connector.reconcile!.catalogue!, context,
    reSync: () => till.state.reSync(), setTimer: () => () => {}, log: (event) => events.push(event),
  });
  runner.reconcile();
  await vi.waitFor(() => expect(events.some((e) => ['pass-completed', 'stopped', 'skipped'].includes(e.type))).toBe(true), { timeout: 5_000, interval: 10 });
  runner.stop();
  await new Promise((resolve) => setTimeout(resolve, 30));
  await till.sync();
  expect(events.map((e) => e.type)).toContain('pass-completed');
  return events.flatMap((e) => (e.type === 'refetched' ? e.keys : []));
}

/** Answers `/variations` from `variations`, last one first, so that the order the till keeps is its own. */
function serveVariations(store: FakeStore, shape: 'bare' | 'documents' = 'documents') {
  const variations: Variation[] = [];
  store.respond = (url) => {
    if (!url.pathname.endsWith('/variations')) return;
    const include = url.searchParams.get('include')!.split(',').map(Number);
    const found = variations.filter((v) => include.includes(v.id)).reverse();
    return Response.json(shape === 'bare' ? found : { documents: found.map((v) => ({ id: v.id, parent_id: v.parent_id, payload: v })) });
  };
  return {
    variations,
    /** Makes product `id` variable, with these variations. */
    give(id: number, ids: number[]) {
      Object.assign(store.row(id), { type: 'variable', variations: ids });
      variations.push(...ids.map((v) => ({ id: v, parent_id: id, price: '25.00', status: 'publish' })));
    },
  };
}
const asked = (store: FakeStore) => store.requests.filter((url) => url.pathname.endsWith('/variations'))
  .map((url) => url.searchParams.get('include')!.split(',').map(Number));
const idsOf = (doc: { variation_docs?: Variation[] }) => doc.variation_docs?.map((v) => v.id);
const entries = (...ids: number[]) => ids.map((id) => ({ key: `u${id}`, remote: id }));
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

/** A synced till of three products, of which product 2 is variable with variations 21, 22 and 23. */
async function variableTill() {
  const store = createFakeStore(3);
  const served = serveVariations(store);
  served.give(2, [21, 22, 23]);
  const till = await startTill(store, { batchSize: 100 });
  await till.sync();
  expect(idsOf((await till.local()).get('u2'))).toEqual([21, 22, 23]);
  return { store, till, ...served };
}

describe('the catalogue check keeps a variable product\'s variations', () => {
  it('A1. a stock correction arrives with the same variations', async () => {
    const { store, till } = await variableTill();
    const before = (await till.local()).get('u2').variation_docs;
    store.writeStock(2, 4);
    await till.poll();
    expect((await till.local()).get('u2').stock_quantity).toBe(10); // the pull alone misses it

    expect(await reconcile(till)).toEqual(['u2']);
    const product = (await till.local()).get('u2');
    expect(product.stock_quantity).toBe(4);
    expect(product.variation_docs).toEqual(before);
  });

  it('A2. a variation\'s new price arrives with the correction', async () => {
    const { store, till, variations } = await variableTill();
    store.writeStock(2, 4);
    variations.find((v) => v.id === 22)!.price = '30.00';
    await reconcile(till);
    expect((await till.local()).get('u2').variation_docs?.map((v: Variation) => v.price)).toEqual(['25.00', '30.00', '25.00']);
  });

  it('A3. a product the till lacks arrives with its variations', async () => {
    const { store, till, give } = await variableTill();
    store.rows.push({ ...store.row(1), id: 4, uuid: 'u4', name: 'Missed' }); // product 1's time, so the pull's window leaves it out
    give(4, [41, 42]);
    await till.poll();
    expect((await till.local()).has('u4')).toBe(false);

    await reconcile(till);
    expect(idsOf((await till.local()).get('u4'))).toEqual([41, 42]);
  });
});

describe('wooFetchByIds variations', () => {
  it('B1. asks once for all variations; each product gets its own, sorted, and a simple product none', async () => {
    const store = createFakeStore(3);
    const { give } = serveVariations(store);
    give(1, [13, 11]);
    give(3, [31, 12]);
    const docs = await wooFetchByIds(entries(1, 2, 3), context);
    expect(asked(store)).toEqual([[13, 11, 31, 12]]);
    expect(docs.map(idsOf)).toEqual([[11, 13], undefined, [12, 31]]);
    expect(docs[1]).not.toHaveProperty('variation_docs');
  });

  it('B2. reads a bare array (2.0.x) and { documents } (1.10.x) alike', async () => {
    const results: Awaited<ReturnType<typeof wooFetchByIds>>[] = [];
    for (const shape of ['bare', 'documents'] as const) {
      const store = createFakeStore(1);
      serveVariations(store, shape).give(1, [11, 12]);
      results.push(await wooFetchByIds(entries(1), context));
    }
    expect(idsOf(results[0][0])).toEqual([11, 12]);
    expect(results[0]).toEqual(results[1]);
  });

  it('B3. asks for 150 variations in two requests, and every product is complete', async () => {
    const store = createFakeStore(2);
    const { give } = serveVariations(store);
    give(1, range(1000, 75));
    give(2, range(2000, 75));
    const docs = await wooFetchByIds(entries(1, 2), context);
    expect(asked(store).map((ids) => ids.length)).toEqual([100, 50]);
    expect(docs.map(idsOf)).toEqual([range(1000, 75), range(2000, 75)]);
  });

  it('B4. asks for no variations when every product is simple', async () => {
    const store = createFakeStore(2);
    store.rows.forEach((row) => Object.assign(row, { type: 'simple' }));
    expect(await wooFetchByIds(entries(1, 2), context)).toHaveLength(2);
    expect(asked(store)).toEqual([]);
  });

  it('B5. a variable product that is now a draft arrives deleted, and asks for no variations', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, [11]);
    store.row(1).status = 'draft';
    expect(await wooFetchByIds(entries(1), context)).toEqual([expect.objectContaining({ uuid: 'u1', _deleted: true })]);
    expect(asked(store)).toEqual([]);
  });

  it('B6. a variable product with no variations gets an empty list without a request', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, []);
    expect((await wooFetchByIds(entries(1), context))[0].variation_docs).toEqual([]);
    expect(asked(store)).toEqual([]);
  });

  it('B7. a failed variations request delivers nothing, and the feed\'s next try delivers the product whole', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, [11, 12]);
    const answer = store.respond;
    let failures = 1;
    store.respond = (url) => (url.pathname.endsWith('/variations') && failures-- > 0 ? new Response('down', { status: 500 }) : answer(url));
    const feed = createWooReconcileFeed();
    feed.enqueue([{ key: 'u1', local: { uuid: 'u1', id: 1 }, remote: 1 }]);
    await expect(feed.adapter.pull.handler(undefined, 10, context)).rejects.toThrow('WooCommerce API error: 500');
    const { documents } = await feed.adapter.pull.handler(undefined, 10, context);
    expect(documents.map((doc) => [doc.uuid, idsOf(doc)])).toEqual([['u1', [11, 12]]]);
  });

  it('B8. a variations 401 rejects as unauthorized', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, [11]);
    store.respond = (url) => (url.pathname.endsWith('/variations') ? new Response('no', { status: 401 }) : undefined);
    await expect(wooFetchByIds(entries(1), context)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
  });
});

describe('a till that already lost its variations', () => {
  /** A synced till of one product, whose first sync leaves `variation_docs` out, as a released version's correction did. */
  async function lossyTill(store: FakeStore) {
    const connector = createWooCommerceConnector();
    const { handler } = connector.replication!.products!.pull;
    let lossy = true;
    const adapter: ReplicationAdapter<{ variation_docs?: Variation[] }, unknown> = {
      pull: {
        async handler(...args) {
          const result = await handler(...args);
          return lossy ? { ...result, documents: result.documents.map(({ variation_docs: _, ...doc }) => doc) } : result;
        },
      },
    };
    const till = await startTill(store, { connector, adapter, batchSize: 100 });
    await till.sync();
    lossy = false;
    const product = (await till.local()).get('u1');
    expect(product).toMatchObject({ date_modified_gmt: stamp(1), stock_quantity: 10 });
    expect(product).not.toHaveProperty('variation_docs');
    return till;
  }

  it('C1, C2. gets them back at its next check, and the check after that reads nothing again', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, [11, 12]);
    const till = await lossyTill(store);
    expect(await reconcile(till), 'C1').toEqual(['u1']);
    expect(idsOf((await till.local()).get('u1')), 'C1').toEqual([11, 12]);
    expect(await reconcile(till), 'C2').toEqual([]);
  });

  it('C3. a variable product with an empty list is not read again', async () => {
    const store = createFakeStore(1);
    serveVariations(store).give(1, []);
    const till = await startTill(store, { batchSize: 100 });
    await till.sync();
    expect((await till.local()).get('u1').variation_docs).toEqual([]);
    expect(await reconcile(till)).toEqual([]);
  });

  it('C4. a simple product without the field is not read again', async () => {
    const store = createFakeStore(1);
    Object.assign(store.row(1), { type: 'simple' });
    expect(await reconcile(await lossyTill(store))).toEqual([]);
  });
});
