// @vitest-environment node
// `addPosOrderCollection` on SQLite, the production storage, where a close can interrupt a
// migration that RxDB's own open path leaves running (ADR-032 amendment 2), from version 0, 1, 2 and 3;
// and the order outbox restoring a stored serverFailures there.
import { createRequire } from 'node:module';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react/pure';
import { firstValueFrom } from 'rxjs';
import { readFresh, watchFresh } from '@tallyui/core/rxdb';
import { useRegisterSession } from '@tallyui/pos/register/use-register-session';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { addRxPlugin, createRxDatabase, fillWithDefaultSettings, normalizeMangoQuery, prepareQuery, type RxDatabase } from 'rxdb';
import { RxDBLocalDocumentsPlugin } from 'rxdb/plugins/local-documents';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { createOrderOutbox, type OrderOutbox } from '@tallyui/pos/outbox/order-outbox';
import type { CommandTransport } from '@tallyui/pos/outbox/types';
import { addPosOrderCollectionTests, olderCollection, versionThirtyFour, versionThirtyFive, versionThirtyEight, type OlderPosOrder } from '@tallyui/pos/pos-order/open.test-helper';
import { couponPricingBasis, createOrderBuilder } from '@tallyui/pos/order/order-builder';
import { ensureRegister, mintUuid } from '@tallyui/pos/register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from '@tallyui/pos/register/schemas';
import { closeSession, openSession, stampSession, writeClosure } from '@tallyui/pos/register/session-store';
import { DEFAULT_TAX_ROUNDING } from '@tallyui/pos/tax/exact';
import { finalizeOrder } from '@tallyui/pos/pos-order/finalize';
import { applyOrderPayRecord, bookHeldOrderPay, heldOrderPayCashMinor } from '@tallyui/pos/order-pay/apply-record';
import { addPosOrderCollection, PosOrderOpenClosedError, posOrdersLogger } from '@tallyui/pos/pos-order/open';
import { toOrderCreateEnvelope, toOrderUpdateEnvelope } from '@tallyui/pos/pos-order/command';
import { posOrderCollection } from '@tallyui/pos/pos-order/schema';
import { storeOrderLeft } from '@tallyui/pos/pos-order/store-order-left';
import { openMigratedCollection } from '@tallyui/pos/rxdb/open-migrated-collection';
import type { PosOrder } from '@tallyui/pos/pos-order/types';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';

const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}

// One SQLite handle per test: it serves one database name.
(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true }));

// The same tests from version 1 (a version-1 order carries its sessionId) to the current version.
(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 1', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 1 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 2', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 2 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 3', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 3 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 9', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 9 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 10', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 10 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 11', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 11 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 12', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 12 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 13', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 13 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 14', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 14 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 15', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 15 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 16', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 16 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 17', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 17 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 18', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 18 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 19', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 19 }));

(getRxStorageSQLite ? describe : describe.skip)('addPosOrderCollection on SQLite storage from version 8', () =>
  addPosOrderCollectionTests(() => getRxStorageSQLite!(openNodeSQLite().database), { sqlite: true, from: 8 }));

/** A pending version-3 order with every optional field set: sent at order.create version 3, answered, then downgraded to 2. */
function versionThreeOrder(): OlderPosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 190000, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Item 1', sku: 'SKU1', unitPrice: { amount: 850, currency: 'EUR' }, quantity: 2,
    taxRates: [{ code: 'VAT', ratePpm: 190000 }] });
  builder.addLine({ productId: 'p2', name: 'Item 2', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'terminal' });
  builder.addPayment({ method: 'cash', amountMinor: 3000 });
  builder.setCustomer({ id: 'c1', name: 'Customer', email: 'buyer@example.com' });
  builder.setNote('Sale note');
  // A version-3 till recorded no tax rounding (#287).
  const { taxRounding: _rounding, saleId: _saleId, ...order } = finalizeOrder(builder.getSnapshot(), { registerId: 'r1', cashierRef: 'staff1',
    capabilities: { orderCreate: 3 } });
  return { ...order, lines: [{ ...order.lines[0], taxInclusive: true }, order.lines[1]],
    sessionId: mintUuid(), lateSessionId: mintUuid(), sentVersion: 2, downgradedFrom: 3,
    serverRefs: { orderId: 'server-1', displayId: '#1001', totalMinor: order.totalMinor },
    warnings: [{ code: 'total_mismatch', expectedMinor: 3451, serverMinor: 3452 }], error: { code: 'network', message: 'fetch failed' } };
}

