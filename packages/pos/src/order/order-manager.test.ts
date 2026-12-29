import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { firstValueFrom } from 'rxjs';
import { createRxDatabase, addRxPlugin, type RxDatabase } from 'rxdb';
import { RxDBDevModePlugin } from 'rxdb/plugins/dev-mode';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { markLeft, mountedSales, registerCompletion, unmarkLeft } from '../sale/mounted-sales';
import { createOrderManager } from './order-manager';
import { couponPricingBasis, createOrderBuilder } from './order-builder';
import { ACTIVE_SALE_HAS_PAYMENT, PARKED_DISCARD_NEEDS_APPROVAL, PARKED_PAYMENT_ENTERED, PARKED_PAYMENT_IN_MOTION, PARKED_PENDING_SETTINGS_CHANGED, PARKED_SALE_DISCARDED, PARKED_SALE_SAVING, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, stampDiscarded, writeOrderDraft } from './order-drafts';
import type { ProductTraits } from '@tallyui/core';
import type { TaxContext } from '../tax/types';
import type { DisplayTotals } from './types';

addRxPlugin(RxDBDevModePlugin);

/** Resume re-adds each line, so line and discount ids are new; every display figure must still match (ADR-063). */
const withoutIds = (display: DisplayTotals) => ({
  ...display,
  lines: display.lines.map(({ lineId: _, ...line }) => ({ ...line, discounts: line.discounts.map(({ discountId: __, ...row }) => row) })),
});

const storage = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });

const traits: ProductTraits = {
  getId: (doc) => doc.id,
  getName: (doc) => doc.name,
  getSku: () => '',
  getPrices: (doc, context) => [{ amount: doc.price, currency: context?.currency ?? 'USD', kind: 'base' }],
  getStock: () => ({ status: 'in_stock' }),
  getPrice: (doc) => String(doc.price),
  getRegularPrice: (doc) => String(doc.price),
  getSalePrice: () => undefined,
  isOnSale: () => false,
  getImageUrl: () => undefined,
  getImageUrls: () => [],
  getDescription: () => undefined,
  getStockStatus: () => 'instock',
  getStockQuantity: () => null,
  hasVariants: () => false,
  isSellable: () => true,
  getVariantCount: () => 1,
  getType: () => 'simple',
  getBarcode: () => undefined,
  getCategoryNames: () => [],
};

const taxContext: TaxContext = { getTaxRatePpm: () => 0, pricesIncludeTax: false };
const product = { id: 'p1', name: 'Coffee', price: 500 };

const draftsSchema = {
  version: 0,
  primaryKey: 'id',
  type: 'object' as const,
  properties: {
    id: { type: 'string', maxLength: 100 },
    data: { type: 'string' },
    customerName: { type: 'string' },
    itemCount: { type: 'integer', minimum: 0, maximum: 2147483647, multipleOf: 1 },
    total: { type: 'number' },
    parkedAt: { type: 'string' },
  },
  required: ['id', 'data'] as const,
};

