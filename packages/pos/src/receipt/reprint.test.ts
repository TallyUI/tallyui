import { describe, expect, it } from 'vitest';
import type { StoreOrder, TaxRounding } from '@tallyui/core';
import { paymentMethodOf } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import type { CustomerSummary } from '../order/types';
import { extrasNotSent } from '../pos-order/extras-delivery';
import { finalizeOrder, withSentForm } from '../pos-order/finalize';
import { encodeEscPos } from '../print/escpos/encode';
import type { PosRefund } from '../refund/pos-refund';
import { buildReceiptData } from './build-receipt-data';
import { buildReceiptDataFromPosOrder, buildReceiptDataFromStoreOrder } from './reprint';
import type { ReceiptConfig, ReceiptData } from './types';

const config: ReceiptConfig = {
  storeName: 'Test Coffee Shop', storeAddress: '123 Main St', cashier: 'Bob', register: 'POS-1', registerName: 'Front till',
  taxLabels: { 100000: 'VAT 10%' },
};

function finalizedSale(pricesIncludeTax: boolean, orderCreate: 2 | 6 = 6) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax } });
  const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', sku: 'ESP-001', unitPrice: { amount: 450, currency: 'USD' }, quantity: 2 });
  builder.addLine({ productId: 'p2', name: 'Muffin', sku: 'MUF-001', unitPrice: { amount: 300, currency: 'USD' } });
  builder.applyLineDiscount(lineId, { type: 'fixed', value: 50, label: 'Regular' });
  builder.applyOrderDiscount({ type: 'percentage', value: 10, label: 'Staff' });
  builder.setCustomer({ id: 'c1', name: 'Alice' });
  builder.setNote('Extra hot');
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor + 37 });
  const order = builder.getSnapshot();
  let next = 0;
  const posOrder = finalizeOrder(order, {
    capabilities: { orderCreate }, now: new Date('2026-10-14T09:30:00.000Z'), newId: () => `id-${++next}`,
  });
  return { order, posOrder };
}

const withoutLabels = (receipt: ReceiptData) => receipt.totals.taxLines.map(({ label: _label, ...rest }) => rest);
const total = (rows: Array<{ amountMinor: number }>) => rows.reduce((sum, row) => sum + row.amountMinor, 0);

