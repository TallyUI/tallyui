// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { ServerCapabilities } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema } from '../order/order-drafts';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import type { TaxContext } from '../tax/types';
import { finalizeOrder } from './finalize';
import { REOPENABLE_CODES, ReopenRefusedOrderError, reopenRefusedOrder } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
const on = { orderCreate: 14, returnLines: true, coupons: true } as ServerCapabilities, off = { orderCreate: 14, coupons: true } as ServerCapabilities;
const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 200000 };

beforeEach(async () => {
  db = await createRxDatabase({ name: `reopenreturn${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
});
afterEach(async () => { await db.remove(); });

/** An order the store refused with `code`: two shirts at 12.00 and, with `returned`, a mug at 5.00 given back; paid in cash. */
async function refused(code: string, returned: boolean) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, allowReturnLines: true });
  builder.addLine({ productId: '10', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' }, quantity: 2 });
  if (returned) builder.addLine({ productId: '20', name: 'Mug', unitPrice: { amount: 500, currency: 'EUR' }, quantity: -1 });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities: on }), syncStatus: 'rejected', error: { code, message: code } };
  await db.pos_orders.insert(order);
  return order;
}
const stored = async (id: string) => (await db.pos_orders.findOne(id).exec())!.toJSON();
const reopen = (id: string, capabilities: ServerCapabilities) =>
  reopenRefusedOrder(id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext, capabilities });
const rows = REOPENABLE_CODES.flatMap((code) => [[code, 'takes', on], [code, 'does not take', off]] as const);

it.each(rows)('RLR1 %s: an order with a returned line is not reopened, and nothing is written (the store %s them)', async (code, _takes, capabilities) => {
  const { id } = await refused(code, true), before = await stored(id);
  expect(before.lines.map((line) => line.quantity)).toEqual([2, -1]);
  const error = await reopen(id, capabilities).catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(ReopenRefusedOrderError);
  expect(error).toMatchObject({ orderId: id, reason: 'returned_line' });
  expect(await db.order_drafts.find().exec()).toEqual([]);
  expect(await stored(id)).toEqual(before);
});

it.each(rows)('RLR2 %s: the same order without the returned line is reopened (the store %s them)', async (code, _takes, capabilities) => {
  const order = await refused(code, false);
  expect(await reopen(order.id, capabilities)).toBe(order.id);
  expect(JSON.parse((await db.order_drafts.findOne(order.id).exec())!.data)).toMatchObject({ id: order.id, totalMinor: 2880, taxMinor: 480, lineItems: [{ quantity: 2 }] });
  expect((await stored(order.id)).reopenedAt).toBeDefined();
});
