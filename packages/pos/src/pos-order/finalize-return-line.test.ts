// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { ServerCapabilities } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import type { Order } from '../order/types';
import { buildReceiptData } from '../receipt/build-receipt-data';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { closeSession, openSession, writeClosure } from '../register/session-store';
import { finalizeOrder } from './finalize';
import { uuidv7 } from './uuidv7';

const capabilities = { orderCreate: 14, returnLines: true, coupons: true } as ServerCapabilities;
/** Lines as [quantity, unit price], paid in cash in full when the sale costs something. */
function sale(...lines: [number, number][]): Order {
  const builder = createOrderBuilder({ currency: 'EUR', allowReturnLines: true, taxContext: {
    pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, getTaxRatePpm: () => 0, getTaxRates: () => [] } });
  for (const [quantity, amount] of lines) builder.addLine({ productId: 'p', variantId: 'v', name: 'Item', unitPrice: { amount, currency: 'EUR' }, quantity });
  const { totalMinor } = builder.getSnapshot();
  if (totalMinor > 0) builder.addPayment({ method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor });
  return builder.getSnapshot();
}
const row1 = () => sale([2, 1200], [-1, 1200]);
/** The snapshot with its last line changed: what finalize must refuse whoever made it. */
const changed = (order: Order, line: Partial<Order['lineItems'][number]>): Order =>
  ({ ...order, lineItems: [...order.lineItems.slice(0, -1), { ...order.lineItems.at(-1)!, ...line }] });

describe('RLF1 finalize with a returned line', () => {
  it('keeps the negative quantity, the positive price and the negative net, and takes an even exchange unpaid', () => {
    const order = finalizeOrder(row1(), { capabilities });
    expect(order).toMatchObject({ totalMinor: 1200, taxMinor: 0, subtotalMinor: 1200 });
    expect(order.lines).toMatchObject([{ quantity: 2, unitPriceMinor: 1200, netMinor: 2400 }, { quantity: -1, unitPriceMinor: 1200, discountMinor: 0, netMinor: -1200 }]);
    expect(finalizeOrder(sale([1, 1200], [-1, 1200]), { capabilities })).toMatchObject({ totalMinor: 0, payments: [] });
  });
});

describe('RLF2 what finalize refuses', () => {
  const coupon = { code: 'ten', couponId: '1', discountMinor: 0, discountTaxMinor: 0 };
  it.each<[string, () => Order, ServerCapabilities | undefined, string]>([
    ['a store that does not declare returnLines', row1, { orderCreate: 14 }, 'finalize: a returned item needs a store whose connector declares the returnLines capability'],
    ['a part quantity', () => changed(row1(), { quantity: -1.5 }), capabilities, 'finalize: a returned item needs a whole quantity'],
    ['a negative price', () => changed(row1(), { unitPriceMinor: -1200 }), capabilities, 'finalize: a returned item cannot have a negative price'],
    ['a coupon in the sale', () => ({ ...row1(), coupons: [coupon] }), capabilities, 'finalize: a sale cannot hold both a returned item and a coupon'],
    ['a total below 0', () => sale([1, 1000], [-1, 1200]), capabilities, 'finalize: a sale with a returned item cannot total less than zero'],
    ['only a return', () => sale([-1, 1200]), capabilities, 'finalize: a sale with a returned item cannot total less than zero'],
  ])('%s', (_name, order, caps, message) => {
    expect(() => finalizeOrder(order(), { capabilities: caps })).toThrow(message);
  });
});

it('RLF2 the push form refuses a total below 0 as well, and takes an even exchange', () => {
  const push = (order: Order) => finalizeOrder(order, { capabilities, recordId: uuidv7(), forPush: true });
  expect(() => push(sale([1, 1000], [-1, 1200]))).toThrow('finalize: a sale with a returned item cannot total less than zero');
  expect(push(sale([1, 1200], [-1, 1200]))).toMatchObject({ totalMinor: 0, payments: [] });
});

