// @vitest-environment node
// `otherSessionTakenAt` follows every change of an order's session: `stampSession` and the orphan-stamp sweep.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder } from '../pos-order/finalize';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { ensureRegister } from './register-document';
import { closureSchema, registerSessionCreator } from './schemas';
import { closeSession, openSession, stampSession, sweepOrphanStamps, writeClosure, type ClosureCollection, type RegisterSessionCollection } from './session-store';

let db: RxDatabase<{ register_sessions: RegisterSessionCollection; closures: ClosureCollection; pos_orders: RxCollection<PosOrder> }>;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({ name: `mark${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await created.addCollections({ register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await addPosOrderCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => { await db.remove(); });

const takenAt = '2027-01-01T09:00:00.000Z';
const open = () => openSession(db.register_sessions, { registerId: 'register', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
  openedBy: '7', businessDay: { year: 2027, month: 1, day: 1 } });
/** A finished sale, in no session yet, with one cash payment taken in each of `sessionIds`. */
function sale(...sessionIds: string[]): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100 * sessionIds.length, currency: 'EUR' } });
  for (const sessionId of sessionIds) builder.addPayment({ method: 'cash', amountMinor: 100, takenAt, sessionId });
  return finalizeOrder(builder.getSnapshot(), { registerId: 'register' });
}

it('stampSession removes the mark when the sale joins the session of its payments', async () => {
  const { id } = await open(), order = sale(id), { otherSessionTakenAt: mark, ...unmarked } = order;
  expect(mark).toBe(takenAt);
  expect(await stampSession(order, id, db.register_sessions)).toStrictEqual({ ...unmarked, sessionId: id });
});

it('stampSession keeps the mark when a payment is of another session', async () => {
  const { id } = await open(), order = sale('earlier', id);
  expect(await stampSession(order, id, db.register_sessions)).toStrictEqual({ ...order, sessionId: id, otherSessionTakenAt: takenAt });
});

it('the sweep sets the mark when it takes the session off a sale that missed its report', async () => {
  const { id } = await open(), stamped = await stampSession(sale(id), id, db.register_sessions);
  expect(stamped).not.toHaveProperty('otherSessionTakenAt');
  const session = await closeSession(db.register_sessions, id, { counted: { cash: 10000 } });
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0' });
  await db.pos_orders.insert(stamped);
  expect(await sweepOrphanStamps({ sessions: db.register_sessions, closures: db.closures, orders: db.pos_orders,
    registerId: 'register', register: db.register_sessions, storeKey: 'store' })).toStrictEqual([stamped.id]);
  const { sessionId: _session, ...rest } = stamped;
  expect((await db.pos_orders.findOne(stamped.id).exec(true)).toJSON()).toStrictEqual({ ...rest, lateSessionId: id, otherSessionTakenAt: takenAt });
});