(getRxStorageSQLite ? it : it.skip).each([true, false])(
  'keeps a pending version-3 order with every optional field set byte for byte through the migration to the current version (validated: %s)',
  async (validated) => {
    const handle = openNodeSQLite();
    const storage = getRxStorageSQLite!(handle.database);
    const name = `posorder${uuidv7().replaceAll('-', '')}`;
    const original = versionThreeOrder();
    const optional = ['note', 'registerId', 'sessionId', 'cashierRef', 'serverRefs', 'warnings', 'error', 'lateSessionId', 'sentVersion',
      'downgradedFrom', 'display', 'taxByRate'];
    for (const key of optional) expect(original, key).toHaveProperty(key);
    expect(original.payments.map((payment) => Object.keys(payment).sort())).toEqual([
      ['amountMinor', 'id', 'method', 'reference'], ['amountMinor', 'changeMinor', 'id', 'method', 'tenderedMinor']]);

    const older = await createRxDatabase({ name, storage, multiInstance: false });
    const metadata = (await (await older.addCollections({ pos_orders: olderCollection(3) })).pos_orders.insert(structuredClone(original)))
      .toJSON(true)._meta;
    await older.close();

    const db = await createRxDatabase({ name, storage: validated ? wrappedValidateAjvStorage({ storage }) : storage, multiInstance: false });
    try {
      const orders = await addPosOrderCollection(db);
      const migrated = await orders.findOne(original.id).exec();
      // Plus version 6's taxRounding: the default its figures were computed with.
      expect(migrated?.toJSON()).toStrictEqual({ ...original, taxRounding: DEFAULT_TAX_ROUNDING });
      expect(migrated?.toJSON(true)._meta).toStrictEqual(metadata);
      const pending = await orders.find({ selector: { syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] }).exec();
      expect(pending.map((doc) => doc.toJSON())).toStrictEqual([{ ...original, taxRounding: DEFAULT_TAX_ROUNDING }]);
    } finally {
      await db.close();
    }
    // Nothing is left in the version-3 storage.
    const raw = await storage.createStorageInstance<PosOrder>({ databaseName: name, collectionName: 'pos_orders',
      schema: fillWithDefaultSettings(olderCollection(3).schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
    try {
      expect(await raw.findDocumentsById([original.id], true)).toEqual([]);
    } finally {
      await raw.close();
      handle.raw.close();
    }
  });

(getRxStorageSQLite ? it : it.skip).each([true, false])(
  'keeps what the order-pay page took, and its held legs, over a reopen (validated: %s)', async (validated) => {
    const handle = openNodeSQLite();
    const storage = getRxStorageSQLite!(handle.database);
    const name = `posorder${uuidv7().replaceAll('-', '')}`;
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 1000 });
    const { saleId: _sale, ...sale } = finalizeOrder(builder.getSnapshot(), { registerId: 'r1', cashierRef: 'staff1', capabilities: { orderCreate: 3 } });
    const order: PosOrder = { ...sale, saleId: uuidv7(), payments: [], serverRefs: { orderId: '203', totalMinor: 1000 } };
    const attemptId = uuidv7();
    const applied = applyOrderPayRecord(order, {
      attemptId, saleId: order.saleId!, storeOrderId: '203', currency: 'EUR', paidAt: order.createdAt,
      readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: 600,
      payments: [{ id: 'a1', method: 'cod', amountMinor: 600, drawer: true }, { id: 'a2', method: 'stripe', amountMinor: 400, drawer: false }],
    }, { registerId: 'r1' });
    if (applied.kind !== 'applied') throw new Error(applied.kind);
    const open = () => createRxDatabase({ name, storage: validated ? wrappedValidateAjvStorage({ storage }) : storage, multiInstance: false });

    const first = await open();
    await (await addPosOrderCollection(first)).insert(structuredClone(applied.order));
    await first.close();

    const db = await open();
    try {
      const orders = await addPosOrderCollection(db);
      const doc = await orders.findOne(order.id).exec(true);
      const stored = doc.toMutableJSON() as PosOrder;
      expect(stored).toStrictEqual(applied.order);
      expect(stored).not.toHaveProperty('sessionId');
      expect(stored.payments.map((leg) => [leg.orderPayAttemptId, leg.amountMinor, 'sessionId' in leg])).toEqual([[attemptId, 600, false], [attemptId, 400, false]]);
      expect(heldOrderPayCashMinor([stored], 'r1')).toBe(600);
      const { register_sessions: sessions } = await db.addCollections({ register_sessions: registerSessionCreator() });
      const { id: sessionId } = await openSession(sessions, { registerId: 'r1', storeKey: 'store', openedBy: 'staff1',
        expectedFloatMinor: 0, countedFloatMinor: 0, businessDay: { year: 2026, month: 12, day: 21 } });
      const booked = await bookHeldOrderPay(stored, sessionId, sessions, 'r1');
      expect(booked.payments).toStrictEqual(stored.payments);
      await doc.incrementalPatch({ sessionId: booked.sessionId });
      const after = (await orders.findOne(order.id).exec(true)).toMutableJSON() as PosOrder;
      expect(after.sessionId).toBe(sessionId);
      expect(after.payments.map((leg) => 'sessionId' in leg)).toEqual([false, false]);
      expect(heldOrderPayCashMinor([after], 'r1')).toBe(0);
    } finally {
      await db.close();
      handle.raw.close();
    }
  });

(getRxStorageSQLite ? it : it.skip)('version 4 to 5 records each unrecorded order at its content version, and keeps a downgraded one', async () => {
  const handle = openNodeSQLite();
  const storage = getRxStorageSQLite!(handle.database);
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const { sentVersion: _sent, downgradedFrom: _from, ...figures } = { ...versionThreeOrder(), id: uuidv7(), commandId: uuidv7() };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.applyLineDiscount(builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 500, currency: 'EUR' } }),
    { type: 'fixed', value: 100 });
  builder.addPayment({ method: 'cash', amountMinor: 400 });
  const { taxRounding: _rounding, saleId: _saleId, ...discounted } = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 2 } });
  const downgraded = versionThreeOrder();
  expect(figures.display && figures.taxByRate && !discounted.display && discounted.lines[0].discountMinor > 0).toBeTruthy();
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  await (await older.addCollections({ pos_orders: olderCollection(4) })).pos_orders.bulkInsert(structuredClone([figures, discounted, downgraded]));
  await older.close();
  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    const byId = async (id: string) => (await orders.findOne(id).exec())?.toJSON();
    // Version 6 then records each one's default tax rounding.
    const taxRounding = DEFAULT_TAX_ROUNDING;
    expect(await byId(figures.id)).toStrictEqual({ ...figures, sentVersion: 3, taxRounding });
    expect(await byId(discounted.id)).toStrictEqual({ ...discounted, sentVersion: 2, taxRounding });
    expect(await byId(downgraded.id)).toStrictEqual({ ...downgraded, taxRounding });
    expect(downgraded).toMatchObject({ sentVersion: 2, downgradedFrom: 3 });
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 5 to 6 records the default tax rounding on every older sale, and changes nothing else', async () => {
  const handle = openNodeSQLite();
  const storage = getRxStorageSQLite!(handle.database);
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const pending = { ...versionThreeOrder(), serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...versionThreeOrder(), syncStatus: 'applied' as const, localWarnings: [{ code: 'customer_omitted' as const, field: 'email' as const }] };
  const older = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  await (await older.addCollections({ pos_orders: olderCollection(5) })).pos_orders.bulkInsert(structuredClone([pending, applied]));
  await older.close();
  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) {
      expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual({ ...order, taxRounding: DEFAULT_TAX_ROUNDING });
    }
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 6 to 7 keeps every sale unchanged, without saleId', async () => {
  const handle = openNodeSQLite();
  const storage = getRxStorageSQLite!(handle.database);
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const pending = { ...versionThreeOrder(), taxRounding: DEFAULT_TAX_ROUNDING, serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...versionThreeOrder(), taxRounding: DEFAULT_TAX_ROUNDING, syncStatus: 'applied' as const,
    localWarnings: [{ code: 'customer_omitted' as const, field: 'email' as const }] };
  const older = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  await (await older.addCollections({ pos_orders: olderCollection(6) })).pos_orders.bulkInsert(structuredClone([pending, applied]));
  await older.close();
  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) {
      const migrated = (await orders.findOne(order.id).exec())?.toJSON();
      expect(migrated).toStrictEqual(order);
      expect(migrated).not.toHaveProperty('saleId');
    }
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 7 to 8 keeps pending and applied sales byte for byte', async () => {
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const pending = { ...versionThreeOrder(), saleId: uuidv7(), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 4 as const,
    serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...versionThreeOrder(), taxRounding: DEFAULT_TAX_ROUNDING, syncStatus: 'applied' as const };
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await older.addCollections({ pos_orders: olderCollection(7) })).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await older.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 8 to 9 keeps pending and applied sales byte for byte', async () => {
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const pending = { ...versionThreeOrder(), saleId: uuidv7(), taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: 5 as const,
    serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...versionThreeOrder(), taxRounding: DEFAULT_TAX_ROUNDING, syncStatus: 'applied' as const };
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await older.addCollections({ pos_orders: olderCollection(8) })).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await older.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 9 to 10 keeps pending and applied sales with coupons and line attributes byte for byte', async () => {
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const v9 = (order: OlderPosOrder) => ({ ...order, taxRounding: DEFAULT_TAX_ROUNDING,
    coupons: [{ code: 'save10', couponId: '42', discountMinor: 10, discountTaxMinor: 2 }],
    lines: order.lines.map((line) => ({ ...line, attributes: { Size: 'S' }, regularUnitPriceMinor: 1000 })) });
  const pending = { ...v9(versionThreeOrder()), saleId: uuidv7(), sentVersion: 6 as const,
    serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...v9(versionThreeOrder()), syncStatus: 'applied' as const };
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await older.addCollections({ pos_orders: olderCollection(9) })).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await older.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally {
    await db.close();
    handle.raw.close();
  }
});