describe('reprint receipt data', () => {
  it('prints the stored billing name for a customer and a guest', () => {
    const { posOrder } = finalizedSale(false);
    const customer = { id: 'c1', name: 'Alice', billing: { firstName: 'Grace', lastName: 'Hopper' } };
    expect(buildReceiptDataFromPosOrder({ ...posOrder, customer }, config).header.customer).toBe('Grace Hopper');
    const guest = { billing: { firstName: 'Grace' } };
    expect(buildReceiptDataFromPosOrder({ ...posOrder, customer: guest }, config).header.customer).toBe('Grace');
  });

  it('marks a till reprint as awaiting the store only when requested', () => {
    const { posOrder } = finalizedSale(false);
    expect(buildReceiptDataFromPosOrder(posOrder, { ...config, awaitingStore: true }).awaitingStore).toBe(true);
    expect('awaitingStore' in buildReceiptDataFromPosOrder(posOrder, { ...config, awaitingStore: false })).toBe(false);
    expect('awaitingStore' in buildReceiptDataFromPosOrder(posOrder, config)).toBe(false);
  });

  it('T3: a sale whose tax IDs were never sent prints them the same on the first print and the reprint', () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Espresso', unitPrice: { amount: 450, currency: 'USD' } });
    builder.setCustomer({ id: 'c1', name: 'Alice', taxIds: [gb] });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 }, now: new Date(order.createdAt), newId: () => order.id });
    const stored = { ...posOrder, sentVersion: 11 as const };
    expect(extrasNotSent(stored).taxIds).toBe(true);
    const first = buildReceiptData(withSentForm(order, posOrder), { ...config, fiscal: { is_reprint: true, reprint_count: 1 } });
    const reprint = buildReceiptDataFromPosOrder(stored, config);
    expect(reprint.header).toStrictEqual(first.header);
    expect(first.header.customerTaxIds).toStrictEqual([{ ...gb, label: 'VAT No.' }]);
    const customerBlock = (receipt: ReceiptData) => {
      const bytes = encodeEscPos(receipt, { columns: 48, formatDate: () => 'D' });
      const text = String.fromCharCode(...bytes);
      const start = text.indexOf('Customer');
      const end = text.indexOf('---', start);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      return bytes.slice(start, end);
    };
    const block = customerBlock(first);
    expect(customerBlock(reprint)).toStrictEqual(block);
    expect(String.fromCharCode(...block)).toContain('VAT No.');
    expect(String.fromCharCode(...block)).toContain('GB123456789');
  });

  it('T3b: an uncleaned tax ID list prints as stored on the first print and the reprint', () => {
    const gb = { type: 'gb_vat ', value: ' GB123456789 ', country: 'gb', label: ' ' };
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Espresso', unitPrice: { amount: 450, currency: 'USD' } });
    builder.setCustomer({ id: 'c1', name: 'Alice', taxIds: [gb] });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 }, now: new Date(order.createdAt), newId: () => order.id });
    const first = buildReceiptData(withSentForm(order, posOrder), { ...config, fiscal: { is_reprint: true, reprint_count: 1 } });
    const reprint = buildReceiptDataFromPosOrder(posOrder, config);
    expect(reprint.header).toStrictEqual(first.header);
    expect(first.header.customerTaxIds).toStrictEqual([{ type: 'gb_vat', value: 'GB123456789', country: 'GB', label: 'VAT No.' }]);
  });

  const de = { type: 'eu_vat', value: 'DE123456789' };
  it.each<[string, CustomerSummary, string[] | undefined]>([
    ['not touched', { id: 'c1', name: 'Alice', taxIds: [de], taxIdSource: 'customer' }, ['DE123456789']],
    ['edited', { id: 'c1', name: 'Alice', taxIds: [{ ...de, value: 'DE9' }], taxIdSource: 'sale' }, ['DE9']],
    ['removed', { id: 'c1', name: 'Alice', taxIdSource: 'sale' }, undefined],
    ['a list that cannot be cleaned', { id: 'c1', name: 'Alice', taxIdSource: 'customer' }, undefined],
  ])('F1: tax ids %s print the same on the first print and the reprint', (_name, customer, values) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Espresso', unitPrice: { amount: 450, currency: 'USD' } });
    builder.setCustomer(customer);
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 12, customerTaxIdsCopied: true }, now: new Date(order.createdAt), newId: () => order.id });
    expect(posOrder.customer!.taxIdSource).toBe(customer.taxIdSource);
    expect(withSentForm(order, posOrder).customer).toStrictEqual(customer);
    const first = buildReceiptData(withSentForm(order, posOrder), { ...config, fiscal: { is_reprint: true, reprint_count: 1 } });
    const reprint = buildReceiptDataFromPosOrder(posOrder, config);
    expect(reprint.header).toStrictEqual(first.header);
    expect(first.header.customerTaxIds?.map(({ value }) => value)).toStrictEqual(values);
  });

  it.each([true, false])('V3P/V3PN: the reprint names the owed method only with its descriptor (%s)', (named) => {
    const { posOrder } = finalizedSale(false);
    const receipt = buildReceiptDataFromPosOrder({ ...posOrder, refundDueMinor: 400,
      payments: [{ id: 'reader-leg', method: 'external', methodId: 'reader', amountMinor: posOrder.totalMinor, paidBackMinor: 400, paidBackKind: 'terminal_refund_owed' }] },
    named ? { ...config, paymentMethods: [{ ...paymentMethodOf('external'), id: 'reader', title: 'Card' }] } : config);
    expect(receipt.paidBack).toStrictEqual([{ method: 'external', amountMinor: 400, kind: 'terminal_refund_owed', ...(named ? { methodTitle: 'Card' } : {}) }]);
    expect(receipt.refundDueMinor).toBe(400);
    expect(receipt.changeDueMinor).toBe(0);
  });

  it('V0: ordinary reprints do not acquire pay-back fields from the config', () => {
    const { posOrder } = finalizedSale(false);
    const original = buildReceiptDataFromPosOrder(posOrder, config);
    expect(original).not.toHaveProperty('paidBack');
    expect(buildReceiptDataFromPosOrder(posOrder, { ...config, paymentMethods: [paymentMethodOf('cash')] })).toStrictEqual(original);
  });
  it("software.name defaults to TallyUI and takes the host's name", () => {
    const { posOrder } = finalizedSale(false);
    expect(buildReceiptDataFromPosOrder(posOrder, config).software.name).toBe('TallyUI');
    expect(buildReceiptDataFromPosOrder(posOrder, { ...config, software: { name: 'WCPOS' } }).software.name).toBe('WCPOS');
  });

  it('reprints a stored refund-due and no change', () => {
    const { posOrder } = finalizedSale(false);
    const receipt = buildReceiptDataFromPosOrder({
      ...posOrder, refundDueMinor: 800, totalMinor: 4200, display: { ...posOrder.display!, totalMinor: 4200 },
      payments: [{ id: 'p1', storePaymentId: 'store-p1', method: 'external', amountMinor: 5000 }],
    }, config);
    expect(receipt.refundDueMinor).toBe(800);
    expect(receipt.changeDueMinor).toBe(0);
  });

  it('computes refund-due on reprint for a row without the stored value', () => {
    const { posOrder } = finalizedSale(false);
    const receipt = buildReceiptDataFromPosOrder({
      ...posOrder, totalMinor: 4200, display: { ...posOrder.display!, totalMinor: 4200 },
      payments: [{ id: 'p1', storePaymentId: 'store-p1', method: 'external', amountMinor: 5000 }],
    }, config);
    expect(receipt.refundDueMinor).toBe(800);
    expect(receipt.changeDueMinor).toBe(0);
  });

  it("leaves refundDueMinor out of an ordinary sale's reprint", () => {
    expect(buildReceiptDataFromPosOrder(finalizedSale(false).posOrder, config)).not.toHaveProperty('refundDueMinor');
  });

  it.each([[6, true], [7, false], [undefined, false]] as const)('marks a note not sent when it went at version %s: %s (ADR-083)', (sentVersion, notSent) => {
    const { posOrder } = finalizedSale(false);
    const footer = buildReceiptDataFromPosOrder({ ...posOrder, sentVersion }, config).footer;
    expect(footer).toStrictEqual({ note: 'Extra hot', ...(notSent ? { noteNotSent: true } : {}), barcode: posOrder.id });
  });

  it.each([false, true])('matches buildReceiptData for a finalized order, marked as a reprint (inclusive: %s)', (pricesIncludeTax) => {
    const { order, posOrder } = finalizedSale(pricesIncludeTax);
    expect(posOrder.display).toBeDefined();
    const original = buildReceiptData(order, config);
    const reprint = buildReceiptDataFromPosOrder(posOrder, config);

    expect({ ...reprint.totals, taxLines: withoutLabels(reprint) }).toEqual({ ...original.totals, taxLines: withoutLabels(original) });
    expect(reprint.fees).toEqual(original.fees);
    expect(reprint.shipping).toEqual(original.shipping);
    expect(reprint.orderDiscountMinor).toBe(original.orderDiscountMinor);
    expect(reprint.changeDueMinor).toBe(original.changeDueMinor);
    expect(reprint.changeDueMinor).toBe(37);
    expect(reprint.currency).toBe(original.currency);
    expect(reprint.lineItems).toHaveLength(original.lineItems.length);
    reprint.lineItems.forEach((line, index) => {
      const want = original.lineItems[index]!;
      expect({
        name: line.name, sku: line.sku, quantity: line.quantity, unitPriceMinor: line.unitPriceMinor,
        displayAmountMinor: line.displayAmountMinor, discounts: line.displayDiscounts.map((d) => d.amountMinor),
        lineTotalMinor: line.lineTotalMinor, discountMinor: line.discountMinor,
      }).toEqual({
        name: want.name, sku: want.sku, quantity: want.quantity, unitPriceMinor: want.unitPriceMinor,
        displayAmountMinor: want.displayAmountMinor, discounts: want.displayDiscounts.map((d) => d.amountMinor),
        lineTotalMinor: want.lineTotalMinor, discountMinor: want.discountMinor,
      });
    });
    expect(total(reprint.discounts)).toBe(total(original.discounts));
    expect(reprint.lineItems[0]!.displayDiscounts.map((d) => d.label)).toEqual(['Regular']);

    expect(reprint.fiscal).toStrictEqual({ document_type: 'sale', is_reprint: true, reprint_count: 1, qr_payload: '' });
    expect(reprint.header.orderNumber).toBe(posOrder.id);
    expect(reprint.footer).toStrictEqual({ note: 'Extra hot', barcode: posOrder.id });
    expect(reprint.header.date).toBe(posOrder.createdAt);
    expect(reprint.header).toMatchObject({ storeName: 'Test Coffee Shop', storeAddress: '123 Main St', cashier: 'Bob', register: 'POS-1', customer: 'Alice' });
    expect(reprint.register).toStrictEqual(original.register);
    expect(reprint.software).toStrictEqual(original.software);
    expect(reprint.schemaVersion).toBe(original.schemaVersion);
    expect(reprint.payments).toEqual(original.payments);
  });

  it.each([false, true])('matches buildReceiptData for a WooCommerce-rounded sale (inclusive: %s)', (pricesIncludeTax) => {
    for (const roundAtSubtotal of [false, true]) {
      const builder = createOrderBuilder({ currency: 'GBP', taxContext: {
        pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal }, getTaxRatePpm: () => 200000,
        getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: '20.0000', priority: 1, compound: false, shipping: true }],
      } });
      builder.addLine({ productId: '11', name: 'Tea', sku: 'TEA', unitPrice: { amount: 333, currency: 'GBP' }, quantity: 3 });
      builder.addLine({ productId: '12', name: 'Cake', sku: 'CAKE', unitPrice: { amount: 457, currency: 'GBP' } });
      builder.applyOrderDiscount({ type: 'percentage', value: 10, label: 'Staff' });
      builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
      const order = builder.getSnapshot();
      const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 } });
      expect(posOrder.lines.every((line) => line.netMicros !== undefined)).toBe(true);
      const original = buildReceiptData(order, config);
      expect(buildReceiptDataFromPosOrder(posOrder, config).lineItems.map((line) => line.lineTotalMinor), `roundAtSubtotal: ${roundAtSubtotal}`)
        .toEqual(original.lineItems.map((line) => line.lineTotalMinor));
    }
  });

  it('uses displayId as the order number once the store has one', () => {
    const { posOrder } = finalizedSale(false);
    const receipt = buildReceiptDataFromPosOrder({ ...posOrder, serverRefs: { orderId: '136', displayId: '136', totalMinor: posOrder.totalMinor } }, config);
    expect(receipt.header.orderNumber).toBe('136');
    expect(receipt.footer.barcode).toBe(posOrder.id);
  });

  it('an empty display id prints the order id', () => {
    const { posOrder: order } = finalizedSale(false);
    const serverRefs = { orderId: 's1', displayId: '', totalMinor: order.totalMinor };
    expect(buildReceiptDataFromPosOrder({ ...order, serverRefs }, config).header.orderNumber).toBe(order.id);
  });

  it('passes reprint_count from config.fiscal', () => {
    const { posOrder } = finalizedSale(false);
    expect(buildReceiptDataFromPosOrder(posOrder, { ...config, fiscal: { reprint_count: 3 } }).fiscal)
      .toStrictEqual({ document_type: 'sale', is_reprint: true, reprint_count: 3, qr_payload: '' });
    expect(buildReceiptDataFromStoreOrder(order136, { ...config, fiscal: { reprint_count: 2 } }).fiscal.reprint_count).toBe(2);
  });

  // orderCreate 2, not 1: this sale has discounts, which finalizeOrder refuses below version 2.
  it.each([false, true])('builds from a PosOrder finalized below order.create v3, without display (inclusive: %s)', (pricesIncludeTax) => {
    const { order, posOrder } = finalizedSale(pricesIncludeTax, 2);
    expect(posOrder.display).toBeUndefined();
    expect(posOrder.taxByRate).toBeUndefined();
    const receipt = buildReceiptDataFromPosOrder(posOrder, config);
    expect(receipt.lineItems.map((line) => line.displayAmountMinor)).toEqual([900, 300]);
    expect(receipt.lineItems.map((line) => line.displayDiscounts)).toEqual(posOrder.lines.map((line) =>
      line.discountMinor > 0 ? [{ label: 'Discount', amountMinor: line.discountMinor }] : []));
    expect(receipt.lineItems.map((line) => line.lineTotalMinor)).toEqual(posOrder.lines.map((line) => line.netMinor));
    expect(receipt.discounts).toEqual([]);
    expect(receipt.orderDiscountMinor).toBe(0);
    expect(receipt.fees).toEqual([]);
    expect(receipt.shipping).toEqual([]);
    expect(receipt.totals).toEqual({
      taxInclusive: pricesIncludeTax, subtotalMinor: 1200, discountMinor: posOrder.lines[0]!.discountMinor + posOrder.lines[1]!.discountMinor,
      taxLines: [{ label: 'VAT 10%', ratePpm: 100000, amountMinor: posOrder.taxMinor }],
      taxMinor: posOrder.taxMinor, totalMinor: posOrder.totalMinor,
    });
    const amounts = receipt.totals.taxLines.map((row) => row.amountMinor);
    expect(amounts).toEqual(buildReceiptData(order, config).totals.taxLines.map((row) => row.amountMinor));
    expect(amounts.length).toBeGreaterThan(0);
    expect(total(receipt.totals.taxLines)).toBe(posOrder.taxMinor);
  });

  it('builds charges from a PosOrder without display', () => {
    const { posOrder } = finalizedSale(false);
    const { display: _display, ...stored } = posOrder;
    const charge = { id: 'f1', name: 'Bag', amountMinor: 10, taxStatus: 'none' as const, taxLines: [], netMinor: 10, taxMicros: '0' };
    const receipt = buildReceiptDataFromPosOrder({ ...stored, fees: [charge], shipping: [{ ...charge, name: 'Courier', amountMinor: 500 }] }, config);
    expect(receipt.fees).toEqual([{ name: 'Bag', amountMinor: 10 }]);
    expect(receipt.shipping).toEqual([{ name: 'Courier', amountMinor: 500 }]);
  });
});

