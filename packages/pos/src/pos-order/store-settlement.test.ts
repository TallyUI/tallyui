// @vitest-environment node
// #1101 slice 1b: pos_orders 22 stores a refused sale's store settlement; which rows the till may cancel on the store.
import { describe, expect, it } from 'vitest';
import { createRxDatabase, fillWithDefaultSettings } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { adminRejected } from './admin-rejected';
import { addPosOrderCollection } from './open';
import { addPosOrderCollectionTests, olderCollection } from './open.test-helper';
import { storeOrderLeft } from './store-order-left';
import { canCancelOnStore, canPayRestOnStore, canReverseOnStore, recordedLegs, settledOnStore, unrecordedLegs } from './store-settlement';
import type { PosOrder, PosOrderStoreSettlement } from './types';
import { uuidv7 } from './uuidv7';

function refused(overrides: Partial<PosOrder> = {}, data: Record<string, unknown> = { orderId: '115', displayId: '1001' }): PosOrder {
  const createdAt = '2026-11-25T09:00:00.000Z';
  return {
    id: uuidv7(), commandId: uuidv7(), createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: uuidv7(), productId: 'p', name: 'Item', sku: 'SKU', quantity: 1, unitPriceMinor: 1000, discountMinor: 0, netMinor: 1000, taxLines: [] }],
    payments: [{ id: uuidv7(), method: 'cash', amountMinor: 1000 }], customer: null,
    subtotalMinor: 1000, discountMinor: 0, taxMinor: 0, totalMinor: 1000, syncStatus: 'rejected',
    error: { code: 'invalid_payload', message: 'created, not paid', data }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    ...overrides,
  };
}
const settlement = (state: PosOrderStoreSettlement['state'], kind: PosOrderStoreSettlement['kind'] = 'cancel'): PosOrderStoreSettlement =>
  ({ kind, state, attemptId: uuidv7(), at: '2026-11-25T10:00:00.000Z' });

const paidBackPayments: PosOrder['payments'] = [
  { id: 'cash', method: 'cash', amountMinor: 0, paidBackMinor: 100, paidBackKind: 'cash_returned' },
  { id: 'external', method: 'external', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'terminal_refund_owed' },
];

it('S1: one recorded leg holds the external payment and prevents cancellation', () => {
  const order = refused({ payments: paidBackPayments }, { orderId: 'o1', recorded: 1 });
  expect(storeOrderLeft(order)?.recordedMinor).toBe(70);
  expect(recordedLegs(order)).toEqual([paidBackPayments[1]]);
  expect(unrecordedLegs(order)).toEqual([]);
  expect(canCancelOnStore(order)).toBe(false);
});

it('S2: without a recorded count, only the external payment remains unrecorded', () => {
  const order = refused({ payments: paidBackPayments });
  expect(storeOrderLeft(order)?.recordedMinor).toBe(0);
  expect(recordedLegs(order)).toEqual([]);
  expect(unrecordedLegs(order)).toEqual([paidBackPayments[1]]);
});

it('S3: an ordinary cash leg given entirely as change still counts as recorded', () => {
  const order = refused({ payments: [
    { id: 'external', method: 'external', amountMinor: 100 },
    { id: 'cash', method: 'cash', amountMinor: 0, tenderedMinor: 20, changeMinor: 20 },
  ] }, { orderId: 'o1', recorded: 2 });
  expect(recordedLegs(order)).toEqual(order.payments);
  expect(storeOrderLeft(order)?.recordedMinor).toBe(100);
});

it('row 15: offer reverse only for positive recorded legs and resumable settlements', () => {
  const order = refused({}, { orderId: '115', recorded: 1 });
  const pay = settlement('refused', 'pay');
  expect(recordedLegs(order)).toEqual(order.payments);
  expect(recordedLegs(refused())).toEqual([]);
  expect(canReverseOnStore(refused())).toBe(false);
  expect(canReverseOnStore(order)).toBe(true);
  for (const stored of [settlement('sending', 'pay'), { ...pay, payments: [{ ...order.payments[0], done: true }] },
    settlement('gone', 'reverse'), settlement('done', 'reverse')]) expect(canReverseOnStore({ ...order, storeSettlement: stored })).toBe(false);
  for (const stored of [pay, settlement('refused', 'reverse')]) expect(canReverseOnStore({ ...order, storeSettlement: stored })).toBe(true);
});