(getRxStorageSQLite ? it : it.skip)('version 10 to 11 keeps pending and applied sales with a note byte for byte', async () => {
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const v10 = (order: OlderPosOrder) => ({ ...order, taxRounding: DEFAULT_TAX_ROUNDING, note: 'Gift wrap',
    lines: order.lines.map((line) => ({ ...line, attributes: { Logo: 'Cat' }, anyAttributes: ['Logo'] })) });
  const pending = { ...v10(versionThreeOrder()), saleId: uuidv7(), sentVersion: 6 as const,
    serverFailures: { since: 1000, reason: 'network', isolated: true } };
  const applied = { ...v10(versionThreeOrder()), syncStatus: 'applied' as const };
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await older.addCollections({ pos_orders: olderCollection(10) })).pos_orders.bulkInsert(structuredClone([pending, applied]))).error).toEqual([]);
  await older.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const order of [pending, applied]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally {
    await db.close();
    handle.raw.close();
  }
});

/** A schema-11 till's sale: a note, coupons, line attributes and Any picks, as 3.13 stored it. */
const v11 = (order: OlderPosOrder) => ({ ...order, taxRounding: DEFAULT_TAX_ROUNDING, note: 'Gift wrap',
  coupons: [{ code: 'save10', couponId: '42', discountMinor: 10, discountTaxMinor: 2 }],
  lines: order.lines.map((line) => ({ ...line, attributes: { Logo: 'Cat' }, anyAttributes: ['Logo'], regularUnitPriceMinor: 1000 })) });
const identityTo11 = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [index + 1, (doc: PosOrder) => doc]));

(getRxStorageSQLite ? it : it.skip)('version 11 to 12 keeps sales with and without a customer, a note or coupons byte for byte, beside a local document, through two opens, and resends the same bytes', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const { customer: _customer, note: _note, ...bare } = versionThreeOrder();
  const sales = [
    { ...v11(versionThreeOrder()), saleId: uuidv7(), sentVersion: 7 as const, serverFailures: { since: 1000, reason: 'network', isolated: true } },
    { ...v11(versionThreeOrder()), syncStatus: 'applied' as const, sentVersion: 6 as const, customer: null },
    { ...bare, id: uuidv7(), commandId: uuidv7(), customer: null, taxRounding: DEFAULT_TAX_ROUNDING, sentVersion: undefined, downgradedFrom: undefined },
  ].map((order) => JSON.parse(JSON.stringify(order)) as PosOrder);
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(11) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())?.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        // A schema-11 till sent at most 7; a base-taxed sale goes out at 8 with the same bytes.
        expect(sent(migrated, 8)).toBe(sent(order, 7));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally {
      await db.close();
    }
  }
  handle.raw.close();
});

// The downgrade (#722), measured: a schema-11 till opening the store a schema-12 till wrote, through the same opener, opens
// without an error and finds pos_orders empty (RxDB keeps each schema version in its own table). The schema-12 till then
// reopens it with every order.
(getRxStorageSQLite ? it : it.skip)('a schema-11 till opens a schema-12 store with no orders, and the schema-12 till reopens it with every order', async () => {
  const handle = openNodeSQLite();
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const base = JSON.parse(JSON.stringify({ ...v11(versionThreeOrder()), sentVersion: 7 })) as PosOrder;
  const { downgradedFrom: _from, ...fresh } = base;
  const taxed: PosOrder = { ...fresh, id: uuidv7(), commandId: uuidv7(), sentVersion: 8, taxAddress: 'billing',
    customer: { id: 'c1', name: 'Customer', email: 'buyer@example.com', billing: { city: 'Albany', state: 'NY', country: 'US' } } };
  const current = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await addPosOrderCollection(current)).bulkInsert([base, taxed])).error).toEqual([]);
  await current.close();
  const schemaEleven = () => ({ ...posOrderCollection(), schema: { ...posOrderCollection().schema, version: 11 }, migrationStrategies: identityTo11 });
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  const outcome = await openMigratedCollection<PosOrder>(older, { name: 'pos_orders', creator: schemaEleven, label: 'schema-11 till',
    logger: posOrdersLogger, closedError: (database) => new PosOrderOpenClosedError(database) }, 1000)
    .then(async (orders) => ({ rows: (await orders.find().exec()).length }), (cause: { code?: string }) => ({ code: cause.code }));
  await older.close();
  expect(outcome).toStrictEqual({ rows: 0 });
  const reopened = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(reopened);
    for (const order of [base, taxed]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally {
    await reopened.close();
    handle.raw.close();
  }
});

