// @vitest-environment node
// `pos_orders` holds sales not yet sent, so its version 0 to 1 bump (ADR-032, `sessionId`) and its
// version 2 bump (`lateSessionId`, ADR-065's `display` and `taxByRate`) must never lose one. Each
// test runs from versions 0, 1, 2 and 3 to the current version. Replaces WCPOS's `closure-migration.test.ts`
// (its closures v0 to v1 migration).
import { describe, expect, it, vi } from 'vitest';
import { createRxDatabase, fillWithDefaultSettings, type RxCollectionCreator, type RxStorage } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { mintUuid } from '../register/register-document';
import { DEFAULT_TAX_ROUNDING } from '../tax/exact';
import { finalizeOrder } from './finalize';
import { addPosOrderCollection, POS_ORDER_MIGRATION_CLOSE_WAIT_MS, PosOrderOpenClosedError } from './open';
import { addPosOrderCollectionTests, olderCollection, versionThirty, versionThirtyOne, versionThirtyThree, versionThirtyFour, versionThirtyFive, versionThirtySix, versionThirtySeven, versionThirtyEight, type OlderPosOrder, type Origin } from './open.test-helper';
import { posOrderCollection, posOrderSchema } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

/**
 * A sale the outbox has tried and will try again: pending, with lines, split payments and its last error. A version-1 one has its
 * session; a version-2 one ADR-065's figures and both sessions; a version-3 one was also downgraded to order.create version 2.
 */
function pendingOrder(from: Origin = 0): OlderPosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Item 1', sku: 'SKU1', unitPrice: { amount: 850, currency: 'EUR' }, quantity: 2,
    taxRates: [{ code: 'VAT', ratePpm: 190000 }] });
  builder.addLine({ productId: 'p2', name: 'Item 2', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'terminal' });
  builder.addPayment({ method: 'cash', amountMinor: 3000 });
  builder.setCustomer({ id: 'c1', name: 'Customer', email: 'buyer@example.com' });
  builder.setNote('Sale note');
  // No older till recorded its tax rounding.
  const { taxRounding: _rounding, saleId: _saleId, ...order } = finalizeOrder(builder.getSnapshot(), { registerId: 'r1', cashierRef: 'staff1',
    ...(from >= 2 ? { capabilities: { orderCreate: 3 } } : {}) });
  return { ...order, lines: [{ ...order.lines[0], taxInclusive: true }, order.lines[1]],
    warnings: [{ code: 'total_mismatch', expectedMinor: 3451, serverMinor: 3452 }],
    error: { code: 'network', message: 'fetch failed' }, ...(from === 1 ? { sessionId: 'session-1' } : {}),
    ...(from >= 2 ? { sessionId: mintUuid(), lateSessionId: mintUuid() } : {}),
    ...(from === 3 ? { sentVersion: 2, downgradedFrom: 3 } : {}) };
}

async function open(name: string, storage: RxStorage<any, any>, collection: RxCollectionCreator) {
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  return { db, added: db.addCollections({ pos_orders: collection }) };
}

/** Writes `order` into a new database's `pos_orders` at version `from`, and returns the database's name. */
async function seed(storage: RxStorage<any, any>, order: OlderPosOrder, from: Origin) {
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(from));
  await (await before.added).pos_orders.insert(order);
  await before.db.close();
  return name;
}

it('T12 migrates a version-22 order with a fee and shipping to version 29 byte for byte', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 250000 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
  builder.addFee({ name: 'Fee', amountMinor: 1002, amountIncludesTax: true, taxClass: 'standard' });
  builder.addShipping({ name: 'Shipping', amountMinor: 500, methodId: 'flat', taxClass: 'standard' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = structuredClone(finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5 } }));
  // a 5.1.0 (version-22) order never carries `entered`
  for (const charge of [...order.fees!, ...order.shipping!]) delete charge.entered;
  const name = await seed(storage, order, 22);
  const original = await olderDocument(storage, name, order.id, 22);
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    const migrated = await orders.findOne(order.id).exec();
    expect(migrated?.toJSON()).toStrictEqual(order);
    expect(migrated?.toJSON(true)._meta).toEqual(original._meta);
  } finally { await db.remove(); }
});

it('C14: a version 33 order opens unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtyThree(), migrationStrategies });
  const row: PosOrder = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 17 };
  const original = (await (await before.added).pos_orders.insert(row)).toJSON(true);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    const migrated = await orders.findOne(row.id).exec();
    expect(migrated?.toJSON()).toStrictEqual(row);
    expect(migrated?.toJSON(true)._meta).toStrictEqual(original._meta);
  } finally { await db.remove(); }
});

it('R9: a version 34 order with warnings and released payments opens unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtyFour(), migrationStrategies });
  const row: PosOrder = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 17,
    releasedPayments: [{ id: 'released', amountMinor: 400, status: 'pending', reason: 'Offline', approvedBy: '7', releasedAt: '2026-12-24T10:00:00.000Z' }] };
  const original = (await (await before.added).pos_orders.insert(row)).toJSON(true);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    const migrated = await orders.findOne(row.id).exec();
    expect(migrated?.toJSON()).toStrictEqual(row);
    expect(migrated?.toJSON(true)._meta).toStrictEqual(original._meta);
  } finally { await db.remove(); }
});

it('TI-M1: version 35 orders of every sync status open unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtyFive(), migrationStrategies });
  const statuses = ['pending', 'applied', 'rejected'] as const;
  expect(posOrderSchema.properties.syncStatus.enum).toStrictEqual(statuses);
  const rows = statuses.map((syncStatus): PosOrder => ({ ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 12, syncStatus,
    customer: { id: 'c1', name: 'Customer', taxIds: [{ type: 'eu_vat', value: 'DE1', country: 'DE', label: 'VAT' }] } }));
  const { pos_orders } = await before.added;
  const metas = new Map<string, unknown>();
  for (const row of rows) metas.set(row.id, (await pos_orders.insert(row)).toJSON(true)._meta);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect(await orders.count().exec()).toBe(rows.length);
    for (const row of rows) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toStrictEqual(metas.get(row.id));
    }
  } finally { await db.remove(); }
});

