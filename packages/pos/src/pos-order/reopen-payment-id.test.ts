// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft } from '../order/order-drafts';
import type { Order } from '../order/types';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { closeSession, openSession, writeClosure } from '../register/session-store';
import { finalizeOrder } from './finalize';
import { reopenRefusedOrder } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

let db: RxDatabase;
const currency = 'EUR', taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
const capabilities = { orderCreate: 17, cashRounding: true };
beforeEach(async () => {
  db = await createRxDatabase({ name: 'reopen' + uuidv7().replaceAll('-', ''),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ orders: posOrderCollection(), drafts: { schema: orderDraftSchema },
    sessions: registerSessionCreator(), closures: { schema: closureSchema } });
});
afterEach(async () => { await db.remove(); });

function refused(coupon = false, rounded = false): PosOrder {
  const builder = createOrderBuilder({ currency, taxContext });
  const lineId = builder.addLine({ productId: 'p', name: 'Coffee', unitPrice: { amount: 1000, currency } });
  if (coupon) builder.setCoupons(['ten'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['ten', { couponId: 'promo', lines: [{ lineId, amountMinor: 10 }] }]]) });
  const paymentId = builder.addPayment({ method: 'cash', amountMinor: rounded ? 502 : 500 });
  if (rounded) builder.addCashRounding({ paymentId, minor: 2 });
  builder.addPayment({ method: 'external', amountMinor: coupon ? 490 : 500 });
  return { ...finalizeOrder(builder.getSnapshot(), { capabilities }), syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } };
}
async function reopen(order: PosOrder): Promise<Order> {
  const { orders, drafts, sessions, closures } = db;
  await orders.insert(order);
  const id = await reopenRefusedOrder(order.id, { orders, drafts, sessions, closures, taxContext, capabilities });
  return JSON.parse((await drafts.findOne(id).exec()).data);
}
const ids = (order: Order | PosOrder) => order.payments.map(p => p.id);
it('D1 preserves cash and external UUIDs', async () => {
  const order = refused();
  expect(ids(await reopen(order))).toEqual(ids(order));
});
it('D2 replaces non-UUID ids', async () => {
  const order = refused();
  order.payments.forEach(p => { p.id = p.method; });
  for (const id of ids(await reopen(order))) expect(id).toMatch(/^\d+-\d+$/);
});
it('D3 keeps the server capture id', async () => {
  const order = refused();
  order.payments[1].captureMode = 'server';
  expect((await reopen(order)).payments[1].id).toBe(order.payments[1].id);
});
it('D4 keeps counted ids after close', async () => {
  await ensureRegister(db.sessions, 'web');
  const session = await openSession(db.sessions, { registerId: 'r', storeKey: 'store', expectedFloatMinor: 0,
    countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 } });
  const order = { ...refused(true), sessionId: session.id };
  order.payments[0].id = 'counted';
  const closed = await closeSession(db.sessions, session.id, { counted: { cash: 500 } });
  await writeClosure({ closures: db.closures, register: db.sessions, storeKey: 'store', counted: 500, otherTenders: {},
    movements: [], orders: [order], session: closed, softwareVersion: '1.0.0' });
  const draft = await reopen(order);
  expect(draft.afterClose?.sessionId).toBe(session.id);
  expect(ids(draft)).toEqual(ids(order));
});
it('D5 keeps payment ids on both orders', async () => {
  const order = refused(), draft = await reopen(order);
  const next = finalizeOrder(restoreOrderDraft(draft, { currency, taxContext }).getSnapshot(), { capabilities });
  expect(next.id).not.toBe(order.id);
  expect(ids(next)).toEqual(ids(order));
  expect(ids((await db.orders.findOne(order.id).exec()).toJSON())).toEqual(ids(order));
});
it('D6 keeps the rounding with its cash UUID', async () => {
  const order = refused(false, true), draft = await reopen(order);
  expect(draft.payments[0].id).toBe(order.payments[0].id);
  expect(draft.cashRoundings).toEqual([{ paymentId: draft.payments[0].id, minor: 2 }]);
});