/** Schema-12 sales as 3.20.1 stored them: coupon totals only, including store-priced coupons. */
function v12Sale(kind: 'store' | 'woo' | 'taxed' | 'bare', version: 12 | 13 = 12): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: {
    pricesIncludeTax: true, getTaxRatePpm: () => 190000,
    ...(kind === 'woo' ? { rounding: { granularity: 'woocommerce', roundAtSubtotal: false } as const } : {}),
    getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: '19.0000', priority: 1, compound: false, shipping: true }],
  }, couponContext: { configs: new Map([['c', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
    product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
  couponIds: new Map([['c', '303']]), productCategories: new Map(), calcDiscountsSequentially: false } });
  const lineId = builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1190, currency: 'EUR' } });
  if (kind === 'store') builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['c', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  if (kind === 'woo') builder.setCoupons(['c']);
  const billing = { city: 'Albany', state: 'NY', postcode: '12207', country: 'US' };
  if (kind === 'taxed') builder.setCustomer({ id: '42', name: 'Ann', billing });
  if (kind !== 'bare') builder.setNote('Gift wrap');
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: version === 13 ? 9 : 8 },
    ...(kind === 'taxed' ? { taxLocation: { taxBasedOn: 'billing', addressUsed: 'billing', location: billing } as const } : {}) });
  if (version === 12 && order.coupons) order.coupons = order.coupons.map(({ lines: _lines, ...coupon }) => coupon);
  return order;
}

(getRxStorageSQLite ? it : it.skip)('version 12 to 13 keeps sales with store-priced and WooCommerce coupons, a tax address and a bare sale byte for byte, beside a local document, through two opens, and resends the same bytes', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = (['store', 'woo', 'taxed', 'bare'] as const).map((kind) => v12Sale(kind));
  sales[1] = { ...sales[1], syncStatus: 'applied', sentVersion: 7, serverRefs: { orderId: 'server-1', totalMinor: sales[1].totalMinor } };
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(12) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())!.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        expect(sent(migrated, 9)).toBe(sent(order, 8));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally { await db.close(); }
  }
  handle.raw.close();
});

(getRxStorageSQLite ? it : it.skip)('version 13 to 14 keeps sales with store-priced and WooCommerce coupons, a tax address and a bare sale byte for byte, beside a local document, through two opens, and resends the same bytes', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = (['store', 'woo', 'taxed', 'bare'] as const).map((kind) => v12Sale(kind, 13));
  sales[1] = { ...sales[1], syncStatus: 'applied', sentVersion: 7, serverRefs: { orderId: 'server-1', totalMinor: sales[1].totalMinor } };
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(13) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())!.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        expect(sent(migrated, 9)).toBe(sent(order, 9));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally { await db.close(); }
  }
  handle.raw.close();
});

/** Schema-15 rows as a schema-15 till stored them (no payment methodId): pos_orders has no leg status, so a voided leg never reaches it. */
function v15Sales(): PosOrder[] {
  const legs = (order: PosOrder, payments: PosOrder['payments']): PosOrder => ({ ...order, payments });
  const cash = v12Sale('bare', 13);
  const taxed = v12Sale('taxed', 13), store = v12Sale('store', 13), woo = v12Sale('woo', 13), reopened = v12Sale('store', 13);
  const external = legs(taxed, [{ id: taxed.payments[0].id, method: 'external', amountMinor: taxed.totalMinor, reference: 'T-9' }]);
  const split = legs(store, [{ id: uuidv7(), method: 'external', amountMinor: 500, reference: 'T-1' },
    { id: store.payments[0].id, method: 'cash', amountMinor: store.totalMinor - 500, tenderedMinor: store.totalMinor - 400, changeMinor: 100 }]);
  // The sale's card leg was voided before completion; only its captured legs were stored.
  const voidedDropped = legs(woo, [{ id: uuidv7(), method: 'external', amountMinor: 300 },
    { id: woo.payments[0].id, method: 'cash', amountMinor: woo.totalMinor - 300, tenderedMinor: woo.totalMinor - 300, changeMinor: 0 }]);
  Object.assign(reopened, { storeOrderId: '4711', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298',
    refundDueMinor: 250, payments: [{ ...reopened.payments[0], storePaymentId: '21' }] });
  reopened.lines[0].storeLineId = '11';
  return [cash, { ...external, syncStatus: 'applied', sentVersion: 9, serverRefs: { orderId: 'server-1', totalMinor: external.totalMinor } },
    split, reopened, voidedDropped].map((order) => JSON.parse(JSON.stringify(order)) as PosOrder);
}

(getRxStorageSQLite ? it : it.skip)('version 15 to 16 keeps a cash, an external, a split, a reopened sale with a locked leg and a sale whose voided leg was dropped, byte for byte, beside a local document, through two opens, and resends the same bytes', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = v15Sales();
  expect(sales.every((order) => order.payments.every((payment) => !('methodId' in payment)))).toBe(true);
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(15) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(order.storeOrderId !== undefined
    ? toOrderUpdateEnvelope(order, 'device-sqlite', 1, { maxVersion }) : toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())!.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        expect(sent(migrated, 10)).toBe(sent(order, 9));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally { await db.close(); }
  }
  handle.raw.close();
});

/** Schema-16 rows as a schema-16 till stored them: legs with a methodId, and a customer's addresses only on a sale taxed by address. */
function v16Sales(): PosOrder[] {
  const ids = (order: PosOrder, methodId: string): PosOrder => ({ ...order, payments: order.payments.map((payment) => ({ ...payment, methodId })) });
  const [cash, external, split, reopened, voidedDropped] = v15Sales();
  const taxed = ids(v12Sale('taxed', 13), 'cod');
  return [ids(cash, 'cod'), external, ids(split, 'stripe_terminal_for_woocommerce'), ids(reopened, 'cod'), voidedDropped,
    { ...taxed, syncStatus: 'applied', sentVersion: 10, serverRefs: { orderId: 'server-2', totalMinor: taxed.totalMinor } }, v12Sale('woo', 13)]
    .map((order) => JSON.parse(JSON.stringify(order)) as PosOrder);
}