const plainConfig: ReceiptConfig = { storeName: 'S' };
const coupons = {
  configs: new Map([['ten', { discount_type: 'percent' as const, amount: '10', limit_usage_to_x_items: null,
    product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
  couponIds: new Map([['ten', '303']]), productCategories: new Map(), calcDiscountsSequentially: false,
};

function wooSale(pricesIncludeTax: boolean, roundAtSubtotal: boolean, withCoupon: boolean) {
  const builder = createOrderBuilder({ currency: 'GBP', taxContext: {
    pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal }, getTaxRatePpm: () => 200000,
    getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: '20.0000', priority: 1, compound: false, shipping: true }],
  }, couponContext: coupons as never });
  const a = builder.addLine({ productId: '11', name: 'Tea', sku: 'TEA', unitPrice: { amount: 333, currency: 'GBP' }, quantity: 3 });
  builder.addLine({ productId: '12', name: 'Cake', sku: 'CAKE', unitPrice: { amount: 457, currency: 'GBP' } });
  builder.applyLineDiscount(a, { type: 'fixed', value: 37, label: 'Dent' });
  builder.applyOrderDiscount({ type: 'percentage', value: 7, label: 'Staff' });
  if (withCoupon) builder.setCoupons(['ten']);
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor + 101 });
  return builder.getSnapshot();
}

// Lines B and C are priced in the other tax mode when `converted` (ADR-038 amendment). Fees and shipping need order.create v5.
function plainSale(pricesIncludeTax: boolean, rounding: TaxRounding | undefined, converted: boolean, charges: boolean) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 82500, pricesIncludeTax, ...(rounding ? { rounding } : {}) } });
  const other = converted ? { taxInclusive: !pricesIncludeTax } : {};
  const a = builder.addLine({ productId: 'p1', name: 'A', sku: 'A', unitPrice: { amount: 451, currency: 'USD' }, quantity: 3 });
  builder.addLine({ productId: 'p2', name: 'B', sku: 'B', unitPrice: { amount: 307, currency: 'USD', ...other }, quantity: 2 });
  builder.addLine({ productId: 'p3', name: 'C', sku: 'C', unitPrice: { amount: 999, currency: 'USD', ...other } });
  builder.applyLineDiscount(a, { type: 'fixed', value: 41, label: 'Dent' });
  builder.applyOrderDiscount({ type: 'percentage', value: 13, label: 'Staff' });
  if (charges) {
    builder.addFee({ name: 'Bag', amountMinor: 23 });
    builder.addShipping({ name: 'Courier', amountMinor: 650 });
  }
  builder.addPayment({ method: 'external', amountMinor: 500, reference: 'r1' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor - 500 });
  return builder.getSnapshot();
}