describe('canCancelOnStore', () => {
  it.each<[string, PosOrder, boolean]>([
    ['a refused sale the store created with nothing recorded', refused(), true],
    ['14: a total_mismatch refusal with the store order', refused({}, { storeCode: 'total_mismatch', orderId: '115' }), true],
    ['recorded 0', refused({}, { orderId: '115', recorded: 0 }), true],
    ['7: recorded 1 (the first payment)', refused({}, { orderId: '115', recorded: 1 }), false],
    ['no orderId', refused({}, { storeCode: 'x' }), false],
    ['pending', refused({ syncStatus: 'pending' }), false],
    ['applied with a storeOrderId', refused({ syncStatus: 'applied', storeOrderId: '115' }), false],
    ['a cancel still sending', refused({ storeSettlement: settlement('sending') }), true],
    ['a cancel the store changed', refused({ storeSettlement: settlement('changed') }), true],
    ['a cancel the store refused', refused({ storeSettlement: settlement('refused') }), true],
    ['9: a cancel done', refused({ storeSettlement: settlement('done') }), false],
    ['9: a cancel gone', refused({ storeSettlement: settlement('gone') }), false],
    ['10: a pay still sending', refused({ storeSettlement: settlement('sending', 'pay') }), false],
    ['a reverse the store refused', refused({ storeSettlement: settlement('refused', 'reverse') }), true],
  ])('%s', (_name, order, expected) => {
    expect(canCancelOnStore(order)).toBe(expected);
  });
});

describe('admin-rejected sale (#2447)', () => {
  const twins = (recorded: number) => {
    const data = { orderId: 'ord_1', recorded };
    const error = { code: 'platform_error', message: 'x', data };
    const plain = refused({ error, payments: [{ id: uuidv7(), method: 'cash', amountMinor: 1000 }, { id: uuidv7(), method: 'external', amountMinor: 2000 }], totalMinor: 3000 });
    return { plain, rejected: { ...plain, error: { ...error, data: { ...data, platformCode: 'TALLY_ADMIN_REJECTED' } } } };
  };

  it('AR1: only the plain refusal can cancel the unpaid order', () => {
    const { plain, rejected } = twins(0);
    expect(canCancelOnStore(plain)).toBe(true);
    expect(canCancelOnStore(rejected)).toBe(false);
  });
  it('AR2: only the plain refusal can pay the unrecorded leg', () => {
    const { plain, rejected } = twins(1);
    expect(canPayRestOnStore(plain)).toBe(true);
    expect(canPayRestOnStore(rejected)).toBe(false);
  });
  it('AR3: only the plain refusal can reverse the recorded leg', () => {
    const { plain, rejected } = twins(1);
    expect(canReverseOnStore(plain)).toBe(true);
    expect(canReverseOnStore(rejected)).toBe(false);
  });
  it('AR4: the admin-rejected sale retains its store order id without a settlement', () => {
    const { rejected } = twins(0);
    expect(adminRejected(rejected)).toBe(true);
    expect(storeOrderLeft(rejected)).toEqual({ orderId: 'ord_1', reference: 'ord_1', recordedMinor: 0 });
    expect(settledOnStore(rejected)).toBe(false);
  });
});

describe('settledOnStore', () => {
  it.each<[PosOrderStoreSettlement['state'] | undefined, boolean]>([
    [undefined, false], ['sending', false], ['changed', false], ['refused', false], ['done', true], ['gone', true],
  ])('%s: %s', (state, expected) => {
    expect(settledOnStore({ storeSettlement: state ? settlement(state) : undefined })).toBe(expected);
  });
});