(getRxStorageSQLite ? it : it.skip)('version 16 to 17 keeps a cash, an external, a split, a reopened, a taxed and a WooCommerce coupon sale, with and without methodIds, byte for byte, beside a local document, through two opens, and resends the same bytes', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = v16Sales();
  expect(sales.some((order) => order.payments.some((payment) => payment.methodId !== undefined))).toBe(true);
  expect(sales.every((order) => order.taxAddress !== undefined || !(order.customer?.billing || order.customer?.shipping))).toBe(true);
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(16) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(order.storeOrderId !== undefined
    ? toOrderUpdateEnvelope(order, 'device-sqlite', 1, { maxVersion }) : toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())!.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        expect(sent(migrated, 11)).toBe(sent(order, 10));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally { await db.close(); }
  }
  handle.raw.close();
});

/** Schema-17 rows as a schema-17 till stored them: 16's, and a sale with the customer's addresses and no taxAddress, sent at 11. */
function v17Sales(): PosOrder[] {
  const { taxAddress: _taxAddress, ...untaxed } = v12Sale('taxed', 13);
  return [...v16Sales(), JSON.parse(JSON.stringify({ ...untaxed, id: uuidv7(), sentVersion: 11 })) as PosOrder];
}

(getRxStorageSQLite ? it : it.skip)('version 17 to 25 keeps the schema-17 sales and an untaxed sale with addresses byte for byte, beside a local document, through two opens, and resends the same bytes at cap 12 as at 11 (ADR-092)', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = v17Sales();
  expect(sales.some((order) => order.taxAddress === undefined && order.customer?.billing !== undefined)).toBe(true);
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(17) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const sent = (order: PosOrder, maxVersion: number) => JSON.stringify(order.storeOrderId !== undefined
    ? toOrderUpdateEnvelope(order, 'device-sqlite', 1, { maxVersion }) : toOrderCreateEnvelope(order, 'device-sqlite', 1, { maxVersion }));
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) {
        const migrated = (await orders.findOne(order.id).exec())!.toJSON() as PosOrder;
        expect(migrated, `open ${open}`).toStrictEqual(order);
        expect(sent(migrated, 12)).toBe(sent(order, 11));
      }
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
    } finally { await db.close(); }
  }
  handle.raw.close();
});

(getRxStorageSQLite ? it : it.skip)('version 19 to 20 keeps schema-19 sales byte for byte, beside a local document, through two opens, then stores a payment takenAt', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = v17Sales();
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(19) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  for (const open of [1, 2]) {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      for (const order of sales) expect((await orders.findOne(order.id).exec())!.toJSON(), `open ${open}`).toStrictEqual(order);
      expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
      if (open === 2) {
        const taken: PosOrder = { ...sales[0], id: uuidv7(), payments: sales[0].payments.map((payment) => ({ ...payment, takenAt: '2026-11-21T10:15:00.000Z' })) };
        await orders.insert(taken);
        expect((await orders.findOne(taken.id).exec())!.toJSON()).toStrictEqual(taken);
      }
    } finally { await db.close(); }
  }
  handle.raw.close();
});

/** Schema-21 sales: a sale with a cash rounding, a refused sale whose store created its order (nothing paid), an applied sale. */
function v21Sales(): PosOrder[] {
  const [cash, applied] = v17Sales();
  return [{ ...cash, cashRoundings: [{ paymentId: cash.payments[0].id, minor: 2 }] },
    { ...v12Sale('bare', 13), syncStatus: 'rejected', payments: [], error: { code: 'woo_refused', message: 'No', data: { orderId: '4711', displayId: '4711', recorded: 0 } } }, applied]
    .map((order) => JSON.parse(JSON.stringify(order)) as PosOrder);
}

(getRxStorageSQLite ? it : it.skip)('version 21 to 25 keeps schema-21 sales byte for byte, beside a local document, through two opens, then stores a store settlement', async () => {
  addRxPlugin(RxDBLocalDocumentsPlugin);
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const sales = v21Sales(), refused = sales[1];
  const older = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
  expect((await (await older.addCollections({ pos_orders: olderCollection(21) })).pos_orders.bulkInsert(structuredClone(sales))).error).toEqual([]);
  await older.insertLocal('till', { closure: 7 });
  await older.close();
  const open = async <R>(step: (orders: Awaited<ReturnType<typeof addPosOrderCollection>>, db: RxDatabase) => Promise<R>) => {
    const db = await createRxDatabase({ name, storage, multiInstance: false, localDocuments: true });
    try { return await step(await addPosOrderCollection(db), db); } finally { await db.close(); }
  };
  for (const run of [1, 2]) await open(async (orders, db) => {
    expect(orders.schema.version).toBe(40);
    for (const order of sales) expect((await orders.findOne(order.id).exec())!.toJSON(), `open ${run}`).toStrictEqual(order);
    expect((await db.getLocal<{ closure: number }>('till'))?.toJSON().data).toStrictEqual({ closure: 7 });
  });
  expect(storeOrderLeft(refused)).toStrictEqual({ orderId: '4711', reference: '4711', recordedMinor: 0 });
  const attemptId = uuidv7(), at = '2026-11-26T10:15:00.000Z';
  const settlements: NonNullable<PosOrder['storeSettlement']>[] = [{ kind: 'cancel', state: 'sending', attemptId, at },
    { kind: 'cancel', state: 'changed', attemptId, at, storeStatus: 'pos-partial', capturedMinor: 500 },
    { kind: 'cancel', state: 'refused', attemptId, at, code: 'woo_x', message: 'm' }, { kind: 'cancel', state: 'gone', attemptId, at }];
  for (const storeSettlement of settlements) {
    await open(async (orders) => {
      await (await orders.findOne(refused.id).exec())!.incrementalModify((doc) => ({ ...doc, storeSettlement }));
    });
    await open(async (orders) => expect((await orders.findOne(refused.id).exec())!.toJSON()).toStrictEqual({ ...refused, storeSettlement }));
  }
  const last = { ...refused, storeSettlement: settlements[3] };
  await open(async (orders) => {
    const extra = { ...settlements[3], extra: 1 } as unknown as NonNullable<PosOrder['storeSettlement']>;
    await expect((await orders.findOne(refused.id).exec())!.incrementalModify((doc) => ({ ...doc, storeSettlement: extra }))).rejects.toThrow();
  });
  await open(async (orders) => expect((await orders.findOne(refused.id).exec())!.toJSON()).toStrictEqual(last));
  handle.raw.close();
});

/** The database's live `pos_orders` collection records and its `pos_orders` tables, read beneath RxDB (as rxdb-rollback-sqlite.test.ts). */
function storedCollections(raw: DatabaseSync) {
  const records = raw.prepare(`select id from "_rxdb_internal-0" where id like 'collection|pos_orders-%' and deleted = 0 order by id`)
    .all().map((row) => (row as { id: string }).id);
  const tables = raw.prepare(`select name from sqlite_master where type = 'table' and name like 'pos_orders-%' order by name`)
    .all().map((row) => (row as { name: string }).name);
  return { records, tables };
}