it('NS17: version 36 orders of every sync status open unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtySix(), migrationStrategies });
  const statuses = ['pending', 'applied', 'rejected'] as const;
  expect(posOrderSchema.properties.syncStatus.enum).toStrictEqual(statuses);
  const rows = statuses.map((syncStatus): PosOrder => ({ ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 17, syncStatus,
    customer: { id: 'c1', name: 'Customer', taxIds: [{ type: 'eu_vat', value: 'DE1', country: 'DE', label: 'VAT' }] } }));
  const { pos_orders } = await before.added;
  const metas = new Map<string, unknown>();
  for (const row of rows) metas.set(row.id, (await pos_orders.insert(row)).toJSON(true)._meta);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect(await orders.count().exec()).toBe(rows.length);
    for (const row of rows) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toStrictEqual(metas.get(row.id));
    }
  } finally { await db.remove(); }
});

it('PW0: version 37 orders of every sync status open unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtySeven(), migrationStrategies });
  const statuses = ['pending', 'applied', 'rejected'] as const;
  expect(posOrderSchema.properties.syncStatus.enum).toStrictEqual(statuses);
  const rows = statuses.map((syncStatus): PosOrder => ({ ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 17, syncStatus,
    customer: { id: 'c1', name: 'Customer', taxIds: [{ type: 'eu_vat', value: 'DE1', country: 'DE', label: 'VAT' }] } }))
    .map((order) => ({ ...order, payments: order.payments.map((payment) => ({ ...payment, takenAt: '2026-12-29T10:00:00.000Z', noSessionRegisterId: 'register-1' })) }));
  const { pos_orders } = await before.added;
  const metas = new Map<string, unknown>();
  for (const row of rows) metas.set(row.id, (await pos_orders.insert(row)).toJSON(true)._meta);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect(await orders.count().exec()).toBe(rows.length);
    for (const row of rows) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toStrictEqual(metas.get(row.id));
    }
  } finally { await db.remove(); }
});

it('RT0: version 38 orders of every sync status open unchanged at version 40', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: versionThirtyEight(), migrationStrategies });
  const statuses = ['pending', 'applied', 'rejected'] as const;
  expect(posOrderSchema.properties.syncStatus.enum).toStrictEqual(statuses);
  const rows = statuses.map((syncStatus): PosOrder => ({ ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 17, syncStatus,
    customer: { id: 'c1', name: 'Customer', taxIds: [{ type: 'eu_vat', value: 'DE1', country: 'DE', label: 'VAT' }] } }))
    .map((order) => ({ ...order, payments: order.payments.map((payment) => ({ ...payment, takenAt: '2026-12-29T10:00:00.000Z', noSessionRegisterId: 'register-1', sentWithoutSession: true as const, soldInSessionIds: ['session-1'] })) }));
  const { pos_orders } = await before.added;
  const metas = new Map<string, unknown>();
  for (const row of rows) metas.set(row.id, (await pos_orders.insert(row)).toJSON(true)._meta);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect(await orders.count().exec()).toBe(rows.length);
    for (const row of rows) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toStrictEqual(metas.get(row.id));
    }
  } finally { await db.remove(); }
});

it('F2 migrates a version 32 order unchanged', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 33: _thirtyThree, 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const schema = versionThirtyThree();
  schema.properties.sentVersion.maximum = schema.properties.downgradedFrom.maximum = 16;
  const name = 'posmigrate' + uuidv7().replaceAll('-', '');
  const before = await open(name, storage, { schema: { ...schema, version: 32 }, migrationStrategies });
  const row: PosOrder = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 16, downgradedFrom: 16 };
  await (await before.added).pos_orders.insert(row);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect((await orders.findOne(row.id).exec())?.toJSON()).toStrictEqual(row);
  } finally { await db.remove(); }
});

it('M1: pending and applied v31 rows migrate unchanged, including their metadata', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 32: _thirtyTwo, 33: _thirtyThree, 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, { schema: versionThirtyOne(), migrationStrategies });
  const pending: PosOrder = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, cashierCheckId: 'chk_1', sentVersion: 15 };
  const rows = [pending, { ...pending, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied' as const,
    serverRefs: { orderId: 'store', totalMinor: pending.totalMinor } }];
  const { pos_orders } = await before.added;
  const originals = await Promise.all(rows.map(async row => (await pos_orders.insert(row)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    expect(await orders.count().exec()).toBe(2);
    for (const [index, row] of rows.entries()) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toStrictEqual(originals[index]._meta);
    }
  } finally { await db.remove(); }
});

it('M2: schema 40 round-trips both fractional quantities and version 16 markers', async () => {
  const { db, added } = await open(`posmigrate${uuidv7().replaceAll('-', '')}`, wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), posOrderCollection());
  try {
    const { pos_orders } = await added, base = pendingOrder(3);
    const row: PosOrder = { ...base, taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 16, downgradedFrom: 16,
      lines: [{ ...base.lines[0], quantity: 1.5 }, { ...base.lines[1], quantity: 0.000001 }] };
    await pos_orders.insert(row);
    expect((await pos_orders.findOne(row.id).exec())?.toJSON()).toStrictEqual(row);
  } finally { await db.remove(); }
});

it('M3: schema 31 refuses a fractional quantity', async () => {
  const { 32: _thirtyTwo, 33: _thirtyThree, 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const { db, added } = await open(`posmigrate${uuidv7().replaceAll('-', '')}`, wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
    { schema: versionThirtyOne(), migrationStrategies });
  try {
    const { pos_orders } = await added, base = pendingOrder(3);
    await expect(pos_orders.insert({ ...base, taxRounding: DEFAULT_TAX_ROUNDING, lines: [{ ...base.lines[0], quantity: 1.5 }, base.lines[1]] }))
      .rejects.toMatchObject({ code: 'VD2' });
  } finally { await db.remove(); }
});

it('M31-a: pending and applied v30 rows migrate unchanged, including their metadata', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const { 31: _thirtyOne, 32: _thirtyTwo, 33: _thirtyThree, 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, { schema: versionThirty(), migrationStrategies });
  const pending: PosOrder = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING };
  const rows = [pending, { ...pending, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied' as const, serverRefs: { orderId: 'store', totalMinor: pending.totalMinor } }];
  const { pos_orders } = await before.added;
  const originals = await Promise.all(rows.map(async row => (await pos_orders.insert(row)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, row] of rows.entries()) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    expect(await orders.count().exec()).toBe(2);
  } finally { await db.remove(); }
});

it('M31-b: v31 stores the id and version 15 markers and refuses out-of-bounds ids', async () => {
  const { db, added } = await open(`posmigrate${uuidv7().replaceAll('-', '')}`, wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), posOrderCollection());
  try {
    const { pos_orders } = await added;
    const row = { ...pendingOrder(3), taxRounding: DEFAULT_TAX_ROUNDING, cashierCheckId: 'chk_1', sentVersion: 15, downgradedFrom: 15 };
    await pos_orders.insert(row);
    expect((await pos_orders.findOne(row.id).exec())?.toJSON()).toStrictEqual(row);
    for (const cashierCheckId of ['', 'c'.repeat(256)]) await expect(pos_orders.insert({ ...row, id: uuidv7(), cashierCheckId })).rejects.toMatchObject({ code: 'VD2' });
  } finally { await db.remove(); }
});