const lineFigures = (receipt: ReceiptData) => receipt.lineItems.map(({ lineTotalMinor, discountMinor, displayAmountMinor }) =>
  ({ lineTotalMinor, discountMinor, displayAmountMinor }));
const roundings: Array<TaxRounding | undefined> = [undefined, { granularity: 'per_line_items', mode: 'half_up' },
  { granularity: 'per_rate_group_items', mode: 'half_away_from_zero' }];
const modes = [false, true].flatMap((inc) => roundings.map((rounding) => [inc, rounding] as const));

describe('reprint receipt data with converted lines, tax labels and coupons', () => {
  it.each(modes.flatMap(([inc, rounding]) => [3, 6].flatMap((orderCreate) => [false, true].map((converted) =>
    [inc, rounding?.granularity ?? 'default', orderCreate, converted, rounding] as const))))(
    'matches buildReceiptData (inclusive: %s, rounding: %s, order.create v%s, converted: %s)', (inc, _name, orderCreate, converted, rounding) => {
      const order = plainSale(inc, rounding, converted, orderCreate >= 5);
      const posOrder = finalizeOrder(order, { capabilities: { orderCreate } });
      const original = buildReceiptData(order, plainConfig);
      const reprint = buildReceiptDataFromPosOrder(posOrder, plainConfig);
      expect(lineFigures(reprint)).toEqual(lineFigures(original));
      expect(reprint.totals).toEqual(original.totals);
      expect(reprint.totals.taxLines.map((row) => row.label)).toEqual(['Tax 8.25%']);
      // A stored order keeps the order discount only in the display mode, so with converted lines that is the row.
      expect(total(reprint.discounts)).toBe(converted ? posOrder.display!.orderDiscountMinor : total(original.discounts));
    },
  );

  it('carries the exclusive lines\' tax fraction into a converted line\'s share', () => {
    // A's tax is 8.25 (1.00 at 8.25 %); B's, inclusive, is 8.383. Their running sum rounds to 17, so B's share is 17 - 8 = 9,
    // where B's tax rounded on its own would be 8.
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 82500, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'A', sku: 'A', unitPrice: { amount: 100, currency: 'USD' } });
    builder.addLine({ productId: 'p2', name: 'B', sku: 'B', unitPrice: { amount: 110, currency: 'USD', taxInclusive: true } });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const original = buildReceiptData(order, plainConfig);
    const reprint = buildReceiptDataFromPosOrder(finalizeOrder(order, { capabilities: { orderCreate: 6 } }), plainConfig);
    expect(reprint.lineItems.map((line) => line.lineTotalMinor)).toEqual(original.lineItems.map((line) => line.lineTotalMinor));
    expect(reprint.lineItems.map((line) => line.lineTotalMinor)).toEqual([100, 110 - 9]);
    expect(reprint.totals).toEqual(original.totals);
  });

  it('labels the tax rows as buildReceiptData does without config.taxLabels', () => {
    const order = plainSale(false, undefined, false, false);
    const reprint = buildReceiptDataFromPosOrder(finalizeOrder(order, { capabilities: { orderCreate: 3 } }), plainConfig);
    expect(reprint.totals.taxLines.map((row) => row.label)).toEqual(['Tax 8.25%']);
    expect(reprint.totals.taxLines.map((row) => row.label)).toEqual(buildReceiptData(order, plainConfig).totals.taxLines.map((row) => row.label));
  });

  it.each([false, true])('lists the order discount, not the coupons, on a WooCommerce sale with a coupon (inclusive: %s)', (inc) => {
    for (const roundAtSubtotal of [false, true]) {
      const order = wooSale(inc, roundAtSubtotal, true);
      expect(order.coupons?.map((coupon) => coupon.code)).toEqual(['ten']);
      const original = buildReceiptData(order, plainConfig);
      const reprint = buildReceiptDataFromPosOrder(finalizeOrder(order, { capabilities: { orderCreate: 6 } }), plainConfig);
      expect(total(reprint.discounts), `roundAtSubtotal: ${roundAtSubtotal}`).toBe(total(original.discounts));
      expect(reprint.discounts.map((row) => row.label)).not.toContain('ten');
    }
  });

  it.each([false, true])('adds up the totals of a converted sale finalized below order.create v3 (inclusive: %s)', (inc) => {
    const order = plainSale(inc, undefined, true, false);
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 2 } });
    expect(posOrder.display).toBeUndefined();
    const { totals, fees, shipping, lineItems } = buildReceiptDataFromPosOrder(posOrder, plainConfig);
    expect(totals.subtotalMinor - totals.discountMinor + (inc ? 0 : total(totals.taxLines)) + total(fees) + total(shipping)).toBe(totals.totalMinor);
    const original = buildReceiptData(order, plainConfig);
    for (const index of [1, 2]) expect(lineItems[index]!.lineTotalMinor).toBe(original.lineItems[index]!.lineTotalMinor);
  });
});

// The WooCommerce connector's mapping of order 136 (WCPOS 1.10.20's recorded push response), written out by hand.
const order136: StoreOrder = {
  id: '136', reference: '136', clientOrderId: '3f7fa644-9d6d-40d5-800f-3eb18eea2203', status: 'completed',
  placedAt: '2026-10-06T04:54:03.000Z', currency: 'USD', pricesIncludeTax: false, customer: null,
  lines: [
    { id: '20', clientLineId: '0d652d8c-ce3b-40c4-b1cf-a747261b5eb8', productId: '80', variantId: '80', name: 'Espresso', sku: 'COF-ESP',
      quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 97, totalMinor: 900, taxMinor: 97 },
    { id: '21', clientLineId: '01828a6a-7161-4e54-b1e1-da83aa2f7774', productId: '86', variantId: '86', name: 'Croissant', sku: 'BAK-CRO',
      quantity: 1, subtotalMinor: 350, subtotalTaxMinor: 19, totalMinor: 350, taxMinor: 19 },
    { id: '22', clientLineId: '323bdf7b-0088-4bca-9a3b-b0a6dff9525c', productId: '96', variantId: '96', name: 'Tote Bag', sku: 'MER-TOT',
      quantity: 1, subtotalMinor: 1500, subtotalTaxMinor: 0, totalMinor: 1500, taxMinor: 0 },
    { id: '23', clientLineId: '53453090-ea72-4fe0-b546-f211df03a2d4', productId: '90', variantId: '90', name: 'Banana Bread', sku: 'BAK-BAN',
      quantity: 1, subtotalMinor: 425, subtotalTaxMinor: 0, totalMinor: 425, taxMinor: 0 },
  ],
  fees: [], shipping: [], coupons: [],
  taxLines: [
    { label: 'CA State', code: 'US-CA-CA STATE-1', ratePpm: 72500, amountMinor: 65 },
    { label: 'SF District', code: 'US-CA-SF DISTRICT-2', ratePpm: 13750, amountMinor: 12 },
    { label: 'Compound Test', code: 'US-CA-COMPOUND TEST-3', ratePpm: 20000, amountMinor: 20 },
    { label: 'CA Reduced', code: 'US-CA-CA REDUCED-1', ratePpm: 55000, amountMinor: 19 },
    { label: 'Zero', code: 'US-CA-ZERO-1', ratePpm: 0, amountMinor: 0 },
  ],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 116, totalMinor: 3291,
  payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 3291 }],
  refunds: [],
};

