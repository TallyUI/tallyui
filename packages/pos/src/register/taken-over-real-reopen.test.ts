// @vitest-environment node
// #3302: the taken-over card and a closing report count the same money for sales reopened by the real code.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreOrder } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder } from '../pos-order/finalize';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { storeOrderForReopen } from '../reopen/reopen-entry';
import { closureFigures } from './closure-figures';
import { ensureRegister } from './register-document';
import { closureSchema, registerSessionCreator, type RegisterSession } from './schemas';
import { closeSession, openSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { takenOverSessions } from './taken-over-sessions';

const options = { currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } };

/** An order as the store gives it: one line per amount, one store payment per amount. */
function storeOrder(lines: number[], paid: number[], clientOrderId = 'u-1'): StoreOrder {
  return {
    id: '41', reference: '41', clientOrderId, revision: `sha256:${'a'.repeat(64)}`, status: 'completed',
    placedAt: '2026-12-20T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false, customer: null,
    lines: lines.map((minor, i) => ({ id: `l${i}`, productId: `product-${i}`, name: `Product ${i}`, quantity: 1,
      subtotalMinor: minor, totalMinor: minor, subtotalTaxMinor: 0, taxMinor: 0 })),
    fees: [], shipping: [], coupons: [], refunds: [], discountMinor: 0, discountTaxMinor: 0, taxLines: [], taxMinor: 0,
    totalMinor: lines.reduce((sum, minor) => sum + minor, 0),
    payments: paid.map((amountMinor, i) => ({ id: `p${i}`, method: 'pos_cash', title: 'Cash', amountMinor })),
  };
}

/** `read` reopened on the till in a session, changed, paid in cash and finalized. */
function reopened(sessionId: string, read: StoreOrder, change: { addMinor?: number; removeLast?: boolean; cashMinor?: number }): PosOrder {
  const builder = storeOrderForReopen(read, { ...options, catalogue: () => ({}) });
  if (change.addMinor) builder.addLine({ productId: 'extra', name: 'Extra', unitPrice: { amount: change.addMinor, currency: 'EUR' } });
  if (change.removeLast) builder.removeItem(builder.getSnapshot().lineItems.at(-1)!.id);
  if (change.cashMinor) builder.addPayment({ method: 'cash', amountMinor: change.cashMinor });
  return { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5 } }), sessionId };
}

function tillSale(sessionId: string, cashMinor: number): PosOrder {
  const builder = createOrderBuilder(options);
  builder.addLine({ productId: 'coffee', name: 'Coffee', unitPrice: { amount: cashMinor, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: cashMinor });
  return { ...finalizeOrder(builder.getSnapshot()), sessionId };
}

const rc1 = (sessionId: string) => reopened(sessionId, storeOrder([10000], [10000]), { addMinor: 1000, cashMinor: 1000 });

let db: RxDatabase<{ closures: ClosureCollection; register_sessions: RegisterSessionCollection; pos_orders: RxCollection<PosOrder> }>;
beforeEach(async () => {
  db = await createRxDatabase({
    name: `realreopen${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await db.addCollections({ closures: { schema: closureSchema }, register_sessions: registerSessionCreator(), pos_orders: posOrderCollection() });
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  await db.remove();
});

/** A real session, opened and closed: a closing report needs a closed one. */
async function closedSession(): Promise<RegisterSession> {
  const { id } = await openSession(db.register_sessions, {
    registerId: 'register', storeKey: 'store', expectedFloatMinor: 0, countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 20 },
  });
  return closeSession(db.register_sessions, id, { counted: { cash: 0 } });
}

/** Stores the orders, reads them back, and counts that one list on the card and on each session's closing report. */
async function counted(sessions: RegisterSession[], made: PosOrder[]) {
  for (const order of made) await db.pos_orders.insert(order);
  const orders = (await db.pos_orders.find().exec()).map((doc) => doc.toJSON() as PosOrder);
  expect(orders).toHaveLength(made.length);
  const entries = takenOverSessions({
    sessions: sessions.map(({ id, register_id, opened_at_gmt }) => ({ id, register_id, opened_at_gmt, status: 'superseded' as const })), orders,
  });
  const rows = [];
  for (const session of sessions) {
    const closure = await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 0, otherTenders: {}, movements: [], orders, softwareVersion: '1.0.0',
    });
    const { paymentMethods, transactionCount } = closureFigures(closure);
    const entry = entries.find(({ sessionId }) => sessionId === session.id);
    rows.push({
      card: { count: entry?.count, totals: entry?.totals },
      // A report without a cash row took no cash; its sale count shows that it did see the sales.
      z: { count: transactionCount, cashMinor: paymentMethods.find(({ id }) => id === 'cash')?.salesMinor ?? 0, takingsMinor: closure.period_sales_total_minor },
    });
  }
  return rows;
}

/** The card and the closing report each give the row's figures, and the same figure as each other. */
function expectBoth({ card, z }: Awaited<ReturnType<typeof counted>>[number], count: number, totalMinor: number) {
  expect(card).toEqual({ count, totals: [{ currency: 'EUR', count, totalMinor }] });
  expect(z).toEqual({ count, cashMinor: totalMinor, takingsMinor: totalMinor });
  expect(card.totals?.[0].totalMinor).toBe(z.cashMinor);
}

it.each<[string, (sessionId: string) => PosOrder[], number, number]>([
  ['RC1 a paid store order, reopened with 10.00 more', (s) => [rc1(s)], 1, 1000],
  ['RC2 two earlier store payments', (s) => [reopened(s, storeOrder([10000, 1000], [10000, 1000]), { addMinor: 1000, cashMinor: 1000 })], 1, 1000],
  ["RC3 the till's own sale and its reopened order in one session", (s) => {
    const own = tillSale(s, 10000);
    return [own, reopened(s, storeOrder([10000], [10000], own.id), { addMinor: 1000, cashMinor: 1000 })];
  }, 2, 11000],
  ['RC4 a line removed, nothing taken', (s) => [reopened(s, storeOrder([9000, 1000], [10000]), { removeLast: true })], 1, 0],
  ['RC5 beside a plain till sale', (s) => [rc1(s), tillSale(s, 2500)], 2, 3500],
  ['RC6 a part-paid store order, the rest in cash', (s) => [reopened(s, storeOrder([10000], [6000]), { cashMinor: 4000 })], 1, 4000],
])('%s', async (_name, make, count, totalMinor) => {
  const session = await closedSession();
  const [row] = await counted([session], make(session.id));
  expectBoth(row, count, totalMinor);
});

it('RC7 a sale in a second session stays out of the first', async () => {
  const s = await closedSession(), t = await closedSession();
  const [first, second] = await counted([s, t], [rc1(s.id), tillSale(t.id, 700)]);
  expectBoth(first, 1, 1000);
  expectBoth(second, 1, 700);
});
