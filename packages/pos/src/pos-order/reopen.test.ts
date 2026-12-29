// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, type OrderCouponContext } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft, stampDiscarded, writeOrderDraft } from '../order/order-drafts';
import type { Order } from '../order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { markLeft, unmarkLeft } from '../sale/mounted-sales';
import type { TaxContext } from '../tax/types';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { REOPENABLE_CODES, ReopenRefusedOrderError, reopenRefusedOrder, type ReopenRefusal } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;
const now = new Date('2026-10-07T12:00:00.000Z');
const error = { code: 'coupon_invalid', message: 'Coupon "save10" does not exist' };
const taxContext: TaxContext = {
  pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? 100000 : 200000,
  getTaxRates: (taxClass) => [{ id: taxClass === 'reduced' ? 2 : 1, code: taxClass === 'reduced' ? 'VAT10' : 'VAT20',
    label: 'VAT', rate: taxClass === 'reduced' ? '10.0000' : '20.0000', priority: 1, compound: false, shipping: true }],
};

beforeEach(async () => {
  db = await createRxDatabase({ name: `reopen${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
});
afterEach(async () => { vi.restoreAllMocks(); await db.remove(); });

function deps(context = taxContext) {
  return { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext: context, now: () => now };
}
function storedOrder(percentage = false, addresses: Pick<NonNullable<Order['customer']>, 'billing' | 'shipping'> = {}): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const line = builder.addLine({ productId: '11', variantId: '12', name: 'Shirt', sku: 'SHIRT', taxClass: 'standard',
    unitPrice: { amount: 1200, currency: 'EUR' }, regularUnitPriceMinor: 1500, quantity: 2 });
  builder.applyLineDiscount(line, { type: 'fixed', value: 120, label: 'Staff' });
  builder.addLine({ productId: 'custom', name: 'Alteration', sku: 'ALTER', custom: true, taxClass: 'reduced',
    taxStatus: 'taxable', unitPrice: { amount: 700, currency: 'EUR' } });
  builder.applyOrderDiscount({ type: percentage ? 'percentage' : 'fixed', value: percentage ? 10 : 200 });
  builder.addFee({ name: 'Handling', amountMinor: 100, taxClass: 'standard', taxStatus: 'taxable' });
  builder.addShipping({ name: 'Delivery', amountMinor: 200, taxClass: 'reduced', taxStatus: 'taxable', methodId: 'flat_rate' });
  builder.addPayment({ method: 'cash', amountMinor: 5000 });
  builder.addPayment({ method: 'external', amountMinor: 500, reference: 'card-123' });
  builder.setCustomer({ id: '42', name: 'Buyer', email: 'buyer@example.com', ...addresses });
  builder.setNote('Keep the receipt');
  return { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 }, now: new Date('2026-10-06T12:00:00Z') }),
    syncStatus: 'rejected', error };
}
async function draft(id: string): Promise<Order> {
  const row = await db.order_drafts.findOne(id).exec();
  expect(row).not.toBeNull();
  return JSON.parse(row!.data);
}
function totals(order: Order | PosOrder) {
  return { totalMinor: order.totalMinor, subtotalMinor: order.subtotalMinor, discountMinor: order.discountMinor, taxMinor: order.taxMinor };
}

async function reopenPair(change?: 'sku' | 'discount' | 'unknown_variant' | 'third' | 'between') {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const line = { productId: '11', variantId: '12', name: 'Shirt', sku: 'SHIRT', taxClass: 'reduced',
    unitPrice: { amount: 105, currency: 'EUR' } };
  builder.addLine(line);
  if (change === 'between') builder.addLine({ ...line, productId: '21', variantId: '22', name: 'Cap', sku: 'CAP' });
  const second = builder.addLine({ ...line, separate: true });
  if (change === 'third') builder.addLine({ ...line, separate: true });
  if (change === 'sku') builder.updateLine(second, { sku: 'SHIRT-RED' });
  if (change === 'discount') builder.applyLineDiscount(second, { type: 'fixed', value: 10, label: 'Staff' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const code = change === 'unknown_variant' ? 'unknown_variant' : 'total_mismatch';
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 }, now }),
    syncStatus: 'rejected', error: { code, message: code } };
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, { ...deps(), taxClassOf: () => 'reduced',
    variantGone: () => change === 'unknown_variant' }));
  return { order, saved };
}

it('L1 keeps equal lines apart and preserves per-line tax rounding', async () => {
  const { order, saved } = await reopenPair();
  expect(order.taxMinor).toBe(22);
  expect(saved.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  expect(totals(saved)).toEqual(totals(order));
});

it('L2 keeps the edited SKU on the second line only', async () => {
  const { order, saved } = await reopenPair('sku');
  expect(order.lines[1].catalogueSku).toBe('SHIRT');
  expect(saved.lineItems.map((line) => line.sku)).toEqual(['SHIRT', 'SHIRT-RED']);
  expect(saved.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
});

it('L3 keeps the discount on the second line only', async () => {
  const { order, saved } = await reopenPair('discount');
  expect(order.taxMinor).toBe(21);
  expect(totals(saved)).toEqual(totals(order));
  expect(saved.lineItems.map((line) => line.discounts)).toEqual([[], [expect.objectContaining({ type: 'fixed', value: 10 })]]);
});

it('L5 marks both lines of a missing variant as unavailable', async () => {
  const { saved } = await reopenPair('unknown_variant');
  expect(saved.lineItems.map((line) => line.unavailable)).toEqual([true, true]);
});

it('L7 keeps three equal lines apart', async () => {
  const { order, saved } = await reopenPair('third');
  expect(order.taxMinor).toBe(33);
  expect(saved.lineItems.map((line) => line.quantity)).toEqual([1, 1, 1]);
  expect(totals(saved)).toEqual(totals(order));
});

it('L8 keeps the stored line order when another product is between two equal lines', async () => {
  const { order, saved } = await reopenPair('between');
  expect(saved.lineItems.map((line) => [line.sku, line.quantity])).toEqual([['SHIRT', 1], ['CAP', 1], ['SHIRT', 1]]);
  expect(totals(saved)).toEqual(totals(order));
});

it('L6 finalizes the reopened draft with both lines and the original total', async () => {
  const { order, saved } = await reopenPair();
  const restored = restoreOrderDraft(saved, { currency: order.currency, taxContext });
  const finalized = finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 12 } });
  expect(finalized.lines).toHaveLength(2);
  expect(finalized.totalMinor).toBe(order.totalMinor);
});

it('R-G1 (D7): reopens a refused guest order with addresses as a guest draft whose addresses are entered', async () => {
  const addresses = { billing: { country: 'AU' }, shipping: { country: 'NZ' } };
  const order = { ...storedOrder(), customer: addresses };
  await db.pos_orders.insert(order);
  const reopened = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(reopened.customer).toBeNull();
  expect(reopened.addresses).toStrictEqual(addresses);
  expect(reopened.addressSource).toBe('entered');
});

it.each([
  ['restored customer', { id: '42', name: 'Buyer', billing: { country: 'AU' } }],
  ['guest with addresses', { shipping: { country: 'NZ' } }],
  ['no addresses', null],
] as const)('R-T3 (#1013): reopenRefusedOrder calls taxContextFor once with the %s input', async (_kind, customer) => {
  const order = { ...storedOrder(), customer };
  await db.pos_orders.insert(order);
  const taxContextFor = vi.fn(() => ({ taxContext }));
  await reopenRefusedOrder(order.id, { ...deps(), taxContextFor });
  expect(taxContextFor.mock.calls).toStrictEqual([[customer]]);
});

async function refusedStockOrder() {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const unitPrice = { amount: 1200, currency: 'EUR' };
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Shirt', unitPrice });
  builder.addLine({ productId: 'mug', variantId: 'mug-1', name: 'Mug', unitPrice });
  builder.addLine({ productId: 'custom', name: 'Alteration', custom: true, unitPrice });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 }, now });
  await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } });
  return order.id;
}

it("reopen carries each catalogue line's stock pool from stockPoolOf", async () => {
  const stockPoolOf = vi.fn((productId: string) => productId === 'shirt' ? 'shirt-pool' : undefined);
  const saved = await draft(await reopenRefusedOrder(await refusedStockOrder(), { ...deps(), stockPoolOf }));
  expect(saved.lineItems[0]).toHaveProperty('stockPoolId', 'shirt-pool');
  expect(saved.lineItems[1]).not.toHaveProperty('stockPoolId');
  expect(saved.lineItems[2]).not.toHaveProperty('stockPoolId');
  expect(stockPoolOf.mock.calls).toEqual([['shirt', 'blue'], ['mug', 'mug-1']]);
});

it('without stockPoolOf no line carries a stock pool', async () => {
  const saved = await draft(await reopenRefusedOrder(await refusedStockOrder(), deps()));
  for (const line of saved.lineItems) expect(line).not.toHaveProperty('stockPoolId');
});

async function stockRefusal(code: string) {
  const id = await refusedStockOrder();
  const row = await db.pos_orders.findOne(id).exec();
  await row!.incrementalPatch({ error: { ...error, code } });
  return id;
}

it('G1: marks only the catalogue line reported gone and never asks about custom lines', async () => {
  const variantGone = vi.fn((productId: string) => productId === 'shirt');
  const saved = await draft(await reopenRefusedOrder(await stockRefusal('unknown_variant'), { ...deps(), variantGone }));
  expect(saved.lineItems[0]).toHaveProperty('unavailable', true);
  expect(saved.lineItems[1]).not.toHaveProperty('unavailable');
  expect(saved.lineItems[2]).not.toHaveProperty('unavailable');
  expect(variantGone.mock.calls).toEqual([['shirt', 'blue'], ['mug', 'mug-1']]);
});

it('G2: without variantGone no line comes back marked', async () => {
  const saved = await draft(await reopenRefusedOrder(await stockRefusal('unknown_variant'), deps()));
  for (const line of saved.lineItems) expect(line).not.toHaveProperty('unavailable');
});

it.each(['total_mismatch', 'coupon_invalid'])('G3: a %s refusal never asks the catalogue about gone lines', async (code) => {
  const variantGone = vi.fn(() => true);
  const saved = await draft(await reopenRefusedOrder(await stockRefusal(code), { ...deps(), variantGone }));
  expect(variantGone).not.toHaveBeenCalled();
  for (const line of saved.lineItems) expect(line).not.toHaveProperty('unavailable');
});

it('G4: a simple product is checked by product id with no variant id', async () => {
  const order = storedOrder();
  const { variantId: _variantId, ...simple } = order.lines[0];
  await db.pos_orders.insert({ ...order, lines: [simple, order.lines[1]], error: { code: 'unknown_variant', message: 'gone' } });
  const variantGone = vi.fn(() => true);
  const saved = await draft(await reopenRefusedOrder(order.id, { ...deps(), variantGone }));
  expect(variantGone.mock.calls).toEqual([[simple.productId, undefined]]);
  expect(saved.lineItems[0]).toHaveProperty('unavailable', true);
});

it('T11 reopens a total_mismatch with the inclusive fee the cashier entered', async () => {
  const context = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: context });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
  builder.addFee({ name: 'Fee', amountMinor: 1002, amountIncludesTax: true });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5, chargeTaxMode: true }, now });
  await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
  const saved = await draft(await reopenRefusedOrder(order.id, deps(context)));
  expect(saved.fees![0]).toMatchObject({ amountMinor: 1002, amountIncludesTax: true });
  expect(saved.totalMinor).toBe(2002);
});

it('T11b reopens a total_mismatch with the inclusive shipping charge the cashier entered', async () => {
  const context = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: context });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
  builder.addShipping({ name: 'Shipping', amountMinor: 1002, amountIncludesTax: true, methodId: 'flat' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 5, chargeTaxMode: true }, now });
  await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
  const saved = await draft(await reopenRefusedOrder(order.id, deps(context)));
  expect(saved.shipping![0]).toMatchObject({ amountMinor: 1002, amountIncludesTax: true, methodId: 'flat' });
  expect(saved.totalMinor).toBe(2002);
});

it.each([
  ['coupon_invalid', false], ['total_mismatch', false], ['coupon_invalid', true],
] as const)('reopens %s with percentage order discount = %s and resumes with the stored totals', async (code, percentage) => {
  const order = storedOrder(percentage);
  order.error = { ...error, code };
  const document = await db.pos_orders.insert(order);
  const before = document.toJSON();
  const taxClassOf = vi.fn(() => undefined);
  const id = await reopenRefusedOrder(order.id, { ...deps(), taxClassOf });
  expect(id).toBe(order.id);
  const saved = await draft(id);
  expect(totals(saved)).toEqual(totals(order));
  expect(saved.coupons).toBeUndefined();
  expect(saved.payments.map(({ id: _id, ...payment }) => payment)).toEqual(order.payments.map(({ method, amountMinor, reference }) => ({
    method, amountMinor, reopened: true, ...(reference !== undefined ? { reference } : {}),
  })));
  expect(order.payments[0].changeMinor).toBeGreaterThan(0);
  expect(saved.note).toBe('Keep the receipt');
  expect(saved.customer).toEqual(order.customer);
  expect(saved.lineItems[0]).toMatchObject({ productId: '11', variantId: '12', name: 'Shirt', sku: 'SHIRT',
    quantity: 2, unitPriceMinor: 1200, regularUnitPriceMinor: 1500, taxClass: 'standard' });
  expect(saved.lineItems[0].discounts).toEqual([expect.objectContaining({ type: 'fixed', value: 120, label: 'Staff' })]);
  expect(saved.lineItems[1]).toMatchObject({ custom: true, taxClass: 'reduced', name: 'Alteration', sku: 'ALTER' });
  expect(saved.fees?.map(({ id: _id, ...fee }) => fee)).toEqual(order.fees?.map(({ id: _id, ...fee }) => fee));
  expect(saved.shipping?.map(({ id: _id, ...shipping }) => shipping)).toEqual(order.shipping?.map(({ id: _id, ...shipping }) => shipping));
  expect(totals(restoreOrderDraft(saved, { currency: order.currency, taxContext }).getSnapshot())).toEqual(totals(order));
  expect(document.getLatest().toJSON()).toEqual({ ...before, reopenedAt: now.toISOString(), updatedAt: now.toISOString() });
  expect(taxClassOf).toHaveBeenCalledExactlyOnceWith('11', '12');
  const parked = (await db.order_drafts.findOne(id).exec())!.toJSON();
  const upsert = vi.spyOn(db.order_drafts, 'upsert');
  await expect(reopenRefusedOrder(order.id, deps())).resolves.toBe(id);
  expect((await db.order_drafts.findOne(id).exec())!.toJSON()).toMatchObject({ data: parked.data, parkedAt: parked.parkedAt });
  expect(upsert).not.toHaveBeenCalled();
  expect(await db.order_drafts.count().exec()).toBe(1);
});

it.each(['rejected', 'pending'] as const)('refuses a rejected row carrying a store order and writes no draft (gate 6)', async (syncStatus) => {
  const order = { ...storedOrder(), storeOrderId: '41', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' };
  order.syncStatus = syncStatus;
  if (syncStatus === 'pending') delete order.error;
  await db.pos_orders.insert(order);
  const refused = reopenRefusedOrder(order.id, deps());
  await expect(refused).rejects.toBeInstanceOf(ReopenRefusedOrderError);
  await expect(refused).rejects.toMatchObject({ reason: 'store_order' });
  expect(await db.order_drafts.count().exec()).toBe(0);
  expect((await db.pos_orders.findOne(order.id).exec())!.reopenedAt).toBeUndefined();
});

it('keeps line attributes on the reopened sale', async () => {
  const order = storedOrder();
  order.lines[0].attributes = { Size: 'M', Color: 'Black' };
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(saved.lineItems[0].attributes).toEqual({ Size: 'M', Color: 'Black' });
  expect(saved.lineItems[1]).not.toHaveProperty('attributes');
});

it("keeps each payment's methodId on the reopened sale and leaves it off a payment without one (condition 5)", async () => {
  const order = storedOrder();
  order.payments[1] = { ...order.payments[1], methodId: 'stripe' };
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(saved.payments[1]).toMatchObject({ method: 'external', methodId: 'stripe', reference: 'card-123' });
  expect(saved.payments[0]).not.toHaveProperty('methodId');
  expect(restoreOrderDraft(saved, { currency: order.currency, taxContext }).getSnapshot().payments.map((payment) => payment.methodId))
    .toEqual([undefined, 'stripe']);
});

it('keeps Any picks on the reopened sale (#495)', async () => {
  const order = storedOrder();
  order.lines[0].attributes = { Size: 'M', Logo: 'Cat' };
  order.lines[0].anyAttributes = ['Logo'];
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(saved.lineItems[0]).toMatchObject({ attributes: { Size: 'M', Logo: 'Cat' }, anyAttributes: ['Logo'] });
  expect(saved.lineItems[1]).not.toHaveProperty('anyAttributes');
});

it('the reopened sale finalizes and stores, then refuses another reopen', async () => {
  const order = storedOrder();
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  const restored = restoreOrderDraft(saved, { currency: order.currency, taxContext });
  const finalized = finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 6 } });
  const document = await db.pos_orders.insert(finalized);
  const stored = document.toJSON();
  expect(stored.id).toBe(finalized.id);
  expect(stored.saleId).toBe(order.id);
  expect(stored.saleId!.length).toBeLessThanOrEqual(36);
  expect(stored.id).not.toBe(order.id);
  expect(stored.payments.map(({ method, amountMinor, reference }) => ({ method, amountMinor, reference })))
    .toEqual(order.payments.map(({ method, amountMinor, reference }) => ({ method, amountMinor, reference })));
  await (await db.order_drafts.findOne(order.id).exec())!.remove();
  const refused = await db.pos_orders.findOne(order.id).exec();
  await refused!.incrementalModify((data) => { delete data.reopenedAt; return data; });
  const before = refused!.getLatest().toJSON();
  const upsert = vi.spyOn(db.order_drafts, 'upsert');
  await expect(reopenRefusedOrder(order.id, deps())).rejects.toMatchObject({ orderId: order.id, reason: 'already_replaced' });
  expect(upsert).not.toHaveBeenCalled();
  expect(await db.order_drafts.count().exec()).toBe(0);
  expect(refused!.getLatest().toJSON()).toEqual(before);
});

it.each<{ reason: ReopenRefusal; patch?: Partial<PosOrder>; session?: 'closed' | 'counting'; missing?: boolean; successor?: boolean }>([
  { reason: 'not_found', missing: true },
  { reason: 'not_rejected', patch: { syncStatus: 'applied' } },
  { reason: 'code_not_reopenable', patch: { error: { code: 'validation_failed', message: 'Invalid order' } } },
  { reason: 'already_replaced', patch: { sessionId: 'closed-session' }, session: 'closed', successor: true },
  { reason: 'session_closed', patch: { sessionId: 'closed-session' }, session: 'closed' },
  { reason: 'session_closed', patch: { sessionId: 'counting-session' }, session: 'counting' },
  { reason: 'session_closed', patch: { sessionId: 'missing-session' } },
])('refuses $reason without writing a draft or changing the order', async ({ reason, patch, session, missing, successor }) => {
  const order = { ...storedOrder(), ...patch };
  const document = missing ? undefined : await db.pos_orders.insert(order);
  const before = document?.toJSON();
  if (session) await db.register_sessions.insert({ id: order.sessionId!, register_id: 'register', status: session,
    opened_at_gmt: '2026-10-06T08:00:00Z', counted_float_minor: 10000,
    ...(session === 'closed' ? { closed_at_gmt: '2026-10-06T18:00:00Z' } : {}) });
  if (successor) await db.pos_orders.insert({ ...storedOrder(), saleId: order.id, syncStatus: 'applied' });
  const result = reopenRefusedOrder(order.id, deps());
  await expect(result).rejects.toBeInstanceOf(ReopenRefusedOrderError);
  await expect(result).rejects.toMatchObject({ orderId: order.id, reason, message: expect.stringContaining(reason) });
  expect(await db.order_drafts.count().exec()).toBe(0);
  expect(document?.getLatest().toJSON()).toEqual(before);
  if (missing) expect(await db.pos_orders.count().exec()).toBe(0);
});

it.each(['open', 'absent', 'late'] as const)('allows an %s session association', async (kind) => {
  const order = storedOrder();
  if (kind !== 'absent') {
    await db.register_sessions.insert({ id: 'session', register_id: 'register', status: kind === 'open' ? 'open' : 'closed',
      opened_at_gmt: '2026-10-06T08:00:00Z', counted_float_minor: 10000 });
    if (kind === 'open') order.sessionId = 'session';
    else order.lateSessionId = 'session';
  }
  await db.pos_orders.insert(order);
  expect((await draft(await reopenRefusedOrder(order.id, deps()))).totalMinor).toBe(order.totalMinor);
});

it('uses stored line discounts without display and applies no order discount', async () => {
  const order = storedOrder();
  delete order.display;
  delete order.coupons;
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(totals(saved)).toEqual(totals(order));
  expect(saved.discounts).toEqual([]);
  for (const [i, line] of saved.lineItems.entries()) expect(line.discounts).toEqual([
    expect.objectContaining({ type: 'fixed', value: order.lines[i].discountMinor, label: 'Discount' }),
  ]);
});

it('uses own-mode stored figures for a converted line without coupons under default rounding', async () => {
  const context: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 200000 };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: context });
  const lineId = builder.addLine({ productId: '11', name: 'Inclusive shirt',
    unitPrice: { amount: 1200, currency: 'EUR', taxInclusive: true }, quantity: 2 });
  builder.applyLineDiscount(lineId, { type: 'fixed', value: 120, label: 'Staff' });
  builder.applyOrderDiscount({ type: 'fixed', value: 240 });
  builder.addPayment({ method: 'cash', amountMinor: 3000 });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 } }), syncStatus: 'rejected', error };
  expect(order.lines[0].taxInclusive).toBe(true);
  expect(order.display!.lines[0].discounts[0].amountMinor).toBe(100);
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps(context)));
  expect(totals(saved)).toEqual(totals(order));
  expect(saved.discounts).toEqual([]);
  expect(saved.lineItems[0].discounts).toEqual([expect.objectContaining({ type: 'fixed', value: 360, label: 'Discount' })]);
});

it.each([
  [true, false], [true, true], [false, false], [false, true],
])('rebuilds a converted coupon sale without coupons: inclusive = %s, order discount = %s', async (pricesIncludeTax, orderDiscount) => {
  const context: TaxContext = { ...taxContext, pricesIncludeTax };
  const couponContext: OrderCouponContext = {
    configs: new Map([['ten', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
      product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
    couponIds: new Map([['ten', '303']]), productCategories: new Map(), calcDiscountsSequentially: false,
  };
  function make(coupon: boolean) {
    const builder = createOrderBuilder({ currency: 'GBP', taxContext: context, couponContext });
    const line = builder.addLine({ productId: '1', name: 'Item', taxClass: 'standard',
      unitPrice: { amount: 1000, currency: 'GBP', taxInclusive: !pricesIncludeTax }, regularUnitPriceMinor: 1000, quantity: 2 });
    builder.applyLineDiscount(line, { type: 'fixed', value: 300, label: 'Staff' });
    builder.addLine({ productId: '2', name: 'Item 2', taxClass: 'standard',
      unitPrice: { amount: 500, currency: 'GBP' }, regularUnitPriceMinor: 500 });
    if (orderDiscount) builder.applyOrderDiscount({ type: 'fixed', value: 150 });
    if (coupon) builder.setCoupons(['ten']);
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    return builder.getSnapshot();
  }
  const order: PosOrder = { ...finalizeOrder(make(true), { capabilities: { orderCreate: 6 } }), syncStatus: 'rejected', error };
  await db.pos_orders.insert(order);
  const refused = reopenRefusedOrder(order.id, deps(context));
  await expect(refused).rejects.toBeInstanceOf(ReopenRefusedOrderError);
  await expect(refused).rejects.toMatchObject({ reason: 'coupon_carry_inexact', toCollectMinor: make(false).totalMinor - make(true).totalMinor });
  expect(await db.order_drafts.count().exec()).toBe(0);
  expect((await db.pos_orders.findOne(order.id).exec())!.reopenedAt).toBeUndefined();
  const saved = await draft(await reopenRefusedOrder(order.id, deps(context), { withoutCoupons: true }));
  expect(saved.totalMinor).toBe(make(false).totalMinor);
});

it('refuses a coupon with no line shares by default and drops it only when asked', async () => {
  const order: PosOrder = { ...storedOrder(), coupons: [{ code: 'save10', couponId: '7', discountMinor: 100, discountTaxMinor: 0 }] };
  await db.pos_orders.insert(order);
  await expect(reopenRefusedOrder(order.id, deps())).rejects.toMatchObject({ reason: 'coupon_carry_inexact' });
  expect(await db.order_drafts.count().exec()).toBe(0);
  expect((await db.pos_orders.findOne(order.id).exec())!.reopenedAt).toBeUndefined();
  const saved = await draft(await reopenRefusedOrder(order.id, deps(), { withoutCoupons: true }));
  expect(saved.coupons).toBeUndefined();
});

it("keeps the stored tax rates when the store's rate has changed", async () => {
  const sold: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 200000 };
  const changed: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: sold });
  builder.addLine({ productId: '11', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' }, quantity: 2 });
  builder.addPayment({ method: 'cash', amountMinor: 3000 });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 } }), syncStatus: 'rejected', error };
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps(changed)));
  expect(totals(saved)).toEqual(totals(order));
  expect(saved.lineItems[0].taxLines.map((tax) => tax.ratePpm)).toEqual([200000]);
});

it('does not mark the refused order when the draft write fails', async () => {
  const document = await db.pos_orders.insert(storedOrder());
  const before = document.toJSON();
  vi.spyOn(db.order_drafts, 'upsert').mockRejectedValueOnce(new Error('draft write failed'));
  await expect(reopenRefusedOrder(document.id, deps())).rejects.toThrow('draft write failed');
  expect(document.getLatest().toJSON()).toEqual(before);
  expect(await db.order_drafts.count().exec()).toBe(0);
});

it('writes the draft before it marks the order', async () => {
  const document = await db.pos_orders.insert(storedOrder());
  const upsert = db.order_drafts.upsert;
  let markedBeforeWrite: boolean | undefined;
  vi.spyOn(db.order_drafts, 'upsert').mockImplementation(async (...args) => {
    const stored = await db.pos_orders.findOne(document.id).exec();
    markedBeforeWrite = Boolean(stored!.reopenedAt);
    return upsert.apply(db.order_drafts, args);
  });
  await reopenRefusedOrder(document.id, deps());
  expect(markedBeforeWrite).toBe(false);
  expect((await db.pos_orders.findOne(document.id).exec())!.reopenedAt).toBe(now.toISOString());
});

it('keeps the first reopenedAt when the order is marked during the draft write', async () => {
  const document = await db.pos_orders.insert(storedOrder());
  const upsert = db.order_drafts.upsert;
  vi.spyOn(db.order_drafts, 'upsert').mockImplementation(async (...args) => {
    const stored = await db.pos_orders.findOne(document.id).exec();
    await stored!.incrementalModify((data) => {
      data.reopenedAt = '2026-10-07T11:00:00.000Z';
      return data;
    });
    return upsert.apply(db.order_drafts, args);
  });
  await expect(reopenRefusedOrder(document.id, deps())).resolves.toBe(document.id);
  expect((await db.pos_orders.findOne(document.id).exec())!.reopenedAt).toBe('2026-10-07T11:00:00.000Z');
});

it('a retry after an unmarked reopen keeps the draft unchanged and marks the order', async () => {
  const document = await db.pos_orders.insert(storedOrder());
  const id = await reopenRefusedOrder(document.id, deps());
  const first = (await db.order_drafts.findOne(id).exec())!.toJSON();
  const upsert = vi.spyOn(db.order_drafts, 'upsert');
  const stored = await db.pos_orders.findOne(document.id).exec();
  await stored!.incrementalModify((data) => {
    delete data.reopenedAt;
    return data;
  });
  expect(await reopenRefusedOrder(document.id, deps())).toBe(first.id);
  expect(await db.order_drafts.count().exec()).toBe(1);
  expect((await db.order_drafts.findOne(id).exec())!.toJSON()).toMatchObject({ data: first.data, parkedAt: first.parkedAt });
  expect(upsert).not.toHaveBeenCalled();
  expect((await db.pos_orders.findOne(document.id).exec())!.reopenedAt).toBe(now.toISOString());
});

it('R1: refuses to reopen over a discarded draft', async () => {
  const order = await db.pos_orders.insert(storedOrder());
  const id = await reopenRefusedOrder(order.id, deps());
  const doc = (await db.order_drafts.findOne(id).exec())!;
  const stamped = await doc.incrementalPatch({ data: stampDiscarded(doc.data, { at: now.toISOString(), sessionId: 'session', approvedBy: 'manager' }) });
  const reopened = reopenRefusedOrder(id, deps());
  await expect(reopened).rejects.toBeInstanceOf(ReopenRefusedOrderError);
  await expect(reopened).rejects.toMatchObject({ orderId: id, reason: 'discarded_draft' });
  expect((await db.order_drafts.findOne(id).exec())!.revision).toBe(stamped.revision);
});

it('writes a new draft after the reopened draft is discarded', async () => {
  const document = await db.pos_orders.insert(storedOrder());
  await reopenRefusedOrder(document.id, deps());
  await (await db.order_drafts.findOne(document.id).exec())!.remove();
  const upsert = vi.spyOn(db.order_drafts, 'upsert');
  await expect(reopenRefusedOrder(document.id, deps())).resolves.toBe(document.id);
  expect(upsert).toHaveBeenCalledTimes(1);
  expect(await db.order_drafts.count().exec()).toBe(1);
  expect((await draft(document.id)).id).toBe(document.id);
});

it.each([null, { name: 'No id' }, { id: '42' }, { id: 'bad\u0000id', name: 'Bad id' },
  { id: '42', name: 'Bad email', email: 'bad\u0000email' }])('omits an incomplete or refused customer: %j', async (customer) => {
  const order = { ...storedOrder(), customer };
  await db.pos_orders.insert(order);
  expect((await draft(await reopenRefusedOrder(order.id, deps()))).customer).toBeNull();
});

it('keeps the stored customer addresses on the reopened draft (vendurepos gap 5.2)', async () => {
  const stored = storedOrder();
  const customer = { ...stored.customer!, billing: { country: 'NZ', city: 'Auckland' }, shipping: { country: 'NZ', postcode: '1010' } };
  const order: PosOrder = { ...stored, customer, taxAddress: 'shipping' };
  await db.pos_orders.insert(order);
  expect((await draft(await reopenRefusedOrder(order.id, deps()))).customer).toEqual({ id: '42', name: 'Buyer',
    email: 'buyer@example.com', billing: { country: 'NZ', city: 'Auckland' }, shipping: { country: 'NZ', postcode: '1010' } });
});

it("R1: keeps the stored customer's tax ids on the reopened draft (#1064)", async () => {
  const stored = storedOrder();
  const taxIds = [{ type: 'eu_vat', value: 'DE123', country: 'DE', label: 'VAT' }, { type: 'us_ein', value: '12-3' }];
  await db.pos_orders.insert({ ...stored, customer: { ...stored.customer!, taxIds } });
  expect((await draft(await reopenRefusedOrder(stored.id, deps()))).customer).toEqual({ id: '42', name: 'Buyer',
    email: 'buyer@example.com', taxIds });
});

it.each(['customer', 'sale'] as const)("keeps the stored customer's taxIdSource '%s' on the reopened draft, and none stays none (#3317)", async (taxIdSource) => {
  const stored = storedOrder();
  const taxIds = taxIdSource === 'customer' ? { taxIds: [{ type: 'eu_vat', value: 'DE123' }] } : {};
  await db.pos_orders.insert({ ...stored, customer: { ...stored.customer!, ...taxIds, taxIdSource } });
  expect((await draft(await reopenRefusedOrder(stored.id, deps()))).customer).toEqual({ id: '42', name: 'Buyer',
    email: 'buyer@example.com', ...taxIds, taxIdSource });
  const unmarked = storedOrder();
  await db.pos_orders.insert(unmarked);
  expect((await draft(await reopenRefusedOrder(unmarked.id, deps()))).customer).not.toHaveProperty('taxIdSource');
});

it("reopens an untaxed refused sale with the customer's addresses (order.create 11 stores them)", async () => {
  const order = storedOrder(false, { billing: { country: 'NZ', city: 'Auckland' }, shipping: { country: 'NZ', postcode: '1010' } });
  expect(order.taxAddress).toBeUndefined();
  await db.pos_orders.insert(order);
  expect((await draft(await reopenRefusedOrder(order.id, deps()))).customer).toEqual({ id: '42', name: 'Buyer',
    email: 'buyer@example.com', billing: { country: 'NZ', city: 'Auckland' }, shipping: { country: 'NZ', postcode: '1010' } });
});

it.each([
  ['keeps the note', 'Keep the receipt', undefined],
  ['changes the note', 'Keep the receipt', 'Leave at the door'],
  ['had no note', undefined, undefined],
] as const)('sends no refusal prefix at order.create 7 when the cashier %s (ADR-083 condition 1)', async (_name, note, edited) => {
  const { note: _note, ...order } = storedOrder();
  await db.pos_orders.insert(note === undefined ? order : { ...order, note });
  const restored = restoreOrderDraft(await draft(await reopenRefusedOrder(order.id, deps())), { currency: order.currency, taxContext });
  if (edited !== undefined) restored.setNote(edited);
  const envelope = toOrderCreateEnvelope(finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 7 } }),
    'device', 1, { maxVersion: 7 });
  expect(JSON.stringify(envelope)).not.toContain('Refused by the store');
  expect(JSON.stringify(envelope)).not.toContain('does not exist');
  const sent = edited ?? note;
  expect(envelope.version === 7).toBe(sent !== undefined);
  expect((envelope.payload as { note?: string }).note).toBe(sent);
});

it("RK1 keeps a catalogue line's edited SKU on the reopened sale and in its order.create (ADR-092 6b)", async () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const line = builder.addLine({ productId: '11', variantId: '12', name: 'Shirt', sku: 'SHIRT', taxClass: 'standard',
    unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.updateLine(line, { sku: 'SHIRT-RED' });
  builder.addLine({ productId: 'custom', name: 'Alteration', sku: 'ALTER', custom: true, taxClass: 'reduced',
    taxStatus: 'taxable', unitPrice: { amount: 700, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } }), syncStatus: 'rejected', error };
  expect(order.lines[0]).toMatchObject({ sku: 'SHIRT-RED', catalogueSku: 'SHIRT' });
  await db.pos_orders.insert(order);
  const saved = await draft(await reopenRefusedOrder(order.id, deps()));
  expect(saved.lineItems[0]).toMatchObject({ sku: 'SHIRT-RED', catalogueSku: 'SHIRT' });
  expect(saved.lineItems[1]).toMatchObject({ custom: true, sku: 'ALTER' });
  expect(saved.lineItems[1]).not.toHaveProperty('catalogueSku');
  const restored = restoreOrderDraft(saved, { currency: order.currency, taxContext });
  expect(restored.getSnapshot().lineItems[0]).toMatchObject({ sku: 'SHIRT-RED', catalogueSku: 'SHIRT' });
  const envelope = toOrderCreateEnvelope(finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 12 } }),
    'device', 1, { maxVersion: 12 });
  expect(envelope.version).toBe(12);
  expect(envelope.payload.lines[0].sku).toBe('SHIRT-RED');
  expect(envelope.payload.lines[1]).not.toHaveProperty('sku');
});

it('reopens an unknown_variant refusal in an open session with every stored line and payment', async () => {
  const order = { ...storedOrder(), sessionId: 'session', error: { code: 'unknown_variant', message: 'gone' } };
  await db.register_sessions.insert({ id: order.sessionId, register_id: 'register', status: 'open',
    opened_at_gmt: '2026-10-06T08:00:00Z', counted_float_minor: 10000 });
  const document = await db.pos_orders.insert(order);
  await expect(reopenRefusedOrder(order.id, deps())).resolves.toBe(order.id);
  const saved = await draft(order.id);
  expect(saved.lineItems.map(({ productId, variantId, quantity, unitPriceMinor }) => [productId, variantId, quantity, unitPriceMinor]))
    .toEqual(order.lines.map(({ productId, variantId, quantity, unitPriceMinor }) => [productId, variantId, quantity, unitPriceMinor]));
  expect(saved.payments.map(({ id: _id, ...payment }) => payment)).toEqual(order.payments.map(({ method, amountMinor, reference }) => ({
    method, amountMinor, reopened: true, sessionId: 'session', ...(reference !== undefined ? { reference } : {}),
  })));
  expect(document.getLatest().reopenedAt).toBe(now.toISOString());
});

it('exports the three reopenable refusal codes', () => {
  expect(REOPENABLE_CODES).toEqual(['coupon_invalid', 'total_mismatch', 'unknown_variant']);
});

async function reopenedTakenAt(takenAt = '2026-10-06T11:58:00.000Z') {
  const stored = storedOrder();
  const order: PosOrder = { ...stored, payments: [{ ...stored.payments[0], takenAt }, stored.payments[1]] };
  await db.pos_orders.insert(order);
  return (await draft(await reopenRefusedOrder(order.id, deps()))).payments;
}

it('T7 reopen keeps a stored leg takenAt', async () => {
  expect((await reopenedTakenAt())[0]).toMatchObject({ method: 'cash', reopened: true, takenAt: '2026-10-06T11:58:00.000Z' });
});

it('T8 reopen leaves a legacy stored leg without takenAt', async () => {
  const legacy = (await reopenedTakenAt())[1];
  expect(legacy).toMatchObject({ method: 'external', reopened: true });
  expect(legacy).not.toHaveProperty('takenAt');
});

it('reopen drops a stored takenAt that is not an ISO instant, keeping the leg', async () => {
  const [leg] = await reopenedTakenAt('yesterday');
  expect(leg).toMatchObject({ method: 'cash', amountMinor: storedOrder().payments[0].amountMinor, reopened: true });
  expect(leg).not.toHaveProperty('takenAt');
});

async function reopenedServerLeg() {
  const order = storedOrder();
  const [cash, external] = order.payments;
  const server = { ...external, id: uuidv7(), captureMode: 'server', paymentIntentId: 'pi_1' };
  await db.pos_orders.insert({ ...order, payments: [server, cash] });
  return { server, cash, saved: await draft(await reopenRefusedOrder(order.id, deps())) };
}

it('SR1 reopens the collected server id, mode and intent and keeps the cash id', async () => {
  const { saved, server, cash } = await reopenedServerLeg();
  expect(saved.payments[0]).toMatchObject({ id: server.id, captureMode: 'server', paymentIntentId: 'pi_1', reopened: true });
  expect(saved.payments[1].id).toBe(cash.id);
});

it('SR2 sends the original server clientPaymentId after reopening and finalizing', async () => {
  const { saved, server } = await reopenedServerLeg();
  const restored = restoreOrderDraft(saved, { currency: saved.currency, taxContext });
  const order = finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 6 } });
  expect(toOrderCreateEnvelope(order, 'device-1').payload.payments[0].clientPaymentId).toBe(server.id);
});

it.each([
  ['writes its draft over a live copy that newSale() left', true, true],
  ['keeps a live copy that no till left', true, false],
  ['keeps a parked copy, even while the sale is marked as left', false, true],
])('%s', async (_, live, left) => {
  const order = storedOrder();
  await db.pos_orders.insert(order);
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, id: order.id });
  builder.setNote('the stored copy');
  await writeOrderDraft(db.order_drafts, builder.getSnapshot(), undefined, live ? { live: { sessionId: 's1', at: now.toISOString() } } : undefined);
  const before = await draft(order.id);
  if (left) markLeft(db.order_drafts, order.id);
  try { await reopenRefusedOrder(order.id, deps()); }
  finally { unmarkLeft(db.order_drafts, order.id); }
  const saved = await draft(order.id);
  if (live && left) {
    expect(saved).not.toHaveProperty('live');
    expect(saved).toMatchObject({ note: 'Keep the receipt', payments: order.payments.map(({ amountMinor }) => ({ amountMinor, reopened: true })) });
  } else expect(saved).toEqual(before);
  expect((await db.pos_orders.findOne(order.id).exec())!.reopenedAt).toBe(now.toISOString());
});
