import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { uuidv7 } from '../pos-order/uuidv7';
import {
  addOrderPayJournalCollection, createOrderPayStore, ORDER_PAY_JOURNAL_COLLECTION, OrderPayJournalNotReadyError,
  type OrderPayJournalDoc, type OrderPayStore,
} from './journal-collection';
import type { OrderPayJournalEntry, OrderPayLink } from './types';

const at = '2026-12-21T10:00:00.000Z';
const saleId = 'sale-b';
const entry: OrderPayJournalEntry = {
  saleId, attemptId: uuidv7(), storeOrderId: '203', currency: 'EUR', readTotalMinor: 1250,
  drawerMethodIds: ['cod'], sessionId: 'session', registerId: 'register', state: 'open', openedAt: at, updatedAt: at,
};
const link: OrderPayLink = {
  recordId: uuidv7(), pushId: uuidv7(), state: 'pushed', currency: 'EUR', storeOrderId: '203',
  displayId: '#203', totalMinor: 1250, at,
};

function calls({ journal, links, linkWriter }: OrderPayStore) {
  return [
    journal.get(saleId), journal.put(entry), links.get(saleId), links.all(), links.pushedRecordIds(),
    linkWriter.put(saleId, link), linkWriter.clear(saleId, link.recordId),
  ];
}

export function addOrderPayJournalCollectionTests(makeStorage: (previous?: RxDatabase['storage']) => RxDatabase['storage']) {
  let db: RxDatabase;
  let collection: RxCollection<OrderPayJournalDoc>;
  let store: OrderPayStore;
  let storage: RxDatabase['storage'];

  async function open(name: string) {
    db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
    collection = await addOrderPayJournalCollection(db);
    store = createOrderPayStore(collection);
  }

  beforeEach(async () => {
    storage = makeStorage();
    await open(`orderpay${uuidv7().replaceAll('-', '')}`);
  });
  afterEach(async () => { await db.close(); });

  it('adds the version-0 journal keyed by sale id', () => {
    expect(ORDER_PAY_JOURNAL_COLLECTION).toBe('order_pay_journal');
    expect(db.collections.order_pay_journal).toBe(collection);
    expect(collection.schema.version).toBe(0);
    expect(collection.schema.primaryPath).toBe('saleId');
  });

  it('refuses every call until the collection is ready', async () => {
    let resolve!: (value: typeof collection) => void;
    const opening = new Promise<typeof collection>(done => { resolve = done; });
    const waiting = createOrderPayStore(opening);
    await Promise.all(calls(waiting).map(call => expect(call).rejects.toBeInstanceOf(OrderPayJournalNotReadyError)));
    await expect(waiting.links.get(saleId)).rejects.toThrow('order pay journal: not ready');
    resolve(collection);
    await opening;
    expect(await waiting.links.get(saleId)).toBeUndefined();
    await waiting.linkWriter.put(saleId, link);
    expect(await waiting.links.get(saleId)).toEqual(link);

    const cause = new Error('opening failed');
    const failed = createOrderPayStore(Promise.reject(cause));
    await Promise.resolve();
    await Promise.all(calls(failed).map(call => expect(call).rejects.toBe(cause)));
  });

  it('rejects an unreadable attempt', async () => {
    await collection.insert({ saleId, attempt: '{', link, updatedAt: at });
    await expect(store.journal.get(saleId)).rejects.toThrow('order pay journal: unreadable entry');
    expect(await store.links.get(saleId)).toEqual(link);
  });

  it('keeps a link across a reopen', async () => {
    const name = db.name;
    await store.journal.put(entry);
    await store.linkWriter.put(saleId, link);
    await db.close();
    storage = makeStorage(storage);
    await open(name);
    expect(await store.links.get(saleId)).toStrictEqual(link);
    expect(await store.journal.get(saleId)).toStrictEqual(entry);
  });

  it("applies one sale's calls in call order", async () => {
    const { journal, links, linkWriter } = store;
    await collection.insert({ saleId, attempt: '', updatedAt: at });
    const failed = expect(journal.get(saleId)).rejects.toThrow('order pay journal: unreadable entry');
    const first = journal.put(entry);
    const read = journal.get(saleId);
    const push = linkWriter.put(saleId, link);
    const readLink = links.get(saleId);
    const next = { ...entry, state: 'check_order' as const, checkReason: 'timeout' as const };
    const last = journal.put(next);
    const readLast = journal.get(saleId);
    await Promise.all([failed, first, push, last]);
    expect(await read).toEqual(entry);
    expect(await readLink).toEqual(link);
    expect(await readLast).toEqual(next);
    expect(await links.get(saleId)).toEqual(link);
    const [stored] = await collection.storageInstance.findDocumentsById([saleId], false);
    expect(stored.attempt).toBe(JSON.stringify(next));
  });

  it('clears only the link it names', async () => {
    const { journal, links, linkWriter } = store;
    expect(await linkWriter.clear(saleId, link.recordId)).toBe(false);
    await linkWriter.put(saleId, link);
    expect(await journal.get(saleId)).toBeUndefined();
    expect(await linkWriter.clear(saleId, uuidv7())).toBe(false);
    expect(await links.get(saleId)).toEqual(link);
    expect(await linkWriter.clear(saleId, link.recordId)).toBe(true);
    expect(await collection.storageInstance.findDocumentsById([saleId], false)).toEqual([]);
    await journal.put(entry);
    await linkWriter.put(saleId, link);
    expect(await linkWriter.clear(saleId, link.recordId)).toBe(true);
    expect(await links.get(saleId)).toBeUndefined();
    expect(await journal.get(saleId)).toEqual(entry);
    expect(await linkWriter.clear(saleId, link.recordId)).toBe(false);
  });

  it('lists every linked sale', async () => {
    const { journal, links, linkWriter } = store;
    await journal.put({ ...entry, saleId: 'attempt-only' });
    const other: OrderPayLink = { recordId: uuidv7(), pushId: uuidv7(), state: 'pushing', currency: 'EUR', at };
    const put = linkWriter.put(saleId, link);
    const putOther = linkWriter.put('sale-a', other);
    const all = links.all();
    const ids = links.pushedRecordIds();
    await Promise.all([put, putOther]);
    expect(await all).toStrictEqual([{ saleId: 'sale-a', link: other }, { saleId, link }]);
    expect((await ids).sort()).toEqual([link.recordId, other.recordId].sort());
  });
}