describe('refund parts on reprints', () => {
  const refund = (state: string): PosRefund => ({
    id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
    createdAt: order136.placedAt, updatedAt: order136.placedAt, status: 'applied', orderId: order136.id,
    result: {
      totalMinor: 600, byMethod: { card: 600 }, refunds: [{ id: 'r', paymentId: 'p', totalMinor: 600, state }],
      owed: [{ paymentId: 'p', methodId: 'card', totalMinor: 400 }],
    },
  });
  const named = { ...config, paymentMethods: [{ ...paymentMethodOf('external'), id: 'card', title: ' Card ' }] };
  const refundsOwed = [{ method: 'card', amountMinor: 400, methodTitle: 'Card' }];

  it('1, 11: omits both fields for no refunds, another store order or no store id', () => {
    const { posOrder } = finalizedSale(false);
    const till = { ...posOrder, serverRefs: { orderId: order136.id, totalMinor: posOrder.totalMinor } };
    const tillReceipt = buildReceiptDataFromPosOrder(till, config);
    const localReceipt = buildReceiptDataFromPosOrder(posOrder, config);
    const storeReceipt = buildReceiptDataFromStoreOrder(order136, config);
    for (const receipt of [tillReceipt, localReceipt]) {
      expect(receipt.changeDueMinor).toBe(37);
      expect(receipt.totals.totalMinor).toBe(1139);
      expect(receipt.payments).toStrictEqual([{
        method: 'cash', amountMinor: 1176, reference: undefined,
        tender: { paidMinor: 1139, tenderedMinor: 1176, changeMinor: 37 },
      }]);
    }
    expect(storeReceipt.changeDueMinor).toBe(0);
    expect(storeReceipt.totals.totalMinor).toBe(3291);
    expect(storeReceipt.payments).toStrictEqual([{ method: 'cash', amountMinor: 3291 }]);
    for (const receipt of [tillReceipt, localReceipt, storeReceipt]) {
      expect(receipt).not.toHaveProperty('refundsOwed');
      expect(receipt).not.toHaveProperty('refundsUnconfirmedMinor');
    }
    for (const refunds of [[], [{ ...refund('pending'), orderId: posOrder.id }]]) {
      expect(buildReceiptDataFromPosOrder(till, { ...config, refunds })).toStrictEqual(tillReceipt);
      expect(buildReceiptDataFromPosOrder(posOrder, { ...config, refunds })).toStrictEqual(localReceipt);
      expect(buildReceiptDataFromStoreOrder(order136, { ...config, refunds })).toStrictEqual(storeReceipt);
    }
  });

  it.each([2, 9, 13])('row %i adds only the refund information to a till reprint', (row) => {
    const { posOrder } = finalizedSale(false);
    const till = { ...posOrder, serverRefs: { orderId: order136.id, totalMinor: posOrder.totalMinor } };
    if (row === 13) till.payments = [{ id: 'reader', method: 'external', amountMinor: till.totalMinor,
      paidBackKind: 'terminal_refund_owed', paidBackMinor: 150 }];
    const original = buildReceiptDataFromPosOrder(till, named);
    if (row === 13) expect(original.paidBack).toMatchObject([{ kind: 'terminal_refund_owed', amountMinor: 150 }]);
    const receipt = buildReceiptDataFromPosOrder(till, { ...named, refunds: [refund(row === 9 ? 'pending' : 'succeeded')] });
    expect(receipt).toStrictEqual({ ...original, refundsOwed, ...(row === 9 ? { refundsUnconfirmedMinor: 600 } : {}) });
  });

  it('2: adds only the owed part to a store reprint, omitting a blank title', () => {
    const refunds = [refund('succeeded')];
    const original = buildReceiptDataFromStoreOrder(order136, named);
    expect(buildReceiptDataFromStoreOrder(order136, { ...named, refunds })).toStrictEqual({ ...original, refundsOwed });
    const paymentMethods = [{ ...named.paymentMethods[0]!, title: '  ' }];
    expect(buildReceiptDataFromStoreOrder(order136, { ...config, refunds, paymentMethods }).refundsOwed)
      .toStrictEqual([{ method: 'card', amountMinor: 400 }]);
  });
});