(getRxStorageSQLite ? it : it.skip)('a till that went back to schema 21 after the v25 open keeps every order once it opens at 25 again', async () => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const [cash, refused] = v21Sales();
  const settled: PosOrder = { ...refused, storeSettlement: { kind: 'cancel', state: 'done', attemptId: uuidv7(), at: '2026-11-26T10:15:00.000Z',
    storeStatus: 'cancelled' } };
  const current = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await addPosOrderCollection(current)).bulkInsert([cash, settled])).error).toEqual([]);
  await current.close();
  const rungBack: PosOrder = { ...cash, id: uuidv7(), commandId: uuidv7() };
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  const outcome = await openMigratedCollection<PosOrder>(older, { name: 'pos_orders', creator: () => olderCollection(21), label: 'schema-21 till',
    logger: posOrdersLogger, closedError: (database) => new PosOrderOpenClosedError(database) }, 1000)
    .then(async (orders) => {
      const rows = (await orders.find().exec()).length;
      return { rows, inserted: (await orders.bulkInsert([structuredClone(rungBack)])).error.length === 0 };
    }, (cause: { code?: string }) => ({ code: cause.code }));
  await older.close();
  // Measured: the previous app opens without an error and finds pos_orders empty (each schema version has its own table),
  // and its new sale goes into a schema-21 table beside the schema-22 one.
  expect(outcome).toStrictEqual({ rows: 0, inserted: true });
  const both = ['collection|pos_orders-21', 'collection|pos_orders-40'];
  expect(storedCollections(handle.raw)).toStrictEqual({ records: both, tables: both.map((id) => id.slice('collection|'.length)) });
  const reopened = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(reopened);
    expect(await orders.count().exec()).toBe(3);
    for (const order of [cash, settled, rungBack]) expect((await orders.findOne(order.id).exec())?.toJSON()).toStrictEqual(order);
  } finally { await reopened.close(); }
  // The reopen at 22 migrates the schema-21 sale in and removes the schema-21 store.
  expect(storedCollections(handle.raw)).toStrictEqual({ records: ['collection|pos_orders-40'], tables: ['pos_orders-40'] });
  handle.raw.close();
});

(getRxStorageSQLite ? it : it.skip)('a schema-12 till opens a schema-13 store with no orders, and the schema-13 till reopens it with every order', async () => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`, order = v12Sale('store');
  order.coupons![0].lines = [{ lineId: order.lines[0].id, discountMinor: 84, discountTaxMinor: 16 }];
  order.sentVersion = 9;
  const sales = [order, v12Sale('taxed')], current = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await addPosOrderCollection(current)).bulkInsert(sales)).error).toEqual([]);
  await current.close();
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  const outcome = await openMigratedCollection<PosOrder>(older, { name: 'pos_orders', creator: () => olderCollection(12), label: 'schema-12 till',
    logger: posOrdersLogger, closedError: (database) => new PosOrderOpenClosedError(database) }, 1000)
    .then(async (orders) => ({ rows: (await orders.find().exec()).length }), (cause: { code?: string }) => ({ code: cause.code }));
  await older.close();
  expect(outcome).toStrictEqual({ rows: 0 });
  const reopened = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(reopened);
    for (const original of sales) expect((await orders.findOne(original.id).exec())?.toJSON()).toStrictEqual(original);
  } finally { await reopened.close(); handle.raw.close(); }
});

(getRxStorageSQLite ? it : it.skip).each([13, 14] as const)('a schema-%i till opens a schema-15 store with no orders, and the schema-15 till reopens it with every order', async (from) => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`, order = v12Sale('store', 13);
  order.storeOrderId = '4711';
  order.baseRevision = 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298';
  order.refundDueMinor = 250;
  order.lines[0].storeLineId = '11';
  order.fees = [{ id: 'fee-1', name: 'Bag', amountMinor: 20, taxStatus: 'none', netMinor: 20, taxMicros: '0', taxLines: [], storeLineId: '12' }];
  order.shipping = [{ id: 'shipping-1', name: 'Delivery', amountMinor: 30, taxStatus: 'none', netMinor: 30, taxMicros: '0', taxLines: [], storeLineId: '13' }];
  order.payments[0].storePaymentId = '21';
  const sales = [order, v12Sale('taxed', 13)], current = await createRxDatabase({ name, storage, multiInstance: false });
  expect((await (await addPosOrderCollection(current)).bulkInsert(sales)).error).toEqual([]);
  await current.close();
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  const outcome = await openMigratedCollection<PosOrder>(older, { name: 'pos_orders', creator: () => olderCollection(from), label: `schema-${from} till`,
    logger: posOrdersLogger, closedError: (database) => new PosOrderOpenClosedError(database) }, 1000)
    .then(async (orders) => ({ rows: (await orders.find().exec()).length }), (cause: { code?: string }) => ({ code: cause.code }));
  await older.close();
  expect(outcome).toStrictEqual({ rows: 0 });
  const reopened = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(reopened);
    for (const original of sales) expect((await orders.findOne(original.id).exec())?.toJSON()).toStrictEqual(original);
  } finally { await reopened.close(); handle.raw.close(); }
});