/** Reads `id` straight from the version-`from` storage, beneath RxDB's collection. */
async function olderDocument(storage: RxStorage<any, any>, databaseName: string, id: string, from: Origin) {
  const raw = await storage.createStorageInstance<PosOrder>({ databaseName, collectionName: 'pos_orders',
    schema: fillWithDefaultSettings(olderCollection(from).schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
  const [doc] = await raw.findDocumentsById([id], false);
  await raw.close();
  return doc;
}

async function keepsPendingOrder(from: Origin) {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const order = pendingOrder(from);
  // Version 5 records the version it was sent at: with no figures and no discount, 1. Version 6 the default rounding.
  const original = { ...structuredClone(order), sentVersion: 1 as const, taxRounding: DEFAULT_TAX_ROUNDING };
  const name = await seed(storage, order, from);
  const stored = await olderDocument(storage, name, order.id, from);

  const after = await open(name, storage, posOrderCollection());
  const { pos_orders: v1 } = await after.added;
  try {
    const migrated = await v1.findOne(order.id).exec();
    expect(migrated?.toJSON()).toStrictEqual(original);
    expect(migrated?.toJSON()).not.toHaveProperty(from === 0 ? 'sessionId' : 'lateSessionId');
    // Its storage metadata (the last-write time) is kept too.
    expect(migrated?.toJSON(true)._meta).toEqual(stored._meta);
    // The outbox's own query still finds it, oldest first.
    const pending = await v1.find({ selector: { syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] }).exec();
    expect(pending.map((doc) => doc.id)).toEqual([order.id]);
    // And the current version takes the new field.
    const added = from === 0 ? { sessionId: 'session-1' } : { lateSessionId: 'session-2' };
    await migrated!.incrementalPatch(added);
    expect((await v1.findOne(order.id).exec())?.toJSON()).toStrictEqual({ ...original, ...added });
  } finally {
    await after.db.remove();
  }
}

async function refusedWithoutStrategies(from: Origin) {
  const storage = getRxStorageMemory();
  const order = pendingOrder(from);
  // posOrderCollection() has loaded the migration plugin (as connectorCollection would have), so
  // RxDB starts migrating and then finds no strategy for the next version.
  posOrderCollection();
  const name = await seed(storage, order, from);
  const bare = await open(name, storage, { schema: posOrderSchema });
  await expect(bare.added).rejects.toMatchObject({ code: 'DM4' });
  await bare.db.close();
  expect(await olderDocument(storage, name, order.id, from)).toMatchObject(order);
}

async function neverDropsInvalidOrder(from: Origin) {
  const memory = getRxStorageMemory();
  // Production opens without a validator (`createTallyDatabase` validates only in dev mode),
  // so a document can reach storage that no schema would accept.
  const invalid = { ...pendingOrder(from), syncStatus: 'queued' } as unknown as PosOrder;

  // 1. Dev mode's validating storage refuses to write it at the current version (a 422 inside the
  // migration's write, which RxDB raises as SNH "non conflict error"), and the migration stops.
  const refused = await seed(memory, invalid, from);
  const validating = await open(refused, wrappedValidateAjvStorage({ storage: memory }), posOrderCollection());
  const error = await validating.added.catch((e: unknown) => e);
  expect(error).toMatchObject({ code: 'DM4' });
  expect(JSON.stringify(error)).toContain('/syncStatus');
  await validating.db.close();
  // The order is still in the older version's storage, untouched, for the next open to migrate.
  expect(await olderDocument(memory, refused, invalid.id, from)).toMatchObject(invalid);

  // 2. Without a validator the same migration copies it unchanged.
  const unvalidated = await open(await seed(memory, invalid, from), memory, posOrderCollection());
  const { pos_orders: v1 } = await unvalidated.added;
  try {
    expect((await v1.findOne(invalid.id).exec())?.toJSON()).toStrictEqual({ ...invalid, sentVersion: from === 3 ? 2 : from === 2 ? 3 : 1,
      taxRounding: DEFAULT_TAX_ROUNDING });
  } finally {
    await unvalidated.db.remove();
  }
}

it('keeps a pending, unsynced version-0 order byte for byte through the migration to the current version', () => keepsPendingOrder(0));

describe('from version 6', () => {
  it('keeps a pending order with taxRounding and without saleId unchanged through the migration to the current version', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const order: PosOrder = { ...pendingOrder(3), taxRounding: { granularity: 'per_line_items', mode: 'half_up' } };
    const original = structuredClone(order);
    expect(order.syncStatus).toBe('pending');
    expect(order).not.toHaveProperty('saleId');
    const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
    const before = await open(name, storage, olderCollection(6));
    await (await before.added).pos_orders.insert(order);
    await before.db.close();
    const after = await open(name, storage, posOrderCollection());
    try {
      const { pos_orders } = await after.added;
      expect(pos_orders.schema.version).toBe(40);
      expect((await pos_orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(original);
    } finally {
      await after.db.remove();
    }
  });
});

it('keeps a pending version-7 order byte for byte through the identity migration to version 12', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const order: PosOrder = { ...pendingOrder(3), saleId: uuidv7(), taxRounding: { granularity: 'per_line_items', mode: 'half_up' },
    sentVersion: 4, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const original = structuredClone(order);
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(7));
  await (await before.added).pos_orders.insert(order);
  await before.db.close();
  const after = await open(name, storage, posOrderCollection());
  try {
    const { pos_orders } = await after.added;
    expect(pos_orders.schema.version).toBe(40);
    expect((await pos_orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(original);
  } finally { await after.db.remove(); }
});

it('keeps pending and applied version-8 orders with fees, shipping, a custom line and the woocommerce rounding byte for byte through the identity migration to version 12', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 200000,
    rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    getTaxRates: () => [{ id: 1, code: 'standard', label: 'Standard', rate: '20', priority: 1, compound: false, shipping: true }] } });
  builder.addLine({ productId: `custom:${uuidv7()}`, custom: true, name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addFee({ name: 'Bag', amountMinor: 20, taxClass: 'standard' });
  builder.addShipping({ name: 'Delivery', amountMinor: 30, taxClass: 'standard', methodId: 'flat_rate' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5 } });
  const pending: PosOrder = { ...order, sentVersion: 5, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...order, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(8));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 8)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const pos_orders = await addPosOrderCollection(db);
    expect(pos_orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await pos_orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const queued = await pos_orders.find({ selector: { syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] }).exec();
    expect(queued.map((doc) => doc.toJSON())).toStrictEqual([pending]);
    const coupons = [{ code: 'save10', couponId: '42', discountMinor: 10, discountTaxMinor: 2 }];
    await queued[0].incrementalPatch({ coupons });
    expect((await pos_orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, coupons });
  } finally { await db.remove(); }
});

describe('from version 8', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 8 }));
});

