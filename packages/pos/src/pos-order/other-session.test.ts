// @vitest-environment node
// The mark by which an open session finds the orders sold elsewhere that hold its money (`otherSessionTakenAt`).
import { expect, it } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { addPosOrderCollection } from './open';
import { versionThirtyNine } from './open.test-helper';
import { markOtherSession, otherSessionTakenAt } from './other-session';
import { posOrderCollection } from './schema';
import type { PosOrder, PosOrderPayment } from './types';

const nine = '2027-01-01T09:00:00.000Z', ten = '2027-01-01T10:00:00.000Z', createdAt = '2027-01-01T11:00:00.000Z';
const payment = (facts: Partial<PosOrderPayment> = {}): PosOrderPayment => ({ id: 'p1', method: 'cash', amountMinor: 100, takenAt: nine, ...facts });
const facts = (sessionId: string | undefined, ...payments: PosOrderPayment[]) => ({ createdAt, sessionId, payments });

it.each<[string, ReturnType<typeof facts>, string | undefined]>([
  ['a payment of another session', facts('s2', payment({ sessionId: 's1' })), nine],
  ['a payment of a session on an order with none', facts(undefined, payment({ sessionId: 's1' })), nine],
  ['two of them: the latest time', facts('s3', payment({ sessionId: 's1', takenAt: ten }), payment({ id: 'p2', sessionId: 's2' })), ten],
  ['only the payment of another session gives its time', facts('s2', payment({ sessionId: 's1' }), payment({ id: 'p2', sessionId: 's2', takenAt: ten })), nine],
  ['no time on the payment: the time of the order', facts('s2', payment({ sessionId: 's1', takenAt: undefined })), createdAt],
  ['a time in another form: the time of the order', facts('s2', payment({ sessionId: 's1', takenAt: '2027-01-01T09:00:00Z' })), createdAt],
  ['no readable time at all', { ...facts('s2', payment({ sessionId: 's1', takenAt: undefined })), createdAt: 'yesterday' }, '1970-01-01T00:00:00.000Z'],
  ['the session of the order', facts('s1', payment({ sessionId: 's1' })), undefined],
  ['no session on the payment', facts('s1', payment()), undefined],
  ['no session at all', facts(undefined, payment()), undefined],
  ['a payment the store was told is in no session', facts('s2', payment({ sessionId: 's1', sentWithoutSession: true })), undefined],
  ['a payment the store already had', facts('s2', payment({ sessionId: 's1', storePaymentId: 'store-1' })), undefined],
  ['no payments', facts('s1'), undefined],
])('otherSessionTakenAt: %s', (_, order, expected) => {
  expect(otherSessionTakenAt(order)).toBe(expected);
});

/** A sale as the till stores it, in no session, with its payment in `sessionId`. */
function sale(sessionId?: string): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 190000 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 400, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 400, takenAt: nine, ...(sessionId ? { sessionId } : {}) });
  return finalizeOrder(builder.getSnapshot(), { registerId: 'register' });
}

it('markOtherSession sets, moves and removes the mark, and gives the same order back when nothing changes', () => {
  const plain = sale(), moved = { ...plain, sessionId: 's2', payments: plain.payments.map((row) => ({ ...row, sessionId: 's1' })) };
  expect(markOtherSession(plain)).toBe(plain);
  const marked = markOtherSession(moved);
  expect(marked).toStrictEqual({ ...moved, otherSessionTakenAt: nine });
  expect(markOtherSession(marked)).toBe(marked);
  expect(markOtherSession({ ...marked, otherSessionTakenAt: ten })).toStrictEqual(marked);
  expect(markOtherSession({ ...marked, sessionId: 's1' })).toStrictEqual({ ...moved, sessionId: 's1' });
});

it('finalizeOrder marks a sale whose payment has a session, and the mark is never sent', () => {
  expect(sale()).not.toHaveProperty('otherSessionTakenAt');
  const order = sale('s1'), { otherSessionTakenAt: mark, ...unmarked } = order;
  expect(mark).toBe(nine);
  expect(toOrderCreateEnvelope(order, 'till')).toStrictEqual(toOrderCreateEnvelope(unmarked, 'till'));
});

it('migration 40 marks an order with a payment of another session, and changes nothing else on any order', async () => {
  const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), name = `othersession${Math.random().toString(36).slice(2)}`;
  const { 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
  const row = (id: string, order: Partial<PosOrder>, leg: Partial<PosOrderPayment>): [string, PosOrder] => {
    const base = sale();
    return [id, { ...base, id, ...order, payments: base.payments.map((entry) => ({ ...entry, ...leg })) }];
  };
  const rows = new Map([
    row('visiting', { sessionId: 's2', syncStatus: 'applied', serverRefs: { orderId: '42', totalMinor: 400 } }, { sessionId: 's1' }),
    row('unbound', {}, { sessionId: 's1' }),
    row('unreadable', { sessionId: 's2', createdAt: 'yesterday' }, { sessionId: 's1', takenAt: undefined }),
    row('sent-without-session', { sessionId: 's2' }, { sessionId: 's1', sentWithoutSession: true }),
    row('no-session-on-payment', { sessionId: 's2' }, {}),
    row('ordinary', { sessionId: 's1' }, { sessionId: 's1' }),
  ]);
  // An absent value is no value in storage.
  for (const order of rows.values()) for (const leg of order.payments) if (leg.takenAt === undefined) delete leg.takenAt;
  const marks: Record<string, string> = { visiting: nine, unbound: nine, unreadable: '1970-01-01T00:00:00.000Z' };
  const before = await createRxDatabase({ name, storage, multiInstance: false });
  const { pos_orders } = await before.addCollections({ pos_orders: { schema: versionThirtyNine(), migrationStrategies } });
  for (const order of rows.values()) await pos_orders.insert(order);
  await before.close();
  const db = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const orders = await addPosOrderCollection(db);
    for (const [id, order] of rows) {
      expect((await orders.findOne(id).exec(true)).toJSON(), id).toStrictEqual({ ...order, ...(marks[id] ? { otherSessionTakenAt: marks[id] } : {}) });
    }
    const found = await orders.find({ selector: { otherSessionTakenAt: { $gt: '' } }, index: 'otherSessionTakenAt' }).exec();
    expect(found.map(({ id }) => id).sort()).toStrictEqual(Object.keys(marks).sort());
  } finally { await db.remove(); }
});

it.each<[string, unknown]>([['an object', {}], ['a text', 'cash'], ['a number', 1], ['null', null], ['a list with an empty entry', [null]]])(
  'MK9 an order whose payments are %s does not stop the till from opening', async (_name, payments) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 100 });
    const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities: { orderCreate: 3 } });
    const broken = { ...order, id: 'broken', payments } as PosOrder;
    const storage = getRxStorageMemory(), name = `mark${crypto.randomUUID().replaceAll('-', '')}`; // No validator: a production database has none.
    const { 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
    const before = await createRxDatabase({ name, storage, multiInstance: false });
    const { pos_orders } = await before.addCollections({ pos_orders: { schema: versionThirtyNine(), migrationStrategies } });
    await pos_orders.bulkInsert([order, broken]);
    await before.close();
    const db = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      const orders = await addPosOrderCollection(db);
      expect((await orders.findOne(order.id).exec(true)).toJSON()).toStrictEqual(order);
      expect((await orders.findOne('broken').exec(true)).toJSON()).toStrictEqual(broken);
    } finally { await db.remove(); }
  });