(getRxStorageSQLite ? it : it.skip)('finds orders by sessionId through its index, and never returns an unstamped order', async () => {
  const db = await createRxDatabase({ name: `posorder${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(openNodeSQLite().database) }), multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 100 });
    const order = finalizeOrder(builder.getSnapshot());
    const inserted = await orders.bulkInsert([
      { ...order, id: 'stamped-a', sessionId: 'a' }, { ...order, id: 'stamped-b', sessionId: 'b' },
      { ...order, id: 'unstamped' }, { ...order, id: 'late', lateSessionId: 'a' },
    ]);
    expect(inserted.error).toEqual([]);
    const queries: Array<[string | { $in: string[] }, string[], string[]]> = [
      ['a', ['stamped-a'], ['_deleted', 'sessionId', 'id']],
      // RxDB 17's planner uses a field's index for `$in` too (rxdb#8631).
      [{ $in: ['a', 'b'] }, ['stamped-a', 'stamped-b'], ['_deleted', 'sessionId', 'id']],
    ];
    for (const [sessionId, ids, index] of queries) {
      const query = orders.find({ selector: { sessionId } });
      expect((await query.exec()).map((doc) => doc.id).sort()).toEqual(ids);
      const schema = orders.schema.jsonSchema;
      expect(prepareQuery(schema, normalizeMangoQuery(schema, query.getPreparedQuery().query)).queryPlan.index).toEqual(index);
    }
  } finally {
    await db.remove();
  }
});

(getRxStorageSQLite ? it : it.skip)('restores an isolated order from its stored serverFailures: the first send is a batch without it, then it goes alone', async () => {
  const db = await createRxDatabase({ name: `posorder${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(openNodeSQLite().database) }), multiInstance: false });
  let outbox: OrderOutbox | undefined;
  try {
    const orders = await addPosOrderCollection(db);
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 100 });
    const order = finalizeOrder(builder.getSnapshot());
    const createdAt = (i: number) => new Date(Date.parse(order.createdAt) + i * 1000).toISOString();
    const bad = { ...order, id: uuidv7(), commandId: uuidv7(), createdAt: createdAt(0),
      serverFailures: { since: Date.now() - 60_000, reason: 'status_503', isolated: true } };
    const good = { ...order, id: uuidv7(), commandId: uuidv7(), createdAt: createdAt(1) };
    expect((await orders.bulkInsert([bad, good])).error).toEqual([]);
    // The store answers 503 for any batch holding the stored order, and applies every other batch.
    const send = vi.fn<CommandTransport<OrderCreateEnvelope>['send']>(async (batch) => batch.some((command) => command.id === bad.commandId)
      ? { kind: 'retry', reason: 'status_503' }
      : { kind: 'results', results: batch.map((command) => ({ id: command.id, status: 'applied' as const,
        serverRefs: { orderId: `server-${command.id}`, totalMinor: command.payload.totalMinor } })) });
    outbox = createOrderOutbox({ collection: orders, transport: { send }, deviceId: 'sqlite-restore', random: () => 0.5 });
    await outbox.flush();
    expect(send.mock.calls.map(([batch]) => batch.map((command) => command.id))).toEqual([[good.commandId], [bad.commandId]]);
    expect((await orders.findOne(good.id).exec())!.syncStatus).toBe('applied');
    expect((await orders.findOne(bad.id).exec())!.toJSON()).toMatchObject({ syncStatus: 'pending',
      serverFailures: { reason: 'status_503', isolated: true } });
  } finally {
    outbox?.stop();
    await db.remove();
  }
});

(getRxStorageSQLite ? it : it.skip).each(['1 page cash', '6 late cash', '11 interrupted opening'])(
  'SQLite %s', async (scenario) => {
    // Keep the SQLite suite in Node. Only the hook renderer needs a document.
    const { JSDOM } = createRequire(import.meta.url)('jsdom');
    const { window } = new JSDOM();
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', window.document);
    const handle = openNodeSQLite();
    const db = await createRxDatabase({
      name: 'opening' + mintUuid().replaceAll('-', ''), multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) }),
    });
    try {
      const { register_sessions: sessions, closures, cash_movements: movements } = await db.addCollections({
        register_sessions: registerSessionCreator(), closures: { schema: closureSchema }, cash_movements: { schema: cashMovementSchema },
      });
      const orders = await addPosOrderCollection(db);
      await ensureRegister(sessions, 'web');
      const input = { registerId: 'r1', storeKey: 'store', openedBy: '7', expectedFloatMinor: 10000, countedFloatMinor: 10000,
        businessDay: { year: 2026, month: 12, day: 21 } };
      const close = async (id: string, counted: number) => writeClosure({
        closures, register: sessions, storeKey: 'store', counted, otherTenders: {}, movements: [], softwareVersion: '1',
        session: await closeSession(sessions, id, { counted: { cash: counted }, closedWithout: [] }),
        orders: await readFresh(orders, { selector: { sessionId: id } }),
      });
      const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
      builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 600, currency: 'EUR' } });
      builder.addPayment({ method: 'cash', amountMinor: 600 });
      const base = finalizeOrder(builder.getSnapshot(), { registerId: 'r1', cashierRef: '7', capabilities: { orderCreate: 3 } });
      const sale = { ...base, saleId: uuidv7(), payments: [], serverRefs: { orderId: '203', totalMinor: 600 } };
      const prior = scenario === '6 late cash' ? await openSession(sessions, input) : undefined;
      const applied = applyOrderPayRecord(prior ? await stampSession(sale, prior.id, sessions) : sale, {
        attemptId: uuidv7(), saleId: sale.saleId, storeOrderId: '203', currency: 'EUR', paidAt: sale.createdAt,
        readTotalMinor: 600, storeTotalMinor: 600, paidMinor: 600, drawerMinor: 600,
        payments: [{ id: 'a1', method: 'cod', amountMinor: 600, drawer: true }],
      }, { registerId: 'r1', openSessionId: prior?.id });
      if (applied.kind !== 'applied') throw new Error(applied.kind);
      const frozen = prior && (await close(prior.id, 10000)).toMutableJSON(true);
      await orders.insert(applied.order);
      const query = { selector: { sessionId: { $exists: false } } } as const;
      const ids = prior ? [] : [sale.id];
      expect((await readFresh(orders, query)).map((row) => row.id)).toStrictEqual(ids);
      expect((await firstValueFrom(watchFresh(orders, query))).map((row) => row.id)).toStrictEqual(ids);
      const opening = { ...input, countedFloatMinor: 10600, heldCashMinor: 600 };
      const interrupted = scenario === '11 interrupted opening';
      if (interrupted) await openSession(sessions, { ...input, countedFloatMinor: 10600, held: { cashMinor: 600, orderIds: [sale.id] } });
      const mount = () => renderHook(() => useRegisterSession({
        sessions, movements, closures, orders, register: sessions, storeKey: 'store', registerId: 'r1', enabled: true,
        actor: { id: '7', name: 'Pat' }, timezone: 'UTC', softwareVersion: '1', tenderInProgress: false, drafts: null, liveSale: null,
      }));
      const hook = mount();
      if (!interrupted) {
        await waitFor(() => expect(hook.result.current.heldCashMinor).toBe(600));
        await act(async () => { await hook.result.current.actions.openSession(opening); });
      }
      await waitFor(() => expect(hook.result.current.expected.cash).toBe(10600));
      const session = hook.result.current.session!;
      expect(session).toMatchObject({ counted_float_minor: 10000, opening_variance_minor: 0, opening_counted_minor: 10600, opening_held_minor: 600, opening_held_order_ids: [sale.id] });
      hook.unmount();
      expect(await readFresh(orders, query)).toStrictEqual([]);
      const booked = (await orders.findOne(sale.id).exec(true)).toMutableJSON(true);
      expect(booked.sessionId).toBe(session.id);
      if (interrupted) {
        const restart = mount();
        await waitFor(() => expect(restart.result.current.expected.cash).toBe(10600));
        restart.unmount();
        expect((await orders.findOne(sale.id).exec(true)).toMutableJSON(true)).toStrictEqual(booked);
      }
      const z = await close(session.id, 10600);
      expect(z.till_expected.cash).toBe(10600);
      expect(z.order_ids).toStrictEqual([sale.id]);
      if (prior) expect((await closures.findOne(prior.id).exec(true)).toMutableJSON(true)).toStrictEqual(frozen);
      expect((await readFresh(closures, { selector: {} })).flatMap((row) => row.order_ids)).toStrictEqual([sale.id]);
    } finally {
      cleanup();
      window.close();
      vi.unstubAllGlobals();
      await db.close();
      handle.raw.close();
    }
  });