// #1101 slice 3: a part-paid store order, the till's cash 10.00 recorded there and its card 20.00 not.
describe('Pay the rest on store', () => {
  const partPaid = (overrides: Partial<PosOrder> = {}, data: Record<string, unknown> = { orderId: '115', recorded: 1 }) => refused({
    payments: [{ id: uuidv7(), method: 'cash', amountMinor: 1000 }, { id: uuidv7(), method: 'external', amountMinor: 2000 }],
    totalMinor: 3000, ...overrides }, data);

  it('unrecordedLegs is the payments after the recorded count, as storeOrderLeft counts them', () => {
    const order = partPaid();
    expect(unrecordedLegs(order)).toEqual([order.payments[1]]);
    expect(unrecordedLegs(partPaid({}, { orderId: '115', recorded: 0 }))).toHaveLength(2);
    expect(unrecordedLegs(partPaid({}, { orderId: '115', recorded: 1.5 }))).toHaveLength(2);
    expect(unrecordedLegs(partPaid({}, { orderId: '115', recorded: 2 }))).toEqual([]);
  });

  it.each<[string, PosOrder, boolean]>([
    ['recorded 1 of cash 10 + card 20', partPaid(), true],
    ['row 12: recorded 0 (Cancel on store is offered)', partPaid({}, { orderId: '115', recorded: 0 }), false],
    ['recorded 2 of 2, nothing left to record', partPaid({}, { orderId: '115', recorded: 2 }), false],
    ['no store order', partPaid({}, { storeCode: 'x', recorded: 1 }), false],
    ['a zero leg left', partPaid({ payments: [{ id: uuidv7(), method: 'cash', amountMinor: 1000 }, { id: uuidv7(), method: 'external', amountMinor: 0 }] }), false],
    ['a pay still sending', partPaid({ storeSettlement: settlement('sending', 'pay') }), true],
    ['a pay the store changed', partPaid({ storeSettlement: settlement('changed', 'pay') }), true],
    ['a pay the store refused', partPaid({ storeSettlement: settlement('refused', 'pay') }), true],
    ['a pay done', partPaid({ storeSettlement: settlement('done', 'pay') }), false],
    ['a cancel still sending', partPaid({ storeSettlement: settlement('sending') }), false],
    ['a cancel refused', partPaid({ storeSettlement: settlement('refused') }), true],
  ])('canPayRestOnStore: %s', (_name, order, expected) => {
    expect(canPayRestOnStore(order)).toBe(expected);
  });

  it('row 10: gone with 10.00 recorded is not settled; gone with nothing recorded is', () => {
    expect(settledOnStore(partPaid({ storeSettlement: settlement('gone', 'pay') }))).toBe(false);
    expect(settledOnStore(partPaid({ storeSettlement: settlement('gone') }, { orderId: '115', recorded: 0 }))).toBe(true);
    expect(settledOnStore(partPaid({ storeSettlement: settlement('done', 'pay') }))).toBe(true);
  });

  it('row 10b: a pay gone with 10.00 recorded is not offered again', () => {
    const order = partPaid({ storeSettlement: settlement('gone', 'pay') });
    expect(settledOnStore(order)).toBe(false);
    expect(canPayRestOnStore(order)).toBe(false);
  });
  it('Pay the rest is not offered after a give back took a leg off the store', () => {
    const order = partPaid();
    for (const [state, done] of [['refused', true], ['changed', true], ['refused', false]] as const) {
      const legs = [{ paymentId: order.payments[0].id, commandId: uuidv7(), done }];
      expect(canPayRestOnStore({ ...order, storeSettlement: { ...settlement(state, 'reverse'), legs } })).toBe(!done);
    }
  });
  it('canReverseOnStore across settlements', () => {
    for (const state of ['changed', 'sending', 'refused', 'done', 'gone'] as const) {
      expect(canReverseOnStore(partPaid({ storeSettlement: settlement(state, 'cancel') }))).toBe(false);
      expect(canReverseOnStore(partPaid({ storeSettlement: settlement(state, 'reverse') }))).toBe(state !== 'done' && state !== 'gone');
    }
  });
});

type Storage = Parameters<typeof createRxDatabase>[0]['storage'];
async function olderDocument(storage: Storage, databaseName: string, id: string) {
  const raw = await storage.createStorageInstance<PosOrder>({ databaseName, collectionName: 'pos_orders',
    schema: fillWithDefaultSettings(olderCollection(21).schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
  const [doc] = await raw.findDocumentsById([id], false);
  await raw.close();
  return doc;
}

describe('from version 21', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 21 }));

  it('keeps a version-21 refused sale byte for byte at 25, then stores its settlement through a close and reopen', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const order = refused({}, { orderId: '115', displayId: '1001', recorded: 0 });
    const name = `possettle${uuidv7().replaceAll('-', '')}`;
    const before = await createRxDatabase({ name, storage, multiInstance: false });
    await (await before.addCollections({ pos_orders: olderCollection(21) })).pos_orders.insert(structuredClone(order));
    await before.close();
    const original = await olderDocument(storage, name, order.id);
    const done: PosOrderStoreSettlement = { ...settlement('done'), storeStatus: 'cancelled' };
    let db = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      let orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(34);
      const migrated = await orders.findOne(order.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(order);
      expect(migrated?.toJSON(true)._meta).toEqual(original._meta);
      await migrated!.incrementalPatch({ storeSettlement: done });
      await db.close();
      db = await createRxDatabase({ name, storage, multiInstance: false });
      orders = await addPosOrderCollection(db);
      expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual({ ...order, storeSettlement: done });
    } finally { await db.remove(); }
  });

  it('refuses a settlement with a field the schema does not name', async () => {
    const db = await createRxDatabase({ name: `possettle${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    try {
      const orders = await addPosOrderCollection(db);
      const order = refused({ storeSettlement: { ...settlement('done'), extra: 1 } as PosOrderStoreSettlement });
      await expect(orders.insert(order)).rejects.toThrow();
    } finally { await db.remove(); }
  });
});