describe('reprint receipt data from a StoreOrder', () => {
  it.each([
    ['T1', { method: 'delivery', title: 'Cash on delivery', kind: 'cash', printTitle: true }, 'Cash on delivery'],
    ['T3', { method: 'delivery', kind: 'cash' }, 'cash'],
    ['T4', { method: 'notes', title: 'Cash', kind: 'cash' }, 'cash'],
    ['T5', { method: 'reader', title: 'Card', kind: 'external' }, 'external'],
    ['T6', { method: 'transfer', title: 'Direct bank transfer' }, 'Direct bank transfer'],
    ['T3 with printTitle but no title', { method: 'delivery', kind: 'cash', printTitle: true }, 'cash'],
  ] as const)('Cod title %s prints the expected payment method', (_, payment, method) => {
    const order = { ...order136, payments: [{ ...payment, amountMinor: 3291 }] };
    expect(buildReceiptDataFromStoreOrder(order, config).payments).toStrictEqual([{ method, amountMinor: 3291 }]);
  });

  it('prints the store billing name or the shipping name for a guest without billing', () => {
    const address = { firstName: 'Grace', lastName: 'Hopper' };
    const order = { ...order136, customer: { id: 'c1', name: 'Alice' }, billingAddress: address };
    expect(buildReceiptDataFromStoreOrder(order, config).header.customer).toBe('Grace Hopper');
    const guest = { ...order136, customer: null, shippingAddress: address };
    expect(buildReceiptDataFromStoreOrder(guest, config).header.customer).toBe('Grace Hopper');
  });

  it('includes labelled customer tax IDs in the header only when recorded', () => {
    const gb = { type: 'gb_vat', value: 'GB123456789', country: 'GB' };
    const customer = { id: 'c1', name: 'Alice' };
    const order: StoreOrder = { ...order136, customer: { ...customer, taxIds: [gb] } };
    expect(buildReceiptDataFromStoreOrder(order, config).header.customerTaxIds).toStrictEqual([{ ...gb, label: 'VAT No.' }]);
    expect(buildReceiptDataFromStoreOrder({ ...order136, customer }, config).header).not.toHaveProperty('customerTaxIds');
  });

  it('marks a store-order reprint as awaiting the store only when requested', () => {
    expect(buildReceiptDataFromStoreOrder(order136, { ...config, awaitingStore: true }).awaitingStore).toBe(true);
    expect('awaitingStore' in buildReceiptDataFromStoreOrder(order136, { ...config, awaitingStore: false })).toBe(false);
    expect('awaitingStore' in buildReceiptDataFromStoreOrder(order136, config)).toBe(false);
  });

  it('builds from a StoreOrder, exclusive', () => {
    const receipt = buildReceiptDataFromStoreOrder(order136, config);
    expect(receipt.header).toStrictEqual({
      storeName: 'Test Coffee Shop', storeAddress: '123 Main St', cashier: 'Bob', register: 'POS-1',
      orderNumber: '136', date: '2026-10-06T04:54:03.000Z',
    });
    expect(receipt.footer).toStrictEqual({ barcode: '136' });
    expect(receipt.currency).toBe('USD');
    expect(receipt.lineItems[0]).toStrictEqual({
      name: 'Espresso', sku: 'COF-ESP', quantity: 3, unitPriceMinor: 300, lineTotalMinor: 900, displayAmountMinor: 900, displayDiscounts: [],
    });
    expect(receipt.lineItems.map((line) => line.displayAmountMinor)).toEqual([900, 350, 1500, 425]);
    expect(receipt.discounts).toEqual([]);
    expect(receipt.fees).toEqual([]);
    expect(receipt.shipping).toEqual([]);
    expect(receipt.orderDiscountMinor).toBe(0);
    expect(receipt.totals).toStrictEqual({
      taxInclusive: false, subtotalMinor: 3175, discountMinor: 0, taxLines: order136.taxLines, taxMinor: 116, totalMinor: 3291,
    });
    const { totals } = receipt;
    expect(totals.subtotalMinor - totals.discountMinor + total(receipt.fees) + total(receipt.shipping) + total(totals.taxLines))
      .toBe(totals.totalMinor);
    expect(receipt.payments).toStrictEqual([{ method: 'cash', amountMinor: 3291 }]);
    expect(receipt.changeDueMinor).toBe(0);
    expect(receipt.fiscal).toStrictEqual({ document_type: 'sale', is_reprint: true, reprint_count: 1, qr_payload: '' });
    expect(receipt.register).toStrictEqual({ id: 'POS-1', name: 'Front till' });
  });

  it('builds from a StoreOrder, inclusive', () => {
    const order: StoreOrder = {
      ...order136,
      pricesIncludeTax: true,
      customer: { id: '5', email: 'ada@example.com' },
      lines: [
        { ...order136.lines[0]!, subtotalMinor: 900, subtotalTaxMinor: 90, totalMinor: 800, taxMinor: 80 },
        { id: '24', name: 'Gift', quantity: 0, subtotalMinor: 0, subtotalTaxMinor: 0, totalMinor: 0, taxMinor: 0 },
      ],
      coupons: [{ code: 'save5', discountMinor: 100, discountTaxMinor: 10 }],
      fees: [{ name: 'Loyalty', totalMinor: -100, taxMinor: 0 }],
      shipping: [{ name: 'Delivery', totalMinor: 400, taxMinor: 40 }],
      taxLines: [{ label: 'VAT', ratePpm: 100000, amountMinor: 120 }],
      discountMinor: 100, discountTaxMinor: 10, taxMinor: 120, totalMinor: 1220,
      payments: [{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 1220 }, { method: 'bacs', title: 'Bank', amountMinor: 0 },
        { method: 'cod', amountMinor: 0 }],
    };
    const receipt = buildReceiptDataFromStoreOrder(order, config);
    expect(receipt.header.customer).toBe('ada@example.com');
    expect(receipt.lineItems).toStrictEqual([
      { name: 'Espresso', sku: 'COF-ESP', quantity: 3, unitPriceMinor: 330, lineTotalMinor: 880, discountMinor: 110,
        displayAmountMinor: 990, displayDiscounts: [{ label: 'Discount', amountMinor: 110 }] },
      { name: 'Gift', sku: '', quantity: 0, unitPriceMinor: 0, lineTotalMinor: 0, displayAmountMinor: 0, displayDiscounts: [] },
    ]);
    expect(receipt.discounts).toStrictEqual([{ label: 'save5', amountMinor: 110 }]);
    expect(receipt.fees).toStrictEqual([{ name: 'Loyalty', amountMinor: -100 }]);
    expect(receipt.shipping).toStrictEqual([{ name: 'Delivery', amountMinor: 440 }]);
    expect(receipt.orderDiscountMinor).toBe(0);
    expect(receipt.totals).toStrictEqual({
      taxInclusive: true, subtotalMinor: 990, discountMinor: 110, taxLines: [{ label: 'VAT', ratePpm: 100000, amountMinor: 120 }],
      taxMinor: 120, totalMinor: 1220,
    });
    const { totals } = receipt;
    expect(totals.subtotalMinor - totals.discountMinor + total(receipt.fees) + total(receipt.shipping)).toBe(totals.totalMinor);
    expect(receipt.payments).toStrictEqual([
      { method: 'external', amountMinor: 1220 }, { method: 'Bank', amountMinor: 0 }, { method: 'cod', amountMinor: 0 },
    ]);
    expect(receipt.changeDueMinor).toBe(0);
    expect(receipt.fiscal).toMatchObject({ is_reprint: true, reprint_count: 1 });
  });
});

