// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { orderDraftSchema } from '../order/order-drafts';
import { uuidv7 } from '../pos-order/uuidv7';
import { addOrderPayJournalCollection, createOrderPayStore, type OrderPayLinkReader } from './index';
import { addOrderPayJournalCollectionTests } from './journal-collection.test-helper';

describe('order pay journal on memory storage', () => {
  addOrderPayJournalCollectionTests(previous => previous ?? getRxStorageMemory());
});

it('the link reader cannot write', async () => {
  const db = await createRxDatabase({ name: `reader${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const reader: OrderPayLinkReader = createOrderPayStore(await addOrderPayJournalCollection(db)).links;
    // @ts-expect-error Only the leg can put a link.
    expect(reader.put).toBeUndefined();
    // @ts-expect-error Only the leg can clear a link.
    expect(reader.clear).toBeUndefined();
  } finally { await db.remove(); }
});

it('a wiped database keeps no draft and no link', async () => {
  const name = `wipe${uuidv7().replaceAll('-', '')}`;
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  async function open() {
    const db = await createRxDatabase({ name, storage, multiInstance: false });
    const { order_drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
    const store = createOrderPayStore(await addOrderPayJournalCollection(db));
    return { db, order_drafts, ...store };
  }
  const saleId = 'parked';
  const recordId = uuidv7();
  const first = await open();
  try {
    await first.order_drafts.insert({ id: saleId, data: JSON.stringify({ id: saleId }) });
    await first.linkWriter.put(saleId, { recordId, pushId: uuidv7(), state: 'pushing', currency: 'EUR', at: new Date().toISOString() });
    expect(await first.order_drafts.storageInstance.findDocumentsById([saleId], false)).toHaveLength(1);
    expect((await first.links.get(saleId))?.recordId).toBe(recordId);
  } finally { await first.db.remove(); }
  const reopened = await open();
  try {
    expect(await reopened.order_drafts.storageInstance.findDocumentsById([saleId], false)).toEqual([]);
    expect(await reopened.links.get(saleId)).toBeUndefined();
    expect(await reopened.links.all()).toEqual([]);
  } finally { await reopened.db.remove(); }
});