describe('RLF4 one tax rate below 0 while the total is above it', () => {
  /** 100.00 sold at 20% and 50.00 returned at 10%. */
  const twoRates = () => {
    const rates: Record<string, string> = { '': '20.0000', reduced: '10.0000' };
    const builder = createOrderBuilder({ currency: 'EUR', allowReturnLines: true, taxContext: {
      pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false }, getTaxRatePpm: () => 0,
      getTaxRates: (taxClass) => [{ id: taxClass ? 2 : 1, code: taxClass ?? 'standard', label: taxClass ?? 'standard', rate: rates[taxClass ?? ''], priority: 1, compound: false, shipping: true }] } });
    builder.addLine({ productId: 'p', name: 'Coat', unitPrice: { amount: 10000, currency: 'EUR' }, quantity: 1 });
    builder.addLine({ productId: 'q', name: 'Book', unitPrice: { amount: 5000, currency: 'EUR' }, quantity: -1, taxClass: 'reduced' });
    builder.addPayment({ method: 'cash', amountMinor: 6500, tenderedMinor: 6500 });
    return builder.getSnapshot();
  };

  it('the order and the receipt, new and reprinted, show 20.00 at 20% and -5.00 at 10%', () => {
    const order = twoRates(), stored = finalizeOrder(order, { capabilities });
    expect(stored).toMatchObject({ totalMinor: 6500, taxMinor: 1500, subtotalMinor: 5000 });
    for (const receipt of [buildReceiptData(order, { storeName: 'Shop' }), buildReceiptDataFromPosOrder(stored, { storeName: 'Shop' })]) {
      expect(receipt.totals).toMatchObject({ totalMinor: 6500, taxMinor: 1500 });
      expect(receipt.totals.taxLines.map(({ ratePpm, amountMinor }) => [ratePpm, amountMinor]).sort((a, b) => b[0] - a[0])).toEqual([[200000, 2000], [100000, -500]]);
    }
  });
});

describe('RLF3 the receipt and the closing report of row 1', () => {
  let db: RxDatabase;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `returnline${uuidv7().replaceAll('-', '')}`, multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
    await db.addCollections({ register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  });
  afterEach(async () => { await db.remove(); });

  it('the receipt shows quantity -1, a positive unit price and a negative total, new and reprinted', () => {
    const order = row1();
    for (const receipt of [buildReceiptData(order, { storeName: 'Shop' }), buildReceiptDataFromPosOrder(finalizeOrder(order, { capabilities }), { storeName: 'Shop' })]) {
      expect(receipt.lineItems).toMatchObject([{ quantity: 2, unitPriceMinor: 1200, lineTotalMinor: 2400 }, { quantity: -1, unitPriceMinor: 1200, lineTotalMinor: -1200 }]);
      expect(receipt).toMatchObject({ totals: { subtotalMinor: 1200, discountMinor: 0, totalMinor: 1200 } });
      expect(receipt.totals.totalSavedMinor).toBeUndefined();
    }
  });

  it('the report counts what was paid: net sales 1200, no refund, cash up by 1200', async () => {
    const storeKey = 'store';
    await ensureRegister(db.register_sessions, 'web');
    const { id } = await openSession(db.register_sessions, { registerId: 'r', storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 12, day: 31 } });
    const order = { ...finalizeOrder(row1(), { registerId: 'r', cashierRef: '7', capabilities }), sessionId: id };
    const session = await closeSession(db.register_sessions, id, { counted: { cash: 11200 } });
    const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session, counted: 11200, otherTenders: {}, movements: [], orders: [order], drafts: [], currency: 'EUR', softwareVersion: '1' });
    expect(closure).toMatchObject({ period_sales_total_minor: 1200, period_refunds_total_minor: 0, till_expected: { cash: 11200 }, variance: { cash: 0 } });
  });
});