describe('OrderManager', () => {
  let db: RxDatabase;

  beforeEach(async () => {
    db = await createRxDatabase({
      name: `test_mgr_${Date.now()}`,
      storage,
      multiInstance: false,
      ignoreDuplicate: true,
    });
    await db.addCollections({ pos_drafts: { schema: draftsSchema } });
  });

  afterEach(async () => {
    await db?.close();
  });

  it.each([
    ['a 255-character email', { id: 'c1', name: 'Alice', email: `${'a'.repeat(246)}@test.com` }],
    ['a customerId with a NUL', { id: 'c\u00001', name: 'Alice' }],
  ])('resume restores no customer with %s, which order.create would refuse', async (_name, customer) => {
    const mgr = createOrderManager({ currency: 'usd', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 850, currency: 'USD' } });
    builder.setCustomer(customer);
    const parked = builder.getSnapshot();
    await mgr.parkCurrentOrder();
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();
    expect(resumed.customer).toBeNull();
    expect(resumed.lineItems).toHaveLength(1);
  });

  it('OM1: resume re-derives a class-taxed line on the manager\'s current tax context (5.2 F3)', async () => {
    const at = (ratePpm: number): TaxContext => ({ pricesIncludeTax: false, getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? ratePpm : 0 });
    const parking = createOrderManager({ currency: 'EUR', taxContext: at(100000), draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(parking.activeOrder$);
    builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 1000, currency: 'EUR' }, quantity: 2 });
    const parked = builder.getSnapshot();
    expect(parked).toMatchObject({ taxMinor: 200, totalMinor: 2200 });
    await parking.parkCurrentOrder();
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(200000), draftsCollection: db.pos_drafts });
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();
    expect(resumed).toMatchObject({ taxMinor: 400, totalMinor: 2400 });
    expect(resumed.lineItems[0].taxLines[0].ratePpm).toBe(200000);
    expect(resumed.lineItems[0]).toMatchObject({ taxClass: 'reduced', taxFromClass: true });
  });

  it('OM2: resume keeps the rates a paid draft (a captured leg) was paid against (5.2 F3)', async () => {
    const at = (ratePpm: number): TaxContext => ({ pricesIncludeTax: false, getTaxRatePpm: (taxClass) => taxClass === 'reduced' ? ratePpm : 0 });
    const parking = createOrderManager({ currency: 'EUR', taxContext: at(100000), draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(parking.activeOrder$);
    builder.addLine({ productId: 'p1', name: 'Tea', taxClass: 'reduced', unitPrice: { amount: 1000, currency: 'EUR' }, quantity: 2 });
    builder.addPayment({ method: 'cash', amountMinor: 500 });
    const parked = builder.getSnapshot();
    expect(parked).toMatchObject({ taxMinor: 200, totalMinor: 2200, paidMinor: 500 });
    await parking.parkCurrentOrder();
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(200000), draftsCollection: db.pos_drafts });
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();
    expect(resumed).toMatchObject({ taxMinor: 200, totalMinor: 2200, paidMinor: 500 });
    expect(resumed.lineItems[0].taxLines[0].ratePpm).toBe(100000);
  });

  /** Parks a paid sale of 10.00 with a fee of 10.00 while prices are without tax; `lockedMinor` of it, when given, was paid in the store. */
  async function parkPaid(coupon = false, lockedMinor = 0, pending = false, sessionId?: string) {
    const at = (pricesIncludeTax: boolean): TaxContext => ({ pricesIncludeTax, getTaxRatePpm: () => 190000 });
    const parking = createOrderManager({ currency: 'EUR', taxContext: at(false), draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(parking.activeOrder$);
    const lineId = builder.addLine({ productId: 'p1', name: 'Tea', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addFee({ name: 'Bag', amountMinor: 1000, taxStatus: 'taxable' });
    if (coupon) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
    if (lockedMinor) builder.addPayment({ method: 'external', reference: 'Cash', storePaymentId: 's1', locked: true, amountMinor: lockedMinor });
    const { balanceDueMinor } = builder.getSnapshot();
    if (balanceDueMinor > 0) builder.addPayment(pending ? { method: 'external', status: 'pending', amountMinor: balanceDueMinor } : { method: 'cash', amountMinor: balanceDueMinor, sessionId });
    const parked = builder.getSnapshot();
    await parking.parkCurrentOrder();
    return { at, parked };
  }

  it('T23: resumeOrder rejects a paid sale whose total would move, and keeps the draft and the active order (#3203)', async () => {
    const { at, parked } = await parkPaid();
    expect(parked).toMatchObject({ totalMinor: 2380, taxMinor: 380 });
    const before = (await db.pos_drafts.findOne(parked.id).exec()).toJSON();
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    const active = await firstValueFrom(mgr.activeOrder$);
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(new Error(PARKED_SALE_SETTINGS_CHANGED));
    expect((await db.pos_drafts.findOne(parked.id).exec()).toJSON()).toEqual(before);
    expect(await firstValueFrom(mgr.activeOrder$)).toBe(active);
    expect(active.getSnapshot()).toMatchObject({ lineItems: [], payments: [], totalMinor: 0 });
  });

  it('T23: resumeOrder rejects with the same text when the figures do not add up at all (#3203)', async () => {
    const { at, parked } = await parkPaid(true);
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(new Error(PARKED_SALE_SETTINGS_CHANGED));
    expect(await db.pos_drafts.findOne(parked.id).exec()).not.toBeNull();
  });

  it('SW12: cash taken outside a register session needs a manager too: resumeOrder says so and deleteParkedOrder refuses (#3517)', async () => {
    const { at, parked } = await parkPaid();
    const before = (await db.pos_drafts.findOne(parked.id).exec()).toJSON();
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(new Error(PARKED_SALE_SETTINGS_CHANGED));
    expect((await db.pos_drafts.findOne(parked.id).exec()).toJSON()).toEqual(before);
    await expect(mgr.deleteParkedOrder(parked.id)).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL);
    expect((await db.pos_drafts.findOne(parked.id).exec())?.toJSON()).toEqual(before);
  });

  it('SW13: resumeOrder names a manager when cash was taken in a register session and deletion needs approval', async () => {
    const { at, parked } = await parkPaid(false, 0, false, 'session');
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(PARKED_SALE_SETTINGS_CHANGED);
    await expect(mgr.deleteParkedOrder(parked.id)).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL);
  });

  it('SW14: a sale that only holds a reopened payment can be discarded without a manager, and resumeOrder says so (#3517)', async () => {
    const { at, parked } = await parkPaid(false, 0, false, 'session');
    const doc = await db.pos_drafts.findOne(parked.id).exec();
    const data = JSON.parse(doc.toJSON().data);
    await doc.incrementalPatch({ data: JSON.stringify({ ...data, payments: data.payments.map((payment: object) => ({ ...payment, reopened: true })) }) });
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(new Error(PARKED_SALE_SETTINGS_CHANGED_DISCARD));
    await mgr.deleteParkedOrder(parked.id);
    expect(await db.pos_drafts.findOne(parked.id).exec()).toBeNull();
  });

  it.each([['moved', false], ['do not add up', true]])('T23: resumeOrder does not name the discard while a payment is in progress, figures that %s', async (_name, coupon) => {
    const { at, parked } = await parkPaid(coupon, 0, true);
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(PARKED_PENDING_SETTINGS_CHANGED);
    expect(await db.pos_drafts.findOne(parked.id).exec()).not.toBeNull();
  });

  it('L19: resumeOrder opens a sale only the store took money for at the total of today; its summary has the parked total (#3203)', async () => {
    const { at, parked } = await parkPaid(false, 2380);
    expect(parked.payments).toMatchObject([{ locked: true, amountMinor: 2380 }]);
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    expect(await firstValueFrom(mgr.parkedOrders$)).toMatchObject([{ id: parked.id, totalMinor: 2380 }]);
    const resumed = await mgr.resumeOrder(parked.id);
    expect(resumed.getSnapshot()).toMatchObject({ id: parked.id, totalMinor: 2190, taxMinor: 350, paidMinor: 2380 });
    expect(resumed.getSnapshot().payments).toEqual(parked.payments);
    expect(await firstValueFrom(mgr.activeOrder$)).toBe(resumed);
    expect(await db.pos_drafts.findOne(parked.id).exec()).toBeNull();
  });

  it('L19: resumeOrder rejects it once a till payment is beside the locked one, the draft kept (#3203)', async () => {
    const { at, parked } = await parkPaid(false, 500);
    expect(parked.payments).toMatchObject([{ locked: true, amountMinor: 500 }, { method: 'cash', amountMinor: 1880 }]);
    const before = (await db.pos_drafts.findOne(parked.id).exec()).toJSON();
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(true), draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder(parked.id)).rejects.toThrow(new Error(PARKED_SALE_SETTINGS_CHANGED));
    expect((await db.pos_drafts.findOne(parked.id).exec()).toJSON()).toEqual(before);
  });

  it('T24: resumeOrder keeps the coupon and the figures of a paid sale under the settings it was parked under (#3203)', async () => {
    const { at, parked } = await parkPaid(true);
    expect(parked).toMatchObject({ totalMinor: 2261, taxMinor: 361, balanceDueMinor: 0 });
    const mgr = createOrderManager({ currency: 'EUR', taxContext: at(false), draftsCollection: db.pos_drafts });
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();
    expect(resumed.coupons).toEqual(parked.coupons);
    expect(resumed.couponPricesStale).toBeUndefined();
    expect(resumed).toMatchObject({ totalMinor: 2261, taxMinor: 361, paidMinor: 2261, balanceDueMinor: 0 });
    expect(resumed.display.coupons).toEqual(parked.display.coupons);
    expect(await db.pos_drafts.findOne(parked.id).exec()).toBeNull();
  });

  it('preserves two lines, their taxes, discounts and payments through JSON park/resume', async () => {
    const mgr = createOrderManager({ currency: 'usd', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    const lineId = builder.addLine({
      productId: 'p1', variantId: 'v1', name: 'Item', sku: 'ITEM', imageUrl: 'item.png',
      unitPrice: { amount: 850, currency: 'USD' }, quantity: 2,
      taxRates: [{ code: 'STATE', ratePpm: 60000 }, { code: 'CITY', ratePpm: 25000 }],
    });
    const secondId = builder.addLine({
      productId: 'p1', variantId: 'v1', name: 'Item',
      unitPrice: { amount: 1200, currency: 'USD' }, taxRates: [{ ratePpm: 190000 }],
    });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: 100, label: 'Line offer' });
    builder.applyLineDiscount(secondId, { type: 'percentage', value: 10 });
    builder.applyOrderDiscount({ type: 'fixed', value: 50 });
    builder.addPayment({ method: 'cash', amountMinor: 3000, tenderedMinor: 3100, changeMinor: 100, reference: 'cash-1' });
    builder.setCustomer({ id: 'c1', name: 'Alice' });
    builder.setNote('Keep this note');
    const parked = builder.getSnapshot();
    await mgr.parkCurrentOrder();
    const summaries = await firstValueFrom(mgr.parkedOrders$);
    expect(summaries[0].totalMinor).toBe(parked.totalMinor);
    const stored = await db.pos_drafts.findOne(parked.id).exec();
    expect(stored.toJSON().total).toBe(parked.totalMinor);
    expect(JSON.parse(stored.toJSON().data)).toEqual(parked);
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();
    expect(resumed).toMatchObject({
      subtotalMinor: parked.subtotalMinor, taxMinor: parked.taxMinor, totalMinor: parked.totalMinor,
      discountMinor: parked.discountMinor, paidMinor: parked.paidMinor,
      balanceDueMinor: parked.balanceDueMinor, changeDueMinor: parked.changeDueMinor,
      customer: parked.customer, note: parked.note,
    });
    expect(resumed.lineItems).toHaveLength(2);
    resumed.lineItems.forEach((line, index) => {
      const { id, discounts, ...savedLine } = parked.lineItems[index];
      expect(line).toMatchObject(savedLine);
      expect(line.discounts.map(({ id, ...discount }) => discount)).toEqual(discounts.map(({ id, ...discount }) => discount));
    });
    const { id, ...payment } = parked.payments[0];
    expect(resumed.payments[0]).toMatchObject(payment);
  });

  it('keeps a mixed cart\'s per-line tax mode through park/resume (ADR-062 fixture, plus a line discount)', async () => {
    const mixedTaxContext: TaxContext = { getTaxRatePpm: () => 190000, pricesIncludeTax: false };
    const mgr = createOrderManager({ currency: 'EUR', taxContext: mixedTaxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    const aId = builder.addLine({
      productId: 'a', name: 'Inclusive', unitPrice: { amount: 1000, currency: 'EUR', taxInclusive: true }, quantity: 3,
    });
    builder.addLine({ productId: 'b', name: 'Store mode', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyLineDiscount(aId, { type: 'fixed', value: 100, label: 'Line offer' });
    builder.applyOrderDiscount({ type: 'fixed', value: 50 });
    const parked = builder.getSnapshot();

    await mgr.parkCurrentOrder();
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();

    expect(resumed).toMatchObject({
      subtotalMinor: parked.subtotalMinor, discountMinor: parked.discountMinor,
      taxMinor: parked.taxMinor, totalMinor: parked.totalMinor,
    });
    expect(withoutIds(resumed.display)).toEqual(withoutIds(parked.display));
    resumed.lineItems.forEach((line, index) => {
      expect(line.taxInclusive).toBe(parked.lineItems[index].taxInclusive);
      expect(line.priceTaxModeConverted).toBe(parked.lineItems[index].priceTaxModeConverted);
    });
  });

  it.each([
    { taxInclusive: true, label: 'all-inclusive' },
    { taxInclusive: false, label: 'all-exclusive' },
  ])('keeps a $label cart identical through park/resume', async ({ taxInclusive }) => {
    const singleModeTaxContext: TaxContext = { getTaxRatePpm: () => 190000, pricesIncludeTax: taxInclusive };
    const mgr = createOrderManager({ currency: 'EUR', taxContext: singleModeTaxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addLine({ productId: 'a', name: 'Item A', unitPrice: { amount: 1000, currency: 'EUR' }, quantity: 3 });
    builder.addLine({ productId: 'b', name: 'Item B', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.applyOrderDiscount({ type: 'fixed', value: 50 });
    const parked = builder.getSnapshot();

    await mgr.parkCurrentOrder();
    const resumed = (await mgr.resumeOrder(parked.id)).getSnapshot();

    expect(resumed).toMatchObject({
      subtotalMinor: parked.subtotalMinor, discountMinor: parked.discountMinor,
      taxMinor: parked.taxMinor, totalMinor: parked.totalMinor,
    });
    expect(withoutIds(resumed.display)).toEqual(withoutIds(parked.display));
    resumed.lineItems.forEach((line, index) => {
      expect(line.taxInclusive).toBe(parked.lineItems[index].taxInclusive);
    });
  });

  it('starts with an active order', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    expect(builder).toBeDefined();

    const order = await firstValueFrom(builder.order$);
    expect(order.status).toBe('draft');
  });

  it('creates a new order and switches to it', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const first = await firstValueFrom(mgr.activeOrder$);
    const firstOrder = await firstValueFrom(first.order$);

    mgr.newOrder();
    const second = await firstValueFrom(mgr.activeOrder$);
    const secondOrder = await firstValueFrom(second.order$);

    expect(firstOrder.id).not.toBe(secondOrder.id);
  });

  it('parks an order to local storage and lists it', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    builder.setCustomer({ id: 'c1', name: 'Alice' });

    await mgr.parkCurrentOrder();

    const parked = await firstValueFrom(mgr.parkedOrders$);
    expect(parked).toHaveLength(1);
    expect(parked[0].customerName).toBe('Alice');
    expect(parked[0].itemCount).toBe(1);
    expect(parked[0].source).toBe('local');
  });

  it('resumes a parked order', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    const orderId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();
    await mgr.resumeOrder(orderId);

    const resumed = await firstValueFrom(mgr.activeOrder$);
    const order = await firstValueFrom(resumed.order$);
    expect(order.id).toBe(orderId);
    expect(order.lineItems).toHaveLength(1);
  });

  it.each([
    ['D6', 'deleteParkedOrder'],
    ['D7', 'resumeOrder'],
  ] as const)('%s: %s refuses a parked order still being saved', async (_, action) => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    (await firstValueFrom(mgr.activeOrder$)).addProduct(product, traits);
    const id = await mgr.parkCurrentOrder();
    const before = (await db.pos_drafts.findOne(id).exec())!;
    const active = await firstValueFrom(mgr.activeOrder$);
    const snapshot = active.getSnapshot();
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    registerCompletion(id, {}, saving);
    try {
      await expect(mgr[action](id)).rejects.toThrow(PARKED_SALE_SAVING);
      expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
      expect(await firstValueFrom(mgr.activeOrder$)).toBe(active);
      expect(active.getSnapshot()).toEqual(snapshot);
    } finally { finish(); await saving; }
  });

  it('T8: cannot delete or resume a live sale held by another till', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(product, traits);
    const live = { sessionId: 'open', at: '2026-12-17T10:00:00.000Z' };
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), undefined, { live });
    const before = (await db.pos_drafts.findOne(id).exec())!;
    const active = await firstValueFrom(mgr.activeOrder$);
    mountedSales.set(id, 1);
    try {
      await expect(mgr.deleteParkedOrder(id)).resolves.toBeUndefined();
      await expect(mgr.resumeOrder(id)).rejects.toThrow(`Parked order ${id} not found`);
      expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
      expect(await firstValueFrom(mgr.activeOrder$)).toBe(active);
    } finally { mountedSales.delete(id); }
  });

  it('cannot delete or resume the live copy of a sale that newSale() left', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addProduct(product, traits);
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), undefined, { live: { sessionId: 'open', at: '2026-12-17T10:00:00.000Z' } });
    const before = (await db.pos_drafts.findOne(id).exec())!.revision, active = await firstValueFrom(mgr.activeOrder$);
    markLeft(db.pos_drafts, id);
    try {
      await expect(mgr.resumeOrder(id)).rejects.toThrow(`Parked order ${id} not found`);
      await expect(mgr.deleteParkedOrder(id)).resolves.toBeUndefined();
      expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before);
      expect(await firstValueFrom(mgr.activeOrder$)).toBe(active);
    } finally { unmarkLeft(db.pos_drafts, id); }
  });

  it('T11: deletes a live draft left by a crash', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const live = { sessionId: 'earlier', at: '2026-12-17T10:00:00.000Z' };
    const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder({ currency: 'USD', taxContext }).getSnapshot(), undefined, { live });
    await mgr.deleteParkedOrder(id);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('deletes a parked order', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    const orderId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();
    await mgr.deleteParkedOrder(orderId);

    const parked = await firstValueFrom(mgr.parkedOrders$);
    expect(parked).toHaveLength(0);
  });

  it.each([
    ['(C1) refuses deletion for an entered payment', undefined, PARKED_PAYMENT_ENTERED],
    ['(C3) checks for payment in motion first', 'pending', PARKED_PAYMENT_IN_MOTION],
    ['(C4) checks the entered payment before approval', 'captured', PARKED_PAYMENT_ENTERED],
  ] as const)('%s', async (_name, status, message) => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    if (status) builder.addPayment({ method: 'external', amountMinor: 400, status, sessionId: 'session' });
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot(), undefined, {
      enteredPayment: { paymentId: 'entered', method: 'cash', amountMinor: 600, at: '2026-12-20T12:00:00.000Z' },
    });
    const before = (await db.pos_drafts.findOne(id).exec())!;
    await expect(mgr.deleteParkedOrder(id)).rejects.toThrow(message);
    expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(before.revision);
  });

  it('(C5) deletes a draft without an entered payment or other holds', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const id = await writeOrderDraft(db.pos_drafts, createOrderBuilder({ currency: 'USD', taxContext }).getSnapshot());
    await mgr.deleteParkedOrder(id);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('M1: refuses to delete a parked order with a pending server leg', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' });
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    await expect(mgr.deleteParkedOrder(id)).rejects.toThrow(PARKED_PAYMENT_IN_MOTION);
    expect(await db.pos_drafts.findOne(id).exec()).not.toBeNull();
  });

  it('O1/O2/O3: refuses to delete taken money and neither deletes nor resumes its tombstone', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addPayment({ method: 'cash', amountMinor: 1000, sessionId: 'session' });
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    await expect(mgr.deleteParkedOrder(id)).rejects.toThrow(PARKED_DISCARD_NEEDS_APPROVAL);
    const doc = (await db.pos_drafts.findOne(id).exec())!;
    const data = stampDiscarded(doc.data, { at: new Date().toISOString(), sessionId: 'session', approvedBy: 'manager' });
    const stamped = await doc.incrementalPatch({ data });
    await mgr.deleteParkedOrder(id);
    expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(stamped.revision);
    await expect(mgr.resumeOrder(id)).rejects.toThrow(PARKED_SALE_DISCARDED);
    expect((await db.pos_drafts.findOne(id).exec())!.revision).toBe(stamped.revision);
  });

  it('M2: deletes a parked order whose only leg is voided', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = createOrderBuilder({ currency: 'USD', taxContext });
    builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'voided' });
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    await mgr.deleteParkedOrder(id);
    expect(await db.pos_drafts.findOne(id).exec()).toBeNull();
  });

  it('M3: keeps the active order and its pending server leg when starting a new order is refused', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    const id = builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' });
    expect(() => mgr.newOrder()).toThrow(ACTIVE_SALE_HAS_PAYMENT);
    expect(await firstValueFrom(mgr.activeOrder$)).toBe(builder);
    expect(builder.getSnapshot().payments).toMatchObject([{ id, status: 'pending', amountMinor: 500 }]);
  });

  it('M4: keeps the draft and the active authorized leg when resume is refused', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    const id = builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'authorized' });
    const draftId = await writeOrderDraft(db.pos_drafts, createOrderBuilder({ currency: 'USD', taxContext }).getSnapshot());
    await expect(mgr.resumeOrder(draftId)).rejects.toThrow(ACTIVE_SALE_HAS_PAYMENT);
    expect(await db.pos_drafts.findOne(draftId).exec()).not.toBeNull();
    expect(await firstValueFrom(mgr.activeOrder$)).toBe(builder);
    expect(builder.getSnapshot().payments).toMatchObject([{ id, status: 'authorized', amountMinor: 500 }]);
  });

  it('M5: refuses a new order when the active order holds captured cash', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addPayment({ method: 'cash', amountMinor: 500 });
    expect(() => mgr.newOrder()).toThrow(ACTIVE_SALE_HAS_PAYMENT);
  });

  it('M6: allows new and resumed orders when the only active leg is voided', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    const leg = { method: 'external', captureMode: 'server', amountMinor: 500, status: 'voided' } as const;
    builder.addPayment(leg);
    const fresh = mgr.newOrder();
    expect(fresh).not.toBe(builder);
    fresh.addPayment(leg);
    const draftId = await writeOrderDraft(db.pos_drafts, createOrderBuilder({ currency: 'USD', taxContext }).getSnapshot());
    expect((await mgr.resumeOrder(draftId)).getSnapshot().id).toBe(draftId);
    expect(await db.pos_drafts.findOne(draftId).exec()).toBeNull();
  });

  it('preserves line-level discounts through park/resume', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    const lineId = builder.addProduct(product, traits);
    builder.applyLineDiscount(lineId, { type: 'percentage', value: 10, label: '10% off' });
    const orderId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();
    await mgr.resumeOrder(orderId);

    const resumed = await firstValueFrom(mgr.activeOrder$);
    const order = await firstValueFrom(resumed.order$);
    expect(order.lineItems[0].discounts).toHaveLength(1);
    expect(order.lineItems[0].discounts[0].label).toBe('10% off');
    expect(order.lineItems[0].discountMinor).toBe(50); // 10% of $5
  });

  it('preserves order-level discounts through park/resume', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    builder.applyOrderDiscount({ type: 'fixed', value: 100, label: 'Loyalty' });
    const orderId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();
    await mgr.resumeOrder(orderId);

    const resumed = await firstValueFrom(mgr.activeOrder$);
    const order = await firstValueFrom(resumed.order$);
    expect(order.discounts).toHaveLength(1);
    expect(order.discounts[0].label).toBe('Loyalty');
  });

  it('preserves payments through park/resume', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    builder.addPayment({ method: 'cash', amountMinor: 300 });
    const orderId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();
    await mgr.resumeOrder(orderId);

    const resumed = await firstValueFrom(mgr.activeOrder$);
    const order = await firstValueFrom(resumed.order$);
    expect(order.payments).toHaveLength(1);
    expect(order.payments[0].method).toBe('cash');
    expect(order.payments[0].amountMinor).toBe(300);
  });

  it('parks the builder’s rounding parts in the draft data', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    const paymentId = builder.addPayment({ method: 'cash', amountMinor: 250 }, { kind: 'pick', minor: 1 });
    const id = await mgr.parkCurrentOrder();
    expect(JSON.parse((await db.pos_drafts.findOne(id).exec())!.data).cashRoundingParts).toEqual([{ paymentId, kind: 'pick', minor: 1, dependsOn: [] }]);
  });

  it('throws when resuming non-existent order', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });
    await expect(mgr.resumeOrder('nonexistent')).rejects.toThrow('Parked order nonexistent not found');
  });

  it('parking creates a fresh active order', async () => {
    const mgr = createOrderManager({ currency: 'USD', taxContext, draftsCollection: db.pos_drafts });

    const builder = await firstValueFrom(mgr.activeOrder$);
    builder.addProduct(product, traits);
    const oldId = (await firstValueFrom(builder.order$)).id;

    await mgr.parkCurrentOrder();

    const newBuilder = await firstValueFrom(mgr.activeOrder$);
    const newOrder = await firstValueFrom(newBuilder.order$);
    expect(newOrder.id).not.toBe(oldId);
    expect(newOrder.lineItems).toHaveLength(0);
  });
});