describe('reprinting returned store orders as sold', () => {
  const vat = { code: 'ES', ratePpm: 210000 };
  const row = { ...vat, label: 'IVA', amountMinor: 0 };
  const returned = {
    id: '1', name: 'Coffee', quantity: 2, returnedQuantity: 2,
    subtotalMinor: 0, subtotalTaxMinor: 0, totalMinor: 0, taxMinor: 0,
    soldTotalMinor: 413, soldTaxMinor: 87, taxLines: [{ ...vat, amountMinor: 87 }],
  };
  const full: StoreOrder = {
    ...order136, currency: 'EUR', status: 'refunded', pricesIncludeTax: true, lines: [returned],
    taxLines: [row], taxMinor: 0, totalMinor: 0, payments: [{ method: 'cash', amountMinor: 500 }],
    refunds: [{ id: 'refund', amountMinor: 500 }],
  };
  const partialLine = {
    ...returned, quantity: 3, returnedQuantity: 1, subtotalMinor: 827, subtotalTaxMinor: 173, totalMinor: 827, taxMinor: 173,
    soldTotalMinor: 1240, soldTaxMinor: 260, taxLines: [{ ...vat, amountMinor: 260 }],
  };
  const partial: StoreOrder = {
    ...full, lines: [partialLine], taxLines: [{ ...row, amountMinor: 173 }], taxMinor: 173, totalMinor: 1000,
    payments: [{ method: 'cash', amountMinor: 1500 }],
  };

  it('P1 prints two units at 2.50 and the full cash sale after a refund', () => {
    const receipt = buildReceiptDataFromStoreOrder(full, config);
    expect(receipt.lineItems).toStrictEqual([{
      name: 'Coffee', sku: '', quantity: 2, unitPriceMinor: 250, lineTotalMinor: 500, displayAmountMinor: 500, displayDiscounts: [],
    }]);
    expect(receipt.totals).toStrictEqual({
      taxInclusive: true, subtotalMinor: 500, discountMinor: 0, taxMinor: 87, taxLines: [{ ...row, amountMinor: 87 }], totalMinor: 500,
    });
    expect(receipt.discounts).toStrictEqual([]);
    expect(receipt.orderDiscountMinor).toBe(0);
    expect(receipt.payments).toStrictEqual([{ method: 'cash', amountMinor: 500 }]);
  });

  it('P2 prints the net line when prices exclude tax', () => {
    const receipt = buildReceiptDataFromStoreOrder({ ...full, pricesIncludeTax: false }, config);
    expect(receipt.lineItems[0]!.lineTotalMinor).toBe(413);
    expect(receipt.totals.totalMinor).toBe(500);
  });

  it('P3 uses the sold quantity and amount after a partial return', () => {
    expect(buildReceiptDataFromStoreOrder(partial, config).lineItems[0]!.unitPriceMinor).toBe(500);
  });

  const discounted = {
    id: '2', name: 'Tea', quantity: 1, subtotalMinor: 1000, subtotalTaxMinor: 210,
    totalMinor: 900, taxMinor: 189, soldTotalMinor: 900, soldTaxMinor: 189, taxLines: [{ ...vat, amountMinor: 189 }],
  };
  const shipping = [{ name: 'Delivery', totalMinor: 500, taxMinor: 105, taxLines: [{ ...vat, amountMinor: 105 }] }];
  const reduced = { code: 'Low', ratePpm: 100000, amountMinor: 100 };
  const orders: StoreOrder[] = [
    full, partial,
    { ...full, lines: [returned, discounted], discountMinor: 100, discountTaxMinor: 21, totalMinor: 1089, taxMinor: 189,
      taxLines: [{ ...row, amountMinor: 189 }], payments: [{ method: 'cash', amountMinor: 1589 }] },
    { ...partial, lines: [{ ...partialLine, subtotalMinor: 900, subtotalTaxMinor: 189 }], discountMinor: 73, discountTaxMinor: 16,
      coupons: [{ code: 'SAVE', discountMinor: 73, discountTaxMinor: 16 }] },
    { ...full, shipping, fees: [{ name: 'Bag', totalMinor: 100, taxMinor: 21, taxLines: [{ ...vat, amountMinor: 21 }] }],
      cashRoundingMinor: -2, totalMinor: 724, taxMinor: 126, taxLines: [{ ...row, amountMinor: 126 }],
      payments: [{ method: 'cash', amountMinor: 1224 }] },
    { ...full, shipping, lines: [returned, { ...discounted, subtotalTaxMinor: 100, totalMinor: 1000, taxMinor: 100,
      soldTotalMinor: 1000, soldTaxMinor: 100, taxLines: [reduced] }], taxMinor: 205, totalMinor: 1705,
      taxLines: [{ ...reduced, label: 'Reduced' }, { ...row, amountMinor: 105 }], payments: [{ method: 'cash', amountMinor: 2205 }] },
  ];

  const b5: StoreOrder = {
    ...full, pricesIncludeTax: false, totalMinor: 10781, taxMinor: 1715,
    payments: [{ method: 'cash', amountMinor: 1280 }, { method: 'card', amountMinor: 10000 }],
    lines: [
      returned,
      { id: '2', name: 'Tea', quantity: 1, subtotalMinor: 1720, totalMinor: 1720, soldTotalMinor: 1720,
        subtotalTaxMinor: 172, taxMinor: 172, soldTaxMinor: 172, taxLines: [{ ...reduced, amountMinor: 172 }] },
      { id: '3', name: 'Coffee maker', quantity: 1, subtotalMinor: 7346, totalMinor: 7346, soldTotalMinor: 7346,
        subtotalTaxMinor: 1543, taxMinor: 1543, soldTaxMinor: 1543, taxLines: [{ ...vat, amountMinor: 1543 }] },
    ],
    taxLines: [{ ...reduced, label: 'Reduced', amountMinor: 172 }, { ...row, amountMinor: 1543 }],
  };

  it.each([...orders, b5])('P4 all printed rows add up to the payments (#%#)', (order) => {
    for (const pricesIncludeTax of order === b5 ? [false] : [true, false]) {
      const { totals, lineItems, fees, shipping, rounding } = buildReceiptDataFromStoreOrder({ ...order, pricesIncludeTax }, config);
      for (const line of lineItems) expect(line.displayAmountMinor - total(line.displayDiscounts)).toBe(line.lineTotalMinor);
      expect(totals.subtotalMinor).toBe(lineItems.reduce((sum, line) => sum + line.displayAmountMinor, 0));
      expect(totals.discountMinor).toBe(lineItems.reduce((sum, line) => sum + total(line.displayDiscounts), 0));
      expect(totals.subtotalMinor - totals.discountMinor + total(fees) + total(shipping) + (rounding?.amountMinor ?? 0)
        + (pricesIncludeTax ? 0 : totals.taxMinor)).toBe(totals.totalMinor);
      expect(totals.totalMinor).toBe(total(order.payments));
    }
  });

  it('P5 ignores sold figures without a return', () => {
    const lines = order136.lines.map((line) => ({ ...line, soldTotalMinor: line.totalMinor, soldTaxMinor: line.taxMinor }));
    expect(buildReceiptDataFromStoreOrder({ ...order136, lines }, config)).toStrictEqual(buildReceiptDataFromStoreOrder(order136, config));
  });
});

