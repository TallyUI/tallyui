// @vitest-environment node
// `pos_orders` 39 to 40 on the production storage, beside a closing report and a refund: the orders gain their mark, and nothing else is written.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '@tallyui/pos/order/order-builder';
import { finalizeOrder } from '@tallyui/pos/pos-order/finalize';
import { addPosOrderCollection } from '@tallyui/pos/pos-order/open';
import { versionThirtyNine } from '@tallyui/pos/pos-order/open.test-helper';
import { posOrderCollection } from '@tallyui/pos/pos-order/schema';
import type { PosOrder } from '@tallyui/pos/pos-order/types';
import { addPosRefundCollection } from '@tallyui/pos/refund/open';
import type { PosRefund } from '@tallyui/pos/refund/pos-refund';
import { ensureRegister } from '@tallyui/pos/register/register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from '@tallyui/pos/register/schemas';
import { closeSession, openSession, writeClosure } from '@tallyui/pos/register/session-store';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';

const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}

async function withDatabase(file: string, run: (db: RxDatabase) => Promise<void>) {
  const { database, raw } = openNodeSQLite(file);
  try {
    const db = await createRxDatabase({ name: 'till', multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(database) }) });
    try { await run(db); } finally { await db.close(); }
  } finally { raw.close(); }
}

/** Every stored row of the collections that hold no orders, as text, by table. */
function otherRows(file: string) {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => String(name));
    return Object.fromEntries(tables.filter((name) => /^(closures|pos_refunds|register_sessions|cash_movements)-\d+$/.test(name)).sort()
      .map((name) => [name, raw.prepare(`SELECT * FROM "${name}" ORDER BY id`).all().map((row) => JSON.stringify(row))]));
  } finally { raw.close(); }
}

const collections = () => ({
  register_sessions: registerSessionCreator(), closures: { schema: closureSchema }, cash_movements: { schema: cashMovementSchema },
});

/** A sale of 4.00 finished in `sessionId`, its first 1.00 taken in `first`. */
function sale(sessionId: string, first = sessionId): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 400, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  builder.addPayment({ method: 'cash', amountMinor: 300 });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r1', cashierRef: '7', capabilities: { orderCreate: 3 } });
  return { ...order, sessionId, payments: order.payments.map((payment, i) => ({ ...payment, takenAt: order.createdAt, sessionId: i ? sessionId : first })) };
}

(getRxStorageSQLite ? it : it.skip)('OM1 a version 39 till with a closing report and a refund: the order that holds money of another session gains its mark, and no other row changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-orders-v39-')), file = join(dir, 'till.sqlite');
  try {
    let orders: PosOrder[] = [], marked = '';
    await withDatabase(file, async (db) => {
      const { 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
      const { register_sessions: sessions, closures, pos_orders } = await db.addCollections({
        ...collections(), pos_orders: { schema: versionThirtyNine(), migrationStrategies },
      });
      const refunds = await addPosRefundCollection(db);
      await ensureRegister(sessions, 'web');
      const open = () => openSession(sessions, { registerId: 'r1', storeKey: 'store', openedBy: '7', expectedFloatMinor: 10000,
        countedFloatMinor: 10000, businessDay: { year: 2027, month: 1, day: 1 } });
      const s1 = await open(), own = sale(s1.id);
      const refund: PosRefund = { id: 'refund-1', commandId: 'refund-1', orderId: own.id, sessionId: s1.id, registerId: 'r1', status: 'applied',
        envelope: { type: 'order.refund', version: 1, commandId: 'refund-1', payload: { orderId: own.id, amountMinor: 50, currency: 'EUR' } } as unknown as PosRefund['envelope'],
        createdAt: own.createdAt, updatedAt: own.createdAt };
      await refunds.insert(refund);
      await writeClosure({
        closures, register: sessions, storeKey: 'store', counted: 10400, otherTenders: {}, movements: [], softwareVersion: '1', orders: [own],
        session: await closeSession(sessions, s1.id, { counted: { cash: 10400 }, closedWithout: [] }),
      });
      const s2 = await open(), visiting = sale(s2.id, s1.id);
      orders = [own, visiting];
      marked = visiting.id;
      expect((await pos_orders.bulkInsert(orders.map(({ otherSessionTakenAt: _mark, ...order }) => order))).error).toEqual([]);
    });
    const before = otherRows(file);
    expect(Object.entries(before).map(([name, rows]) => [name.replace(/-\d+$/, ''), rows.length > 0])).toEqual(expect.arrayContaining([
      ['closures', true], ['pos_refunds', true], ['register_sessions', true],
    ]));
    await withDatabase(file, async (db) => {
      await db.addCollections(collections());
      await addPosRefundCollection(db);
      const opened = await addPosOrderCollection(db);
      expect(opened.schema.version).toBe(40);
      for (const { otherSessionTakenAt: _mark, ...order } of orders) {
        expect((await opened.findOne(order.id).exec(true)).toJSON()).toStrictEqual(order.id === marked ? { ...order, otherSessionTakenAt: order.createdAt } : order);
      }
    });
    expect(otherRows(file)).toStrictEqual(before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
