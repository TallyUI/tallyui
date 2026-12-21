// @vitest-environment node
import { expect, it } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft, writeOrderDraft } from '../order/order-drafts';
import { addOrderPayJournalCollection, createOrderPayStore } from '../order-pay';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { isUuid, uuidv7 } from './uuidv7';

const options = { currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } };

function sale() {
  const builder = createOrderBuilder(options);
  builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' }, quantity: 2 });
  return builder;
}

it('carries the pushed record uuid through park, restore and finalize', async () => {
  const db = await createRxDatabase({ name: `park${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const { order_drafts } = await db.addCollections({ order_drafts: { schema: orderDraftSchema } });
    const { links, linkWriter } = createOrderPayStore(await addOrderPayJournalCollection(db));
    const snapshot = sale().getSnapshot();
    const saleId = snapshot.id, recordId = uuidv7();
    const pushing = { recordId, pushId: uuidv7(), state: 'pushing' as const, currency: 'EUR', at: new Date().toISOString() };
    await linkWriter.put(saleId, pushing);
    await linkWriter.put(saleId, { ...pushing, state: 'pushed', storeOrderId: '203' });
    await writeOrderDraft(order_drafts, snapshot);
    const [draft] = await order_drafts.storageInstance.findDocumentsById([saleId], false);
    const restored = restoreOrderDraft(JSON.parse(draft.data), options);
    expect(restored.getSnapshot().id).toBe(saleId);
    const link = await links.get(restored.getSnapshot().id);
    expect(link?.recordId).toBe(recordId);
    restored.addPayment({ method: 'cash', amountMinor: restored.getSnapshot().totalMinor });
    const order = finalizeOrder(restored.getSnapshot(), { recordId: link!.recordId });
    expect(order.id).toBe(recordId);
    expect(order.saleId).toBe(saleId);
    expect(isUuid(order.commandId)).toBe(true);
    expect(order.commandId).not.toBe(recordId);
  } finally { await db.remove(); }
});

it('a sale never pushed keeps a minted id', () => {
  const builder = sale();
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const minted = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
  let index = 0;
  const order = finalizeOrder(builder.getSnapshot(), { newId: () => minted[index++] });
  expect([order.id, order.lines[0].id, order.payments[0].id, order.commandId]).toEqual(minted);
});

it('refuses a record id that is not a uuid', () => {
  const builder = sale();
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  expect(() => finalizeOrder(builder.getSnapshot(), { recordId: 'bad-id' })).toThrow('finalize: recordId must be a uuid');
});

it('builds the push form with no payments', () => {
  const builder = sale();
  const minted = [uuidv7(), uuidv7(), uuidv7()];
  let index = 0;
  const common = { recordId: uuidv7(), now: new Date(), newId: () => minted[index++] };
  const push = finalizeOrder(builder.getSnapshot(), { ...common, forPush: true });
  expect(push.id).toBe(common.recordId);
  expect(push.lines[0].id).toBe(minted[0]);
  expect(push.commandId).toBe(minted[1]);
  expect(push.payments).toEqual([]);
  const payload = toOrderCreateEnvelope(push, 'device').payload;
  expect(payload.payments).toEqual([]);
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  index = 0;
  const paid = finalizeOrder(builder.getSnapshot(), common);
  const paidPayload = toOrderCreateEnvelope(paid, 'device').payload;
  expect(paidPayload.payments).toHaveLength(1);
  expect(payload).toStrictEqual({ ...paidPayload, payments: [] });
});

it('the push form takes no payments and skips no other check', () => {
  const builder = sale();
  const unpaid = builder.getSnapshot();
  expect(() => finalizeOrder(unpaid)).toThrow('finalize: underpaid');
  expect(() => finalizeOrder(unpaid, { recordId: uuidv7() })).toThrow('finalize: underpaid');
  expect(() => finalizeOrder({ ...unpaid, paidMinor: unpaid.totalMinor })).toThrow('finalize: payments do not reconcile');
  expect(() => finalizeOrder(createOrderBuilder(options).getSnapshot(), { forPush: true })).toThrow('finalize: no lines');
  builder.addPayment({ method: 'cash', amountMinor: 1 });
  expect(() => finalizeOrder(builder.getSnapshot(), { forPush: true })).toThrow('finalize: the push form takes no payments');
  expect(() => finalizeOrder(builder.getSnapshot())).toThrow('finalize: underpaid');
});
