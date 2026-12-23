import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createOrderBuilder, orderDraftSchema, restoreOrderDraft, type Order } from '../order';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { finalizeOrder } from './finalize';
import { needsAttention } from './needs-attention';
import { reopenRefusedOrder, ReopenRefusedOrderError } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 }, currency = 'EUR', capabilities = { orderCreate: 12 };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `payback${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator() });
});
afterEach(async () => { await db.remove(); });
const deps = () => ({ taxContext, capabilities, orders: db.pos_orders, sessions: db.register_sessions, drafts: db.order_drafts });
async function reopened(code: string) {
  const builder = createOrderBuilder({ currency, taxContext });
  const kept = builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 300, currency } });
  builder.applyLineDiscount(kept, { type: 'fixed', value: 20 });
  builder.addLine({ productId: 'cap', name: 'Cap', unitPrice: { amount: 120, currency } });
  builder.applyOrderDiscount({ type: 'percentage', value: 10 });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor, sessionId: 'session' });
  const row = { ...finalizeOrder(builder.getSnapshot(), { capabilities }), syncStatus: 'rejected' as const, error: { code, message: 'x' } };
  await db.pos_orders.insert(row);
  await reopenRefusedOrder(row.id, deps());
  const draft: Order = JSON.parse((await db.order_drafts.findOne(row.id).exec())!.data);
  return { row, draft };
}

it('U0: coupon_invalid does not enable pay-back', async () => {
  expect((await reopened('coupon_invalid')).draft).not.toHaveProperty('reopenedFor');
});

it('U14: freezes the percentage discount on its original base after line discounts', async () => {
  const { row, draft } = await reopened('unknown_variant');
  expect(draft.reopenedFor).toBe('unknown_variant');
  expect(draft.totalMinor).toBe(row.totalMinor);
  expect(draft.discounts).toMatchObject([{ type: 'fixed', value: 40, amountMinor: 40, basisMinor: 400 }]);
});

it('U44c: a refused paid-back successor stays in Needs attention, with no draft', async () => {
  const { row, draft } = await reopened('unknown_variant');
  const builder = restoreOrderDraft(draft, { currency, taxContext });
  builder.removeItem(draft.lineItems[1].id);
  const successor = { ...finalizeOrder(builder.getSnapshot(), { capabilities }), syncStatus: 'rejected' as const, error: row.error };
  expect(successor.payments[0].paidBackMinor).toBeGreaterThan(0);
  await db.pos_orders.insert(successor);
  const refusal = await reopenRefusedOrder(successor.id, deps()).catch((error: unknown) => error);
  expect(refusal).toBeInstanceOf(ReopenRefusedOrderError);
  expect(refusal).toMatchObject({ reason: 'paid_back' });
  expect(await db.order_drafts.findOne(successor.id).exec()).toBeNull();
  const orders = (await db.pos_orders.find().exec()).map((doc) => doc.toMutableJSON());
  expect(needsAttention(orders).map((order) => order.id)).toEqual([successor.id]);
});

it.each<[string, string, number, number | undefined, number | undefined]>([
  ['a lower total gives back', 'total_mismatch', 300, 0, 78],
  ['a higher total collects', 'coupon_invalid', 500, 122, 0],
])('an inexact coupon carry names the amount: %s', async (_name, code, price, toCollectMinor, toGiveBackMinor) => {
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 378, currency } });
  builder.addPayment({ method: 'external', amountMinor: 378, sessionId: 'session' });
  const stored = finalizeOrder(builder.getSnapshot(), { capabilities });
  const row = { ...stored, lines: [{ ...stored.lines[0], unitPriceMinor: price, netMinor: price }], syncStatus: 'rejected' as const, error: { code, message: 'x' },
    coupons: [{ code: 'save', couponId: 'c1', discountMinor: 10, discountTaxMinor: 0, lines: [{ lineId: 'gone', discountMinor: 10, discountTaxMinor: 0 }] }] } as unknown as PosOrder;
  await db.pos_orders.insert(row);
  const refusal = await reopenRefusedOrder(row.id, deps()).catch((error: unknown) => error);
  expect(refusal).toMatchObject({ reason: 'coupon_carry_inexact', toCollectMinor, toGiveBackMinor });
  expect(await db.order_drafts.count().exec()).toBe(0);
});

// REOPEN-CHEAPER part 6, rule G: a payment without its own session was taken in its order's.
it.each(['coupon_invalid', 'total_mismatch', 'unknown_variant'])('part 6 rule G (%s): a copied payment gets the session of its order, never the late one', async (code) => {
  await db.register_sessions.insert({ id: 'a', register_id: 'web', status: 'open', opened_at_gmt: '2026-12-23T08:00:00Z', counted_float_minor: 0 });
  const sessions = async (stamp: Partial<PosOrder>) => {
    const builder = createOrderBuilder({ currency, taxContext });
    builder.addLine({ productId: 'cap', name: 'Cap', unitPrice: { amount: 120, currency } });
    builder.addPayment({ method: 'external', amountMinor: 100, sessionId: 'own' });
    builder.addPayment({ method: 'cash', amountMinor: 20 });
    const row = { ...finalizeOrder(builder.getSnapshot(), { capabilities }), ...stamp, syncStatus: 'rejected' as const, error: { code, message: 'x' } };
    await db.pos_orders.insert(row);
    await reopenRefusedOrder(row.id, deps());
    return (JSON.parse((await db.order_drafts.findOne(row.id).exec())!.data) as Order).payments.map((leg) => leg.sessionId);
  };
  expect(await sessions({ sessionId: 'a' })).toEqual(['own', 'a']);
  expect(await sessions({ lateSessionId: 'a' })).toEqual(['own', undefined]);
  expect(await sessions({})).toEqual(['own', undefined]);
});