describe('cash rounding on reprint (ADR-094)', () => {
  it("S1: a store order's cashRoundingMinor reprints as its Rounding row (#1527)", () => {
    const exclusive = buildReceiptDataFromStoreOrder({ ...order136, cashRoundingMinor: -1, totalMinor: 3290,
      payments: [{ ...order136.payments[0]!, amountMinor: 3290 }] }, config);
    expect(exclusive.rounding).toEqual({ name: 'Rounding', amountMinor: -1 });
    expect(exclusive.totals.totalMinor).toBe(3290);
    expect(exclusive.lineItems.reduce((sum, line) => sum + line.lineTotalMinor, 0) + total(exclusive.fees)
      + total(exclusive.shipping) + exclusive.totals.taxMinor + exclusive.rounding!.amountMinor).toBe(exclusive.totals.totalMinor);

    const inclusive = buildReceiptDataFromStoreOrder({ ...order136, pricesIncludeTax: true,
      lines: [{ ...order136.lines[0]!, subtotalMinor: 900, subtotalTaxMinor: 90, totalMinor: 800, taxMinor: 80 }],
      coupons: [{ code: 'save5', discountMinor: 100, discountTaxMinor: 10 }],
      fees: [{ name: 'Loyalty', totalMinor: -100, taxMinor: 0 }], shipping: [{ name: 'Delivery', totalMinor: 400, taxMinor: 40 }],
      taxLines: [{ label: 'VAT', ratePpm: 100000, amountMinor: 120 }], discountMinor: 100, discountTaxMinor: 10, taxMinor: 120,
      cashRoundingMinor: 2, totalMinor: 1222, payments: [{ ...order136.payments[0]!, amountMinor: 1222 }],
    }, config);
    expect(inclusive.rounding).toEqual({ name: 'Rounding', amountMinor: 2 });
    expect(inclusive.lineItems.reduce((sum, line) => sum + line.lineTotalMinor, 0) + total(inclusive.fees)
      + total(inclusive.shipping) + inclusive.rounding!.amountMinor).toBe(inclusive.totals.totalMinor);

    expect(buildReceiptDataFromStoreOrder({ ...order136, cashRoundingMinor: 0 }, config)).not.toHaveProperty('rounding');
    expect(buildReceiptDataFromStoreOrder(order136, config)).not.toHaveProperty('rounding');
  });

  /** A 1.02 sale settled in cash at 1.00: one cash leg with its -2 entry, as cash-roundings.test.ts builds one. */
  function cashSale(entry?: { minor: number }) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 102, currency: 'EUR' } });
    const amountMinor = 102 + (entry?.minor ?? 0);
    builder.addPayment({ method: 'cash', amountMinor, tenderedMinor: amountMinor, changeMinor: 0 }, entry);
    return finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
  }

  it('a reprinted cash-rounded sale keeps its Rounding row', () => {
    const posOrder = cashSale({ minor: -2 });
    expect(posOrder).toMatchObject({ totalMinor: 100, cashRoundings: [{ paymentId: posOrder.payments[0].id, minor: -2 }] });
    const receipt = buildReceiptDataFromPosOrder(posOrder, config);
    expect(receipt.rounding).toEqual({ name: 'Rounding', amountMinor: -2 });
    const lines = total(receipt.lineItems.map((line) => ({ amountMinor: line.lineTotalMinor })));
    expect(lines + total(receipt.fees) + total(receipt.shipping) + receipt.rounding!.amountMinor).toBe(receipt.totals.totalMinor);
  });

  it("an unrounded sale's reprint has no rounding key", () => {
    expect(buildReceiptDataFromPosOrder(cashSale(), config)).not.toHaveProperty('rounding');
  });
});

describe('tax exemption on reprints', () => {
  it('R4 marks a reprint from an exempt finalized till order', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } }); // 1 × €10
    builder.setTaxExempt(true);
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor }); // 1000 net + 0 tax
    const stored = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, taxExempt: true } });
    expect(buildReceiptDataFromPosOrder(stored, config).totals.taxExempt).toBe(true);
  });

  it('R4b marks a reprint from an exempt finalized till order without display figures', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.setTaxExempt(true);
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const stored = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, taxExempt: true } });
    const { display: _display, ...noDisplay } = stored;
    const { totals } = buildReceiptDataFromPosOrder(noDisplay, config);
    expect(totals.taxExempt).toBe(true);
    expect(totals.taxMinor).toBe(0);
  });

  it('G3 leaves the exemption key off a finalized till order with charged tax despite its flag', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 190000 } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } }); // 1 × €10
    builder.addPayment({ method: 'cash', amountMinor: 1190 }); // 1000 net + 190 tax
    const stored = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, taxExempt: true } });
    const { totals } = buildReceiptDataFromPosOrder({ ...stored, taxExempt: true as const }, config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.taxMinor).toBe(190); // 1000 × 19% = 190
  });

  // One €10 item, no discounts or charges: 1000 net + (1000 × 0%) = 1000 paid.
  const storeOrder: StoreOrder = {
    id: '1', reference: '1', status: 'completed', placedAt: order136.placedAt, currency: 'EUR', pricesIncludeTax: false, customer: null,
    lines: [{ id: '1', name: 'Item', quantity: 1, subtotalMinor: 1000, subtotalTaxMinor: 0, totalMinor: 1000, taxMinor: 0 }],
    fees: [], shipping: [], coupons: [], refunds: [], taxLines: [], discountMinor: 0, discountTaxMinor: 0,
    taxExempt: true, taxMinor: 0, totalMinor: 1000, payments: [{ method: 'cash', amountMinor: 1000 }],
  };

  it('R5 marks a reprint from an exempt store order with zero tax', () => {
    expect(buildReceiptDataFromStoreOrder(storeOrder, config).totals.taxExempt).toBe(true);
  });

  it('R6 keeps charged tax on a store reprint even when the order says exempt', () => {
    // 1000 × 19% = 190 charged tax; 1000 + 190 = 1190 paid.
    const taxLines = [{ label: 'VAT', ratePpm: 190000, amountMinor: 190 }];
    const { totals } = buildReceiptDataFromStoreOrder({ ...storeOrder, taxLines, taxMinor: 190, totalMinor: 1190,
      lines: [{ ...storeOrder.lines[0], subtotalTaxMinor: 190, taxMinor: 190 }], payments: [{ method: 'cash', amountMinor: 1190 }] }, config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.taxLines).toEqual(taxLines);
  });

  it('R6b keeps non-zero store tax rows even when they cancel out on an exempt order', () => {
    const taxLines = [
      { label: 'VAT', ratePpm: 190000, amountMinor: 10 },
      { label: 'VAT', ratePpm: 70000, amountMinor: -10 },
    ];
    const { totals } = buildReceiptDataFromStoreOrder({ ...storeOrder, taxLines, taxMinor: 0 }, config);
    expect('taxExempt' in totals).toBe(false);
    expect(totals.taxLines).toEqual(taxLines);
  });
});

it('RP-G2: the PosOrder reprint names a non-cash, non-external leg from config.paymentMethods', () => {
  const { posOrder } = finalizedSale(false);
  const gift = { ...paymentMethodOf('external'), id: 'gift', title: ' Gift card ' };
  const order = { ...posOrder, payments: [
    { id: 'a', method: 'card', amountMinor: 500 },
    { id: 'b', method: 'voucher', methodId: 'gift', amountMinor: posOrder.totalMinor - 500 },
  ] as unknown as typeof posOrder.payments }; // host data can carry methods other than the wire kinds
  const receipt = buildReceiptDataFromPosOrder(order, { ...config, paymentMethods: [gift] });
  expect(receipt.payments[1]).toMatchObject({ method: 'voucher', methodTitle: 'Gift card' });
  expect('methodTitle' in receipt.payments[0]).toBe(false);
});

it('#2055: both reprint builders carry cashierKind till, and no cashierKind key for a staff cashier', () => {
  const { posOrder } = finalizedSale(false);
  const till = { ...config, cashier: 'Front till', cashierKind: 'till' as const };
  expect(buildReceiptDataFromPosOrder(posOrder, till).header.cashierKind).toBe('till');
  expect(buildReceiptDataFromStoreOrder(order136, till).header.cashierKind).toBe('till');
  for (const staff of [config, { ...config, cashierKind: 'staff' as const }]) {
    expect('cashierKind' in buildReceiptDataFromPosOrder(posOrder, staff).header).toBe(false);
    expect('cashierKind' in buildReceiptDataFromStoreOrder(order136, staff).header).toBe(false);
  }
});