(getRxStorageSQLite ? it : it.skip)('R10: version 34 opens at 40 and finds the changed capture by its index', async () => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const older = await createRxDatabase({ name, storage, multiInstance: false });
  const { 35: _thirtyFive, 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const { pos_orders } = await older.addCollections({ pos_orders: { schema: versionThirtyFour(), migrationStrategies } });
  const [first, second] = v17Sales();
  await pos_orders.insert(first);
  await pos_orders.insert(second);
  await older.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    const changed = await orders.findOne(second.id).exec();
    expect(changed?.toJSON()).toStrictEqual(second);
    const captureChangedAt = '2026-12-25T10:00:00.000Z';
    await changed!.incrementalPatch({ captureChangedAt });
    const matches = await orders.find({ selector: { captureChangedAt }, index: ['captureChangedAt'] }).exec();
    expect(matches.map(order => order.id)).toEqual([second.id]);
    expect((await orders.findOne(first.id).exec())?.toJSON()).toStrictEqual(first);
  } finally { await db.close(); handle.raw.close(); }
});

(getRxStorageSQLite ? it : it.skip)('TI-M1/TI-M3: version 35 orders open unchanged at 40; an older build then shows none and loses none (ADR-069)', async () => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const open = () => createRxDatabase({ name, storage, multiInstance: false });
  const { 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const older = async () => {
    const db = await open();
    return { db, orders: (await db.addCollections({ pos_orders: { schema: versionThirtyFive(), migrationStrategies } })).pos_orders };
  };
  try {
    const rows = v17Sales(), before = await older();
    const metas: unknown[] = [];
    for (const row of rows) metas.push((await before.orders.insert(row)).toJSON(true)._meta);
    await before.db.close();
    const check = async () => {
      const db = await open(), orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      expect(await orders.count().exec()).toBe(rows.length);
      for (const [index, row] of rows.entries()) {
        const migrated = await orders.findOne(row.id).exec(true);
        expect(migrated.toJSON()).toStrictEqual(row);
        expect(migrated.toJSON(true)._meta).toStrictEqual(metas[index]);
      }
      await db.close();
    };
    await check();
    const rolledBack = await older();
    expect(await rolledBack.orders.count().exec()).toBe(0);
    await rolledBack.db.close();
    await check();
  } finally { handle.raw.close(); }
});

(getRxStorageSQLite ? it : it.skip)('RT22: a version 38 database with refused and waiting sales opens at 40, and Retry then sends the sale refused for its time', async () => {
  const handle = openNodeSQLite(), storage = wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) });
  const name = `posorder${uuidv7().replaceAll('-', '')}`;
  const open = () => createRxDatabase({ name, storage, multiInstance: false });
  const { 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const range = 'must be a time from 2020-01-01T00:00:00Z to 2026-12-31T10:00:00Z', first = '2018-03-01T10:00:00.000Z', now = Date.parse('2026-12-30T10:00:00.000Z');
  const base = v17Sales().at(-1)!;
  const refused: PosOrder = { ...base, id: uuidv7(), commandId: uuidv7(), createdAt: first, syncStatus: 'rejected', error: { code: 'invalid_payload', message: `createdAt ${range}; payload.createdAt ${range}` } };
  const waiting: PosOrder = { ...base, id: uuidv7(), commandId: uuidv7(), syncStatus: 'pending' };
  let outbox: OrderOutbox | undefined;
  try {
    const before = await open();
    const { pos_orders: old } = await before.addCollections({ pos_orders: { schema: versionThirtyEight(), migrationStrategies } });
    await old.bulkInsert([refused, waiting]);
    await before.close();
    const db = await open(), orders = await addPosOrderCollection(db);
    expect(orders.schema.version).toBe(40);
    for (const row of [refused, waiting]) expect((await orders.findOne(row.id).exec(true)).toJSON()).toStrictEqual(row);
    const sent: OrderCreateEnvelope[] = [];
    const send = async (batch: OrderCreateEnvelope[]) => {
      sent.push(...structuredClone(batch));
      return { kind: 'results' as const, results: batch.map((command) => ({ id: command.id, status: 'applied' as const,
        serverRefs: { orderId: `order-${command.payload.clientOrderId}`, totalMinor: command.payload.totalMinor } })) };
    };
    outbox = createOrderOutbox({ collection: orders, transport: { send } as CommandTransport, deviceId: 'device-1', getMaxOrderCreateVersion: () => 12, random: () => 0.5, now: () => now });
    await outbox.flush();
    expect(sent.map(({ payload }) => [payload.clientOrderId, payload.createdAt])).toEqual([[waiting.id, waiting.createdAt]]);
    expect(await outbox.requeue([refused.id])).toBe(1);
    await outbox.flush();
    expect(sent[1].payload).toMatchObject({ clientOrderId: refused.id, createdAt: new Date(now).toISOString(), totalMinor: refused.totalMinor });
    expect((await orders.findOne(refused.id).exec(true)).toJSON()).toMatchObject({ syncStatus: 'applied', createdAt: first, payments: refused.payments });
    outbox.stop();
    await db.close();
  } finally { outbox?.stop(); handle.raw.close(); }
});