it('keeps pending and applied version-9 orders with coupons, line attributes and regular prices byte for byte through the identity migration to version 12', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 } });
  const coupons = [{ code: 'save10', couponId: '42', discountMinor: 100, discountTaxMinor: 19 }];
  const v9 = { ...order, coupons, display: { ...order.display!, coupons: [{ code: 'save10', amountMinor: 100 }] },
    lines: [{ ...order.lines[0], attributes: { Size: 'S', Colour: 'Blue' }, regularUnitPriceMinor: 1000 }] };
  const pending: PosOrder = { ...v9, sentVersion: 6, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...v9, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(9));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 9)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const pos_orders = await addPosOrderCollection(db);
    expect(pos_orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await pos_orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const lines = [{ ...pending.lines[0], attributes: { Size: 'S', Colour: 'Blue', Logo: 'Cat' }, anyAttributes: ['Logo'] }];
    await (await pos_orders.findOne(pending.id).exec())!.incrementalPatch({ lines });
    expect((await pos_orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, lines });
  } finally { await db.remove(); }
});

describe('from version 9', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 9 }));
});

it('keeps pending and applied version-10 orders with a note byte for byte through the identity migration to version 12', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  builder.setNote('Gift wrap');
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 } });
  const pending: PosOrder = { ...order, sentVersion: 6, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...order, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(10));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 10)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const pos_orders = await addPosOrderCollection(db);
    expect(pos_orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await pos_orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    await (await pos_orders.findOne(pending.id).exec())!.incrementalPatch({ sentVersion: 7, downgradedFrom: 7 });
    expect((await pos_orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, sentVersion: 7, downgradedFrom: 7 });
  } finally { await db.remove(); }
});

describe('from version 10', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 10 }));
});

it('keeps pending and applied version-11 orders with a note and a customer byte for byte through the identity migration to version 12', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  builder.setNote('Gift wrap');
  builder.setCustomer({ id: '7', name: 'Ann Lee', email: 'ann@example.com' });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 7 } });
  expect(order.customer).toStrictEqual({ id: '7', name: 'Ann Lee', email: 'ann@example.com' });
  const pending: PosOrder = { ...order, sentVersion: 7, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...order, id: uuidv7(), customer: null, syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, storage, olderCollection(11));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 11)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const pos_orders = await addPosOrderCollection(db);
    expect(pos_orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await pos_orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const customer = { ...pending.customer, billing: { city: 'Albany', state: 'NY', country: 'US' }, shipping: { country: 'US' } };
    await (await pos_orders.findOne(pending.id).exec())!.incrementalPatch({ sentVersion: 8, downgradedFrom: 8, taxAddress: 'billing', customer });
    expect((await pos_orders.findOne(pending.id).exec())?.toJSON())
      .toStrictEqual({ ...pending, sentVersion: 8, downgradedFrom: 8, taxAddress: 'billing', customer });
  } finally { await db.remove(); }
});

describe('from version 11', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 11 }));
});

describe('from version 12', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 12 }));
});

describe('from version 13', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 13 }));
});

describe('from version 14', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 14 }));
});

describe('from version 15', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 15 }));
});

describe('from version 16', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 16 }));
});

it('keeps pending and applied version-12 orders with store-priced coupons, a note and a tax address byte for byte through the identity migration to version 13', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  const lineId = builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.setNote('Gift wrap');
  const billing = { city: 'Albany', state: 'NY', postcode: '12207', country: 'US' };
  builder.setCustomer({ id: '7', name: 'Ann Lee', email: 'ann@example.com', billing });
  builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['c', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 8 },
    taxLocation: { taxBasedOn: 'billing', addressUsed: 'billing', location: billing } });
  const coupons = order.coupons!.map(({ lines: _lines, ...coupon }) => coupon);
  const pending: PosOrder = { ...order, coupons, sentVersion: 8, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...pending, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(12));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 12)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    await (await orders.findOne(pending.id).exec())!.incrementalPatch({ coupons: order.coupons, sentVersion: 9 });
    expect((await orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, coupons: order.coupons, sentVersion: 9 });
  } finally { await db.remove(); }
});

it('keeps pending and applied version-13 orders byte for byte through the identity migration to version 14', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  const lineId = builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.setNote('Gift wrap');
  const billing = { city: 'Albany', state: 'NY', postcode: '12207', country: 'US' };
  builder.setCustomer({ id: '7', name: 'Ann Lee', email: 'ann@example.com', billing });
  builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['c', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 9 },
    taxLocation: { taxBasedOn: 'billing', addressUsed: 'billing', location: billing } });
  const pending: PosOrder = { ...order, sentVersion: 9, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...pending, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(13));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 13)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const ids = { storeOrderId: '4711', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298', lines: [{ ...pending.lines[0], storeLineId: '11' }] };
    await (await orders.findOne(pending.id).exec())!.incrementalPatch(ids);
    expect((await orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, ...ids });
  } finally { await db.remove(); }
});

