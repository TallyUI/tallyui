// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft, writeOrderDraft } from '../order/order-drafts';
import type { Order } from '../order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import type { TaxContext } from '../tax/types';
import { capturedMinor } from '../tender/payment-legs';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { reopenRefusedOrder } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

// The review of #3187: an absent `custom.taxClass` tells the store "the standard class", so a custom line that was taxed
// at the reduced rate must go out with its class again after the store refused the sale and the till resumed it.
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
const currency = 'EUR', capabilities = { orderCreate: 12 };
const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? 70000 : 190000 };

beforeEach(async () => {
  db = await createRxDatabase({ name: `reopencustom${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
});
afterEach(async () => { await db.remove(); });

/** Resumes a parked sale as useSale does: captured money keeps the parked rates. */
async function resume(id: string): Promise<Order> {
  const saved: Order = JSON.parse((await db.order_drafts.findOne(id).exec())!.data);
  return restoreOrderDraft(saved, { currency, taxContext, keepTaxRates: capturedMinor(saved.payments) !== 0 }).getSnapshot();
}
const sent = (order: PosOrder) => toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 12 }).payload;

it.each([
  ['K1: with a carried coupon', true, 963, 63], ['K2: without a coupon', false, 1070, 70],
] as const)('%s, a refused custom line is sent again with its class and its totals', async (_name, coupon, totalMinor, taxMinor) => {
  const builder = createOrderBuilder({ currency, taxContext });
  const lineId = builder.addLine({ productId: 'custom', custom: true, name: 'Repair', taxClass: 'reduced', unitPrice: { amount: 1000, currency } });
  if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', status: 'captured', amountMinor: totalMinor });
  const first = finalizeOrder(builder.getSnapshot(), { capabilities });
  expect(sent(first).lines[0].custom).toStrictEqual({ name: 'Repair', taxClass: 'reduced', taxStatus: 'taxable' });

  await db.pos_orders.insert({ ...first, syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
  const draftId = await reopenRefusedOrder(first.id, { orders: db.pos_orders, drafts: db.order_drafts,
    sessions: db.register_sessions, taxContext, capabilities });
  // Resumed, parked and resumed once more, so the class also survives a second park.
  await writeOrderDraft(db.order_drafts, await resume(draftId));
  const resumed = await resume(draftId);
  expect(resumed.couponPricesStale).toBeUndefined();

  const second = finalizeOrder(resumed, { capabilities });
  expect(sent(second).lines[0].custom).toStrictEqual(sent(first).lines[0].custom);
  expect({ totalMinor: second.totalMinor, taxMinor: second.taxMinor }).toEqual({ totalMinor, taxMinor });
  expect({ totalMinor: first.totalMinor, taxMinor: first.taxMinor }).toEqual({ totalMinor, taxMinor });
  expect(second.payments.map((payment) => payment.amountMinor)).toEqual([totalMinor]);
});