it('keeps version-14 orders with and without a store order byte for byte through the identity migration to version 15', async () => {
  const REV_A = 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298';
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const row1 = finalizeOrder(builder.getSnapshot()), row2 = { ...row1, id: uuidv7(), storeOrderId: '4711', baseRevision: REV_A.slice(0, 64),
    lines: [{ ...row1.lines[0], storeLineId: '11' }], payments: [{ ...row1.payments[0], storePaymentId: '21' }] };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(14));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([row1, row2]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([row1, row2].map((row) => olderDocument(storage, name, row.id, 14)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    for (const [index, row] of [row1, row2].entries()) {
      const migrated = await orders.findOne(row.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(row);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    await (await orders.findOne(row2.id).exec())!.incrementalPatch({ baseRevision: REV_A, refundDueMinor: 250 });
    expect((await orders.findOne(row2.id).exec())?.toJSON()).toStrictEqual({ ...row2, baseRevision: REV_A, refundDueMinor: 250 });
  } finally { await db.remove(); }
});

it('refuses the current version without its migration strategies, and keeps the order', () => refusedWithoutStrategies(0));

it('never drops a version-0 order that fails validation at the current version: a validating storage stops with DM4 and keeps it, an unvalidated one copies it as is',
  () => neverDropsInvalidOrder(0));

describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory()));

describe('addPosOrderCollection accepts a same-tick insert on memory storage', () => {
  it('accepts a pending order immediately after opening a fresh database', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const order = { ...pendingOrder(2), taxRounding: DEFAULT_TAX_ROUNDING };
    const db = await createRxDatabase({ name: `posinsert${uuidv7().replaceAll('-', '')}`, storage, multiInstance: false });
    try {
      const collection = await addPosOrderCollection(db);
      const inserted = collection.insert(order);
      await expect(inserted).resolves.toMatchObject({ id: order.id, syncStatus: 'pending' });
      expect((await collection.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
    } finally {
      await db.close();
    }
  });

  it('accepts a pending order immediately after migrating a version-2 database', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const name = await seed(storage, pendingOrder(2), 2);
    const order = { ...pendingOrder(2), taxRounding: DEFAULT_TAX_ROUNDING };
    const db = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      const collection = await addPosOrderCollection(db);
      const inserted = collection.insert(order);
      await expect(inserted).resolves.toMatchObject({ id: order.id, syncStatus: 'pending' });
      expect((await collection.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
    } finally {
      await db.close();
    }
  });
});

/** `storage`, but every write to `pos_orders` never settles: like a stuck migration batch. */
function stuckWrites(storage: RxStorage<any, any>): RxStorage<any, any> {
  return { ...storage, createStorageInstance: async (params) => {
    const instance = await storage.createStorageInstance(params);
    if (params.collectionName !== 'pos_orders') return instance;
    return new Proxy(instance, { get: (target: any, key) => key === 'bulkWrite'
      ? () => new Promise(() => undefined)
      : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
  } };
}

async function closesWithinWaitLimit(from: Origin) {
  const memory = getRxStorageMemory();
  const good = pendingOrder(from);
  const name = `posopen${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, memory, olderCollection(from));
  await (await before.added).pos_orders.insert(good);
  await before.db.close();

  const db = await createRxDatabase({ name, storage: stuckWrites(memory), multiInstance: false });
  addPosOrderCollection(db).catch(() => undefined);
  // Real, short wait for the call above to reach the stuck write, before faking the clock.
  await new Promise((resolve) => setTimeout(resolve, 50));

  vi.useFakeTimers();
  try {
    const closing = db.close();
    await vi.advanceTimersByTimeAsync(POS_ORDER_MIGRATION_CLOSE_WAIT_MS + 1000);
    await expect(closing).resolves.toBe(true);
  } finally {
    vi.useRealTimers();
  }
  // The order was never touched by the stuck run: it is still in the older version's storage for the next open.
  expect(await olderDocument(memory, name, good.id, from)).toMatchObject(good);
}

it('closes within the close-wait limit even when a migration never settles, and never loses the order', () => closesWithinWaitLimit(0));

async function refusesMultiInstance(from?: Origin) {
  const memory = getRxStorageMemory();
  // From version 1 a version-1 order waits in its storage, and stays there; the version-0 run keeps its empty database.
  const order = pendingOrder(from);
  const name = from === undefined ? `posopen${uuidv7().replaceAll('-', '')}` : await seed(memory, order, from);
  const db = await createRxDatabase({ name, storage: memory, multiInstance: true });
  try {
    await expect(addPosOrderCollection(db)).rejects.toThrow('addPosOrderCollection: multiInstance databases are not supported (ADR-061)');
    expect(db.collections.pos_orders).toBeUndefined();
  } finally {
    await db.close();
  }
  if (from !== undefined) expect(await olderDocument(memory, name, order.id, from)).toMatchObject(order);
}

it('refuses a multiInstance database before any reset, and adds no collection', () => refusesMultiInstance());

async function oneOnCloseHandler(from: Origin) {
  const memory = getRxStorageMemory();
  const bad = { ...pendingOrder(from), syncStatus: 'queued' } as unknown as PosOrder;
  const name = `posopen${uuidv7().replaceAll('-', '')}`;
  const before = await open(name, memory, olderCollection(from));
  await (await before.added).pos_orders.insert(bad);
  await before.db.close();

  // RxDB's own migration-state plumbing registers its own db.onClose handler per attempt too
  // (unrelated to this function), so only entries this function itself pushed are counted.
  const ours = (target: { onClose: Array<() => unknown> }) =>
    target.onClose.filter((handler) => handler.toString().includes('waitWithTimeout')).length;

  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage: memory }), multiInstance: false });
  expect(ours(db)).toBe(0);
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(addPosOrderCollection(db)).rejects.toMatchObject({ code: 'DM4' });
  }
  // Still one, not three: this is the fix.
  expect(ours(db)).toBe(1);
  await db.close();

  // The same database, fixed: the earlier runs' replications no longer wake on this write.
  const fixing = await open(name, memory, olderCollection(from));
  await (await (await fixing.added).pos_orders.findOne(bad.id).exec())!.incrementalPatch({ syncStatus: 'pending' });
  await fixing.db.close();

  const reopened = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage: memory }), multiInstance: false });
  expect(await (await addPosOrderCollection(reopened)).count().exec()).toBe(1);
  expect(ours(reopened)).toBe(1);
  await reopened.close();
}

it('keeps at most one db.onClose handler across DM4 retries, and the fixed reopen of the same database gets its own one', () => oneOnCloseHandler(0));

/** The backstop: an open on a database whose close has begun rejects with the coded error, and writes nothing. */
async function refusesClosingDatabase(from: Origin) {
  const memory = getRxStorageMemory();
  const order = pendingOrder(from);
  const name = await seed(memory, order, from);
  const db = await createRxDatabase({ name, storage: memory, multiInstance: false });
  const closing = db.close();
  const error = await addPosOrderCollection(db).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PosOrderOpenClosedError);
  expect(error).toMatchObject({ code: 'POS_ORDER_OPEN_CLOSED' });
  await closing;
  expect(db.collections.pos_orders).toBeUndefined();
  expect(await olderDocument(memory, name, order.id, from)).toMatchObject(order);
}

it('an open on a database whose close has begun rejects with the coded error and keeps the order', () => refusesClosingDatabase(0));

/**
 * The backstop: the open is held before it removes the migration checkpoint for longer than a close
 * waits. Once it resumes, it stops with the coded error before any write, and the next open migrates the order.
 */
async function stopsOnceCloseGivesUp(from: Origin) {
  const memory = getRxStorageMemory();
  const order = pendingOrder(from);
  const name = await seed(memory, order, from);
  let release!: () => void;
  let reached!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const paused = new Promise<void>((resolve) => { reached = resolve; });
  const holding: RxStorage<any, any> = { ...memory, createStorageInstance: async (params) => {
    if (params.collectionName.startsWith('rx-migration-state-meta-')) { reached(); await held; }
    return memory.createStorageInstance(params);
  } };
  const db = await createRxDatabase({ name, storage: holding, multiInstance: false });
  const opening = addPosOrderCollection(db).catch((e: unknown) => e);
  await paused;

  vi.useFakeTimers();
  try {
    const closing = db.close();
    await vi.advanceTimersByTimeAsync(POS_ORDER_MIGRATION_CLOSE_WAIT_MS + 1000);
    await expect(closing).resolves.toBe(true);
  } finally {
    vi.useRealTimers();
  }
  release();
  const error = await opening;
  expect(error).toBeInstanceOf(PosOrderOpenClosedError);
  expect(error).toMatchObject({ code: 'POS_ORDER_OPEN_CLOSED' });
  expect(await olderDocument(memory, name, order.id, from)).toMatchObject(order);

  const next = await createRxDatabase({ name, storage: memory, multiInstance: false });
  expect((await (await addPosOrderCollection(next)).findOne(order.id).exec())?.toJSON())
    .toStrictEqual({ ...order, sentVersion: order.sentVersion ?? (from === 2 ? 3 : 1), taxRounding: DEFAULT_TAX_ROUNDING });
  await next.close();
}

it('an open held past the close-wait limit stops with the coded error before any write, and the next open migrates the order',
  () => stopsOnceCloseGivesUp(0));

// The same set from version 1 to the current version: a version-1 order carries its `sessionId`, and keeps it.
describe('from version 1', () => {
  it('keeps a pending, unsynced version-1 order, with its sessionId, byte for byte through the migration to the current version', () => keepsPendingOrder(1));
  it('refuses the current version without its migration strategies, and keeps the version-1 order', () => refusedWithoutStrategies(1));
  it('never drops a version-1 order that fails validation at the current version: a validating storage stops with DM4 and keeps it, an unvalidated one copies it as is',
    () => neverDropsInvalidOrder(1));
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 1 }));
  it('closes within the close-wait limit even when a migration never settles, and never loses the version-1 order', () => closesWithinWaitLimit(1));
  it('refuses a multiInstance database before any reset, adds no collection, and keeps the version-1 order', () => refusesMultiInstance(1));
  it('keeps at most one db.onClose handler across DM4 retries, and the fixed reopen of the same database gets its own one', () => oneOnCloseHandler(1));
  it('an open on a database whose close has begun rejects with the coded error and keeps the version-1 order', () => refusesClosingDatabase(1));
  it('an open held past the close-wait limit stops with the coded error before any write, and the next open migrates the version-1 order',
    () => stopsOnceCloseGivesUp(1));
});

describe('from version 2', () => {
  it('keeps a pending, unsynced version-2 order with sessionId, lateSessionId, display and taxByRate byte for byte through the migration to the current version', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const order = pendingOrder(2);
    const original = { ...structuredClone(order), sentVersion: 3, taxRounding: DEFAULT_TAX_ROUNDING };
    expect(order.sessionId).toHaveLength(36);
    expect(order.lateSessionId).toHaveLength(36);
    expect(order.display).toBeDefined();
    expect(order.taxByRate).toBeDefined();
    const name = await seed(storage, order, 2);
    const stored = await olderDocument(storage, name, order.id, 2);
    const after = await open(name, storage, posOrderCollection());
    try {
      const { pos_orders } = await after.added;
      const migrated = await pos_orders.findOne(order.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(stored._meta);
      const pending = await pos_orders.find({ selector: { syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] }).exec();
      expect(pending.map((doc) => doc.id)).toEqual([order.id]);
    } finally {
      await after.db.close();
    }
  });
  it('refuses the current version without its migration strategies, and keeps the version-2 order', () => refusedWithoutStrategies(2));
  it('never drops a version-2 order that fails validation at the current version: a validating storage stops with DM4 and keeps it, an unvalidated one copies it as is',
    () => neverDropsInvalidOrder(2));
  it('never drops a version-2 order whose sessionId is longer than 36 characters: a validating storage stops with DM4 and keeps it', async () => {
    const memory = getRxStorageMemory();
    const order = { ...pendingOrder(2), sessionId: 's'.repeat(37) };
    const storage = wrappedValidateAjvStorage({ storage: memory });
    const name = await seed(storage, order, 2);
    const before = await olderDocument(storage, name, order.id, 2);
    const after = await open(name, storage, posOrderCollection());
    const error = await after.added.catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'DM4' });
    expect(JSON.stringify(error)).toContain('/sessionId');
    await after.db.close();
    expect(await olderDocument(storage, name, order.id, 2)).toStrictEqual(before);
  });
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 2 }));
  it('closes within the close-wait limit even when a migration never settles, and never loses the version-2 order', () => closesWithinWaitLimit(2));
  it('refuses a multiInstance database before any reset, adds no collection, and keeps the version-2 order', () => refusesMultiInstance(2));
  it('keeps at most one db.onClose handler across DM4 retries, and the fixed reopen of the same database gets its own one', () => oneOnCloseHandler(2));
  it('an open on a database whose close has begun rejects with the coded error and keeps the version-2 order', () => refusesClosingDatabase(2));
  it('an open held past the close-wait limit stops with the coded error before any write, and the next open migrates the version-2 order',
    () => stopsOnceCloseGivesUp(2));
});

// Version 3 is what every tester on main holds. `sentVersion` and `downgradedFrom` are the outbox's version fallback:
// an order that lost them would be re-sent at a higher order.create version than the store may already have applied.
describe('from version 3', () => {
  it('keeps a pending, unsynced version-3 order with every optional field set byte for byte through the migration to the current version', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const order: OlderPosOrder = { ...pendingOrder(3), serverRefs: { orderId: 'server-1', displayId: '#1001', totalMinor: 3451 } };
    const original = { ...structuredClone(order), taxRounding: DEFAULT_TAX_ROUNDING };
    const optional = ['note', 'registerId', 'sessionId', 'cashierRef', 'serverRefs', 'warnings', 'error', 'lateSessionId', 'sentVersion',
      'downgradedFrom', 'display', 'taxByRate'];
    for (const key of optional) expect(order, key).toHaveProperty(key);
    expect(order).toMatchObject({ sentVersion: 2, downgradedFrom: 3, customer: { id: 'c1', name: 'Customer', email: 'buyer@example.com' } });
    expect(order.payments.map((payment) => Object.keys(payment).sort())).toEqual([
      ['amountMinor', 'id', 'method', 'reference'], ['amountMinor', 'changeMinor', 'id', 'method', 'tenderedMinor']]);
    const name = await seed(storage, order, 3);
    const stored = await olderDocument(storage, name, order.id, 3);
    const after = await open(name, storage, posOrderCollection());
    try {
      const { pos_orders } = await after.added;
      const migrated = await pos_orders.findOne(order.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON()).not.toHaveProperty('localWarnings');
      expect(migrated?.toJSON()).not.toHaveProperty('serverFailures');
      expect(migrated?.toJSON(true)._meta).toEqual(stored._meta);
      const pending = await pos_orders.find({ selector: { syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] }).exec();
      expect(pending.map((doc) => doc.id)).toEqual([order.id]);
    } finally {
      await after.db.close();
    }
  });
  it('refuses the current version without its migration strategies, and keeps the version-3 order', () => refusedWithoutStrategies(3));
  it('never drops a version-3 order that fails validation at the current version: a validating storage stops with DM4 and keeps it, an unvalidated one copies it as is',
    () => neverDropsInvalidOrder(3));
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 3 }));
  it('closes within the close-wait limit even when a migration never settles, and never loses the version-3 order', () => closesWithinWaitLimit(3));
  it('refuses a multiInstance database before any reset, adds no collection, and keeps the version-3 order', () => refusesMultiInstance(3));
  it('keeps at most one db.onClose handler across DM4 retries, and the fixed reopen of the same database gets its own one', () => oneOnCloseHandler(3));
  it('an open on a database whose close has begun rejects with the coded error and keeps the version-3 order', () => refusesClosingDatabase(3));
  it('an open held past the close-wait limit stops with the coded error before any write, and the next open migrates the version-3 order',
    () => stopsOnceCloseGivesUp(3));
});

describe('from version 17', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 17 }));
});

describe('from version 18', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 18 }));

  it('M1 preserves store-priced coupon lines byte for byte at 19, then stores carried fields and countedInClosureOf', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: true } });
    const lineId = builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1190, currency: 'EUR' } });
    builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['c', { couponId: '1', lines: [{ lineId, amountMinor: 100 }] }]]) });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const pending = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } });
    const applied: PosOrder = { ...pending, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: pending.totalMinor } };
    const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(18));
    expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
    await before.db.close();
    const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 18)));
    const db = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const [index, original] of [pending, applied].entries()) {
        const migrated = await orders.findOne(original.id).exec();
        expect(migrated?.toJSON()).toStrictEqual(original);
        expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
      }
      const carried: PosOrder = { ...pending, id: uuidv7(), countedInClosureOf: uuidv7(),
        coupons: pending.coupons!.map((coupon) => ({ ...coupon, carried: true,
          lines: coupon.lines!.map((line) => ({ ...line, amountMinor: 100 })) })) };
      await orders.insert(carried);
      expect((await orders.findOne(carried.id).exec())?.toJSON()).toStrictEqual(carried);
    } finally { await db.remove(); }
  });
});

describe('from version 19', () => {
  describe('addPosOrderCollection on memory storage', () => addPosOrderCollectionTests(() => getRxStorageMemory(), { from: 19 }));

  it('M1 keeps pending and applied version-19 orders byte for byte at 20, then stores a payment takenAt', async () => {
    const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: true } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1190, currency: 'EUR' } });
    builder.addPayment({ method: 'external', methodId: 'card', amountMinor: 500, reference: 'ref-1' });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor - 500 });
    const pending = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } });
    const applied: PosOrder = { ...pending, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: pending.totalMinor } };
    const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(19));
    expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
    await before.db.close();
    const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 19)));
    const db = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const [index, original] of [pending, applied].entries()) {
        const migrated = await orders.findOne(original.id).exec();
        expect(migrated?.toJSON()).toStrictEqual(original);
        expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
      }
      const taken: PosOrder = { ...pending, id: uuidv7(), payments: pending.payments.map((payment) => ({ ...payment, takenAt: '2026-11-21T10:15:00.000Z' })) };
      await orders.insert(taken);
      expect((await orders.findOne(taken.id).exec())?.toJSON()).toStrictEqual(taken);
    } finally { await db.remove(); }
  });
});

it("M1 keeps pending and applied version-17 orders byte for byte through the identity migration to version 29, then stores order.create 12's fields (ADR-092)", async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', sku: 'SKU-1', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.setCustomer({ id: '7', name: 'Ann Lee', email: 'ann@example.com', billing: { city: 'Albany', state: 'NY', country: 'US' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 11 } });
  const pending: PosOrder = { ...order, sentVersion: 11, downgradedFrom: 11, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied: PosOrder = { ...pending, id: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'server-1', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(17));
  expect((await (await before.added).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await before.db.close();
  const originals = await Promise.all([pending, applied].map((original) => olderDocument(storage, name, original.id, 17)));
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = await orders.findOne(original.id).exec();
      expect(migrated?.toJSON()).toStrictEqual(original);
      expect(migrated?.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const fields = { sentVersion: 12 as const, downgradedFrom: 12 as const, attentionHandledFor: pending.commandId,
      customer: { ...pending.customer, taxIds: [{ type: 'eu_vat', value: 'DE123456789', country: 'DE', label: 'VAT number' }, { type: 'us_ein', value: '12-3456789' }] },
      meta: [{ key: 'po_number', value: 'PO-1' }, { key: 'gift_message', value: '' }],
      lines: [{ ...pending.lines[0], sku: 'SKU-1-EDIT', catalogueSku: 'SKU-1' }] };
    await (await orders.findOne(pending.id).exec())!.incrementalPatch(fields);
    expect((await orders.findOne(pending.id).exec())?.toJSON()).toStrictEqual({ ...pending, ...fields });
  } finally { await db.remove(); }
});

it('M25a–c preserves v24 exempt and non-exempt orders, then stores a v25 reason and rejects malformed reasons', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const order = finalizeOrder(builder.getSnapshot());
  const pending: PosOrder = { ...order, taxExempt: true, sentVersion: 12 };
  const applied: PosOrder = { ...order, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(24));
  const { pos_orders } = await before.added;
  const originals = await Promise.all([pending, applied].map(async original => (await pos_orders.insert(original)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = (await orders.findOne(original.id).exec())!;
      expect(migrated.toJSON()).toStrictEqual(original);
      expect(migrated.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const exempt: PosOrder = { ...pending, id: uuidv7(), commandId: uuidv7(), sentVersion: 13,
      taxExemptReason: { text: 'Charity, form ST-5 on file', certificateId: 'ST5-0042' } };
    await orders.insert(exempt);
    expect((await orders.findOne(exempt.id).exec())?.toJSON()).toStrictEqual(exempt);
    for (const taxExemptReason of [{ certificateId: 'ST5-0042' }, { text: 'Charity', extra: true }]) {
      await expect(orders.insert({ ...exempt, id: uuidv7(), taxExemptReason } as PosOrder)).rejects.toMatchObject({ code: 'VD2' });
    }
  } finally { await db.remove(); }
});

it("M26a–c preserves v25 pending and applied orders with custom lines, then stores a v26 custom line's facts and rejects false (ADR-099)", async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: `custom:${uuidv7()}`, custom: true, name: 'Gift wrap', sku: 'WRAP', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 300 });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 13 } });
  expect(order.lines[0].custom).toBeDefined();
  const pending: PosOrder = { ...order, sentVersion: 13, downgradedFrom: 13 };
  const applied: PosOrder = { ...order, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: order.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(25));
  const { pos_orders } = await before.added;
  const originals = await Promise.all([pending, applied].map(async original => (await pos_orders.insert(original)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = (await orders.findOne(original.id).exec())!;
      expect(migrated.toJSON()).toStrictEqual(original);
      expect(migrated.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const withFacts = (custom: object) => ({ ...pending, id: uuidv7(), commandId: uuidv7(), sentVersion: 14,
      lines: [{ ...pending.lines[0], custom: { ...pending.lines[0].custom!, ...custom } }, pending.lines[1]] }) as PosOrder;
    const facts = withFacts({ virtual: true, downloadable: true });
    await orders.insert(facts);
    expect((await orders.findOne(facts.id).exec())?.toJSON()).toStrictEqual(facts);
    for (const custom of [{ virtual: false }, { downloadable: false }]) {
      await expect(orders.insert(withFacts(custom))).rejects.toMatchObject({ code: 'VD2' });
    }
  } finally { await db.remove(); }
});

it('M27a–c preserves v26 pending and applied sales and validates stored server capture fields', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const pending = finalizeOrder(builder.getSnapshot());
  const applied: PosOrder = { ...pending, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: pending.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(26));
  const { pos_orders } = await before.added;
  const originals = await Promise.all([pending, applied].map(async original => (await pos_orders.insert(original)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = (await orders.findOne(original.id).exec())!;
      expect(migrated.toJSON()).toStrictEqual(original);
      expect(migrated.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const payment = { ...pending.payments[0], method: 'external' as const, captureMode: 'server', paymentIntentId: 'pi_1' };
    const server = { ...pending, id: uuidv7(), commandId: uuidv7(), payments: [payment] };
    await orders.insert(server);
    expect((await orders.findOne(server.id).exec())?.toJSON()).toStrictEqual(server);
    for (const invalid of [{ paymentIntentId: '' }, { paymentIntentId: 'x'.repeat(256) }, { captureMode: '' }]) {
      await expect(orders.insert({ ...server, id: uuidv7(), payments: [{ ...payment, ...invalid }] })).rejects.toMatchObject({ code: 'VD2' });
    }
  } finally { await db.remove(); }
});

it('M28 preserves v27 pending and applied sales and validates toCheckSessionId', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const pending = finalizeOrder(builder.getSnapshot());
  const applied: PosOrder = { ...pending, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: pending.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(27));
  const { pos_orders } = await before.added;
  const originals = await Promise.all([pending, applied].map(async original => (await pos_orders.insert(original)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = (await orders.findOne(original.id).exec())!;
      expect(migrated.toJSON()).toStrictEqual(original);
      expect(migrated.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const carried = { ...pending, id: uuidv7(), commandId: uuidv7(), toCheckSessionId: 'session-t' };
    await orders.insert(carried);
    expect((await orders.findOne(carried.id).exec())?.toJSON()).toStrictEqual(carried);
    await expect(orders.insert({ ...carried, id: uuidv7(), toCheckSessionId: 'x'.repeat(37) })).rejects.toMatchObject({ code: 'VD2' });
  } finally { await db.remove(); }
});

it('M29 preserves v28 pending and applied sales and validates pay-back fields', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const pending = finalizeOrder(builder.getSnapshot());
  const applied: PosOrder = { ...pending, id: uuidv7(), commandId: uuidv7(), syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: pending.totalMinor } };
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, olderCollection(28));
  const { pos_orders } = await before.added;
  const originals = await Promise.all([pending, applied].map(async original => (await pos_orders.insert(original)).toJSON(true)));
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const [index, original] of [pending, applied].entries()) {
      const migrated = (await orders.findOne(original.id).exec())!;
      expect(migrated.toJSON()).toStrictEqual(original);
      expect(migrated.toJSON(true)._meta).toEqual(originals[index]._meta);
    }
    const payment = { ...pending.payments[0], paidBackMinor: 10, paidBackKind: 'cash_returned' as const };
    const paidBack = { ...pending, id: uuidv7(), commandId: uuidv7(), payments: [payment], refundDueMinor: 10 };
    await orders.insert(paidBack);
    expect((await orders.findOne(paidBack.id).exec())?.toJSON()).toStrictEqual(paidBack);
    await expect(orders.insert({ ...paidBack, id: uuidv7(), payments: [{ ...payment, paidBackMinor: 0 }] })).rejects.toMatchObject({ code: 'VD2' });
  } finally { await db.remove(); }
});
it('M1: a version-29 row migrates to version 30 unchanged', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const schema = { ...versionThirty(), version: 29 };
  delete (schema.properties.payments.items as { properties: Record<string, unknown> }).properties.holdCancelledMinor;
  const { 30: _thirty, 31: _thirtyOne, 32: _thirtyTwo, 33: _thirtyThree, 34: _thirtyFour, 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const name = `posmigrate${uuidv7().replaceAll('-', '')}`, before = await open(name, storage, { schema, migrationStrategies });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const row = finalizeOrder(builder.getSnapshot());
  const original = (await (await before.added).pos_orders.insert(row)).toJSON(true);
  await before.db.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db), migrated = await orders.findOne(row.id).exec();
    expect(orders.schema.version).toBe(40);
    expect(migrated?.toJSON()).toStrictEqual(row);
    expect(migrated?.toJSON(true)._meta).toEqual(original._meta);
  } finally { await db.remove(); }
});
