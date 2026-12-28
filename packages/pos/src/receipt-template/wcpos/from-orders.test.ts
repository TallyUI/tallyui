import { describe, expect, it } from 'vitest';
import { minorUnitDigits, type StoreOrder, type TaxRounding } from '@tallyui/core';
import { couponPricingBasis, createOrderBuilder } from '../../order/order-builder';
import type { Order } from '../../order/types';
import { finalizeOrder, withSentForm } from '../../pos-order/finalize';
import type { PosOrder } from '../../pos-order/types';
import { buildReceiptData } from '../../receipt/build-receipt-data';
import { buildReceiptDataFromPosOrder, buildReceiptDataFromStoreOrder } from '../../receipt/reprint';
import type { ReceiptConfig, ReceiptData } from '../../receipt/types';
import { roundMicrosToMinor } from '../../tax/exact';
import { wcposReceiptData } from './build';
import { wcposReceiptContext } from './context';
import { formatWcposReceiptData } from './format';
import { wcposSourceFromPosOrder, wcposSourceFromSentOrder, wcposSourceFromStoreOrder } from './from-orders';
import type { WcposReceiptSource } from './types';

const plain: ReceiptConfig = { storeName: 'S' };
const at = new Date('2026-11-01T10:00:00.000Z');
const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

function wcpos(source: WcposReceiptSource, config: ReceiptConfig = plain) {
  const { store, options } = wcposReceiptContext(config, { pricesIncludeTax: source.pricesIncludeTax }, () => at);
  return formatWcposReceiptData(wcposReceiptData(source, store, options));
}
type View = ReturnType<typeof wcpos>;
/** The totals the receipt prints, display side; `total` is the grand total (`total_incl`). */
const figures = ({ totals: t }: View) => ({
  total: t.total_incl, subtotal: t.subtotal, tax_total: t.tax_total, discount_total: t.discount_total,
  paid_total: t.paid_total, change_total: t.change_total,
});
function oracle(receipt: ReceiptData) {
  const major = (minor: number) => Math.round(minor) / 10 ** minorUnitDigits(receipt.currency);
  return {
    total: major(receipt.totals.totalMinor), subtotal: major(receipt.totals.subtotalMinor), tax_total: major(receipt.totals.taxMinor),
    discount_total: major(receipt.totals.discountMinor), paid_total: major(sum(receipt.payments.map((p) => p.tender?.paidMinor ?? p.amountMinor))),
    change_total: major(receipt.changeDueMinor),
  };
}

const finalize = (order: Order, orderCreate = 6) => finalizeOrder(order, { capabilities: { orderCreate } });
/** Both till lanes against TallyUI's own receipt for the same sale; returns the stored order and both views. */
function expectOracle(order: Order,config: ReceiptConfig = plain, orderCreate = 6) {
  const posOrder = finalize(order, orderCreate);
  const sent = wcpos(wcposSourceFromSentOrder(order, config), config);
  const pos = wcpos(wcposSourceFromPosOrder(posOrder, config), config);
  expect(figures(sent), 'SentOrder').toEqual(oracle(buildReceiptData(order, config)));
  expect(figures(pos), 'PosOrder').toEqual(oracle(buildReceiptDataFromPosOrder(posOrder, config)));
  return { posOrder, sent, pos };
}

// Line A carries two rates; the fee and shipping take the class rate, which has its own code.
function twoRateSale(pricesIncludeTax: boolean, rounding?: TaxRounding, shared = false) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: {
    getTaxRatePpm: () => 82500, getTaxRateCode: () => 'STD', pricesIncludeTax, ...(rounding ? { rounding } : {}),
  } });
  const a = builder.addLine({ productId: 'p1', name: 'A', sku: 'A', unitPrice: { amount: 451, currency: 'USD' }, quantity: 3,
    taxRates: [{ code: 'STATE', ratePpm: 62500 }, { code: 'CITY', ratePpm: 20000 }] });
  builder.addLine({ productId: 'p2', name: 'B', sku: 'B', unitPrice: { amount: 307, currency: 'USD' }, quantity: 2,
    taxRates: [{ code: shared ? 'STATE' : 'COUNTY', ratePpm: shared ? 40000 : 62500 }] });
  builder.applyLineDiscount(a, { type: 'fixed', value: 41, label: 'Dent' });
  builder.applyOrderDiscount({ type: 'percentage', value: 13, label: 'Staff' });
  builder.addFee({ name: 'Bag', amountMinor: 23 });
  builder.addShipping({ name: 'Courier', amountMinor: 650 });
  builder.addPayment({ method: 'external', amountMinor: 500, reference: 'r1' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor - 500 + 37 });
  return builder.getSnapshot();
}

// The reprint tests' WooCommerce sale; `converted` adds a line priced in the other tax mode.
function wooSale(pricesIncludeTax: boolean, roundAtSubtotal: boolean, converted = false) {
  const builder = createOrderBuilder({ currency: 'GBP', taxContext: {
    pricesIncludeTax, rounding: { granularity: 'woocommerce', roundAtSubtotal }, getTaxRatePpm: () => 200000,
    getTaxRates: () => [{ id: 1, code: 'VAT', label: 'VAT', rate: '20.0000', priority: 1, compound: false, shipping: true }],
  } });
  const a = builder.addLine({ productId: '11', name: 'Tea', sku: 'TEA', unitPrice: { amount: 333, currency: 'GBP' }, quantity: 3 });
  builder.addLine({ productId: '12', name: 'Cake', sku: 'CAKE', unitPrice: { amount: 457, currency: 'GBP' } });
  if (converted) {
    builder.addLine({ productId: '13', name: 'Jam', sku: 'JAM', unitPrice: { amount: 611, currency: 'GBP', taxInclusive: !pricesIncludeTax } });
  }
  builder.applyLineDiscount(a, { type: 'fixed', value: 37, label: 'Dent' });
  builder.applyOrderDiscount({ type: 'percentage', value: 7, label: 'Staff' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor + 101 });
  return builder.getSnapshot();
}

// The reprint tests' converted sale: lines B and C are priced in the other tax mode.
function convertedSale(pricesIncludeTax: boolean) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 82500, pricesIncludeTax } });
  const other = { taxInclusive: !pricesIncludeTax };
  const a = builder.addLine({ productId: 'p1', name: 'A', sku: 'A', unitPrice: { amount: 451, currency: 'USD' }, quantity: 3 });
  builder.addLine({ productId: 'p2', name: 'B', sku: 'B', unitPrice: { amount: 307, currency: 'USD', ...other }, quantity: 2 });
  builder.addLine({ productId: 'p3', name: 'C', sku: 'C', unitPrice: { amount: 999, currency: 'USD', ...other } });
  builder.applyLineDiscount(a, { type: 'fixed', value: 41, label: 'Dent' });
  builder.applyOrderDiscount({ type: 'percentage', value: 13, label: 'Staff' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  return builder.getSnapshot();
}

describe('WCPOS receipt sources match TallyUI\'s receipt', () => {
  it.each(['R9', 'R10'])('%s uses the typed custom price as regular alongside a catalogue saving', (row) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: '1', name: 'Tea', unitPrice: { amount: 1200, currency: 'USD' }, regularUnitPriceMinor: 1500 });
    builder.addLine({ productId: 'custom:wrap', custom: true, name: 'Gift wrap', unitPrice: { amount: 500, currency: 'USD' } });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const view = wcpos(row === 'R9' ? wcposSourceFromSentOrder(order, plain) : wcposSourceFromPosOrder(finalize(order), plain));
    expect(view.lines[0].line_savings).toBe(3);
    expect(view.lines[1]).toMatchObject({ unit_price: 5, regular_price: 5, line_savings: 0 });
    expect(view.totals).toMatchObject({ total_saved_complete: true, total_saved: 3 });
  });

  it('a live reopened sale\'s locked surplus is not printed as change', () => {
    const baseOrder = twoRateSale(false);
    const order: Order = {
      ...baseOrder, payments: [{ id: 'p1', method: 'external', amountMinor: 5000, locked: true, storePaymentId: 'store-p1' }],
      totalMinor: 4200, display: { ...baseOrder.display, totalMinor: 4200 }, changeDueMinor: 800,
    };
    expect(wcposSourceFromSentOrder(order, plain).changeMinor).toBe(0);
    expect(wcposSourceFromSentOrder({
      ...order, payments: [...order.payments, { id: 'p2', method: 'cash', amountMinor: 1000 }], changeDueMinor: 1800,
    }, plain).changeMinor).toBe(1000);
  });

  it('a reopened stored PosOrder carries its refund due, and no change', () => {
    const posOrder = finalize(twoRateSale(false));
    const source = wcposSourceFromPosOrder({
      ...posOrder, refundDueMinor: 800, totalMinor: 4200, display: { ...posOrder.display!, totalMinor: 4200 },
      payments: [{ id: 'p1', storePaymentId: 'store-p1', method: 'external', amountMinor: 5000 }],
    }, plain);
    expect(source.refundDueMinor).toBe(800);
    expect(source.changeMinor).toBe(0);
    expect(wcposSourceFromPosOrder(posOrder, plain)).not.toHaveProperty('refundDueMinor');
  });

  it.each([undefined, { granularity: 'per_line_items', mode: 'half_up' } as const])('tax-exclusive, two rates on one line (rounding: %o)', (rounding) => {
    const { sent } = expectOracle(twoRateSale(false, rounding));
    expect(sent.lines[0]!.taxes.map((tax) => tax.code)).toEqual(['STATE', 'CITY']);
    expect(sent.tax_summary.map((row) => row.code)).toEqual(['STATE', 'CITY', 'COUNTY', 'STD']);
  });

  it('tax-inclusive', () => {
    expectOracle(twoRateSale(true));
  });

  it.each([false, true])('WooCommerce granularity (inclusive: %s)', (inc) => {
    for (const roundAtSubtotal of [false, true]) {
      const { posOrder } = expectOracle(wooSale(inc, roundAtSubtotal));
      expect(posOrder.lines.every((line) => line.netMicros !== undefined)).toBe(true);
    }
  });

  it.each([false, true])('a WooCommerce line priced in the other mode keeps WooCommerce\'s figures (inclusive: %s)', (inc) => {
    const order = wooSale(inc, false, true);
    expect(order.lineItems[2]).toMatchObject({ taxInclusive: !inc, priceTaxModeConverted: expect.any(String) });
    const { sent, pos } = expectOracle(order);
    for (const view of [sent, pos]) {
      expect(view.lines[2]!.line_total_excl).toBe(order.lineItems[2]!.netMinor / 100);
      expect(view.lines[2]!.line_total_incl).toBe(order.lineItems[2]!.totalMinor! / 100);
    }
  });

  it.each([false, true])('converted lines take their running tax share (inclusive: %s)', (inc) => {
    expectOracle(convertedSale(inc), plain, 3);
  });

  it('a converted line\'s share is a cent off a naive per-line round', () => {
    // A's tax is 8.25; B's, inclusive, is 8.383. Their running sum rounds to 17, so B's share is 9, where B alone rounds to 8.
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 82500, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'A', sku: 'A', unitPrice: { amount: 100, currency: 'USD' } });
    builder.addLine({ productId: 'p2', name: 'B', sku: 'B', unitPrice: { amount: 110, currency: 'USD', taxInclusive: true } });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    expect(roundMicrosToMinor(BigInt(order.lineItems[1]!.taxMicros))).toBe(8);
    const { sent, pos } = expectOracle(order);
    for (const view of [sent, pos]) expect(view.lines.map((line) => line.line_total_excl)).toEqual([1, 1.01]);
  });
});

// The reprint tests' order 136 cut to two rates, and an inclusive order with one rate and a coupon.
const twoRows: StoreOrder = {
  id: '136', reference: '136', clientOrderId: 'c-136', status: 'completed', placedAt: '2026-10-06T04:54:03.000Z', currency: 'USD',
  pricesIncludeTax: false, customer: null,
  lines: [
    { id: '20', name: 'Espresso', sku: 'COF-ESP', quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 97, totalMinor: 900, taxMinor: 97 },
    { id: '21', name: 'Croissant', sku: 'BAK-CRO', quantity: 1, subtotalMinor: 350, subtotalTaxMinor: 19, totalMinor: 350, taxMinor: 19 },
  ],
  fees: [], shipping: [], coupons: [],
  taxLines: [
    { label: 'CA State', code: 'US-CA-CA STATE-1', ratePpm: 72500, amountMinor: 97 },
    { label: 'CA Reduced', code: 'US-CA-CA REDUCED-1', ratePpm: 55000, amountMinor: 19 },
  ],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 116, totalMinor: 1366,
  payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 1366 }], refunds: [],
};
const oneRow: StoreOrder = {
  ...twoRows, pricesIncludeTax: true, customer: { id: '5', name: 'Ada Lovelace', email: 'ada@example.com' },
  lines: [{ id: '20', name: 'Espresso', sku: 'COF-ESP', quantity: 3, subtotalMinor: 900, subtotalTaxMinor: 90, totalMinor: 800, taxMinor: 80 }],
  coupons: [{ code: 'save5', discountMinor: 100, discountTaxMinor: 10 }],
  shipping: [{ name: 'Delivery', totalMinor: 400, taxMinor: 40 }],
  taxLines: [{ label: 'VAT', code: 'VAT', ratePpm: 100000, amountMinor: 120 }],
  discountMinor: 100, discountTaxMinor: 10, taxMinor: 120, totalMinor: 1320,
  payments: [{ method: 'pos_card', title: 'Card', kind: 'external', amountMinor: 1320 }],
};

describe('a StoreOrder', () => {
  it('W1 shows the full cash sale after both units were returned and refunded', () => {
    const order: StoreOrder = {
      ...twoRows, currency: 'EUR', status: 'refunded', pricesIncludeTax: true,
      lines: [{ id: '1', name: 'Coffee', quantity: 2, returnedQuantity: 2,
        subtotalMinor: 0, subtotalTaxMinor: 0, totalMinor: 0, taxMinor: 0, soldTotalMinor: 413, soldTaxMinor: 87,
        taxLines: [{ code: 'ES', ratePpm: 210000, amountMinor: 87 }] }],
      taxLines: [{ code: 'ES', label: 'IVA', ratePpm: 210000, amountMinor: 0 }], taxMinor: 0, totalMinor: 0,
      payments: [{ method: 'cash', amountMinor: 500 }], refunds: [{ id: 'refund', amountMinor: 500 }],
    };
    const source = wcposSourceFromStoreOrder(order, plain);
    expect(source.lines).toMatchObject([{ quantity: 2, subtotalMinor: 413, subtotalTaxMinor: 87,
      totalMinor: 413, totalTaxMinor: 87, taxes: [{ rateId: 'ES', totalMinor: 87 }] }]);
    expect(source.taxLines).toStrictEqual([{
      rateId: 'ES', label: 'IVA', rateCode: 'ES', ratePercent: 21, taxTotalMinor: 87, shippingTaxTotalMinor: 0,
    }]);
    expect(source).toMatchObject({ totalMinor: 500, totalTaxMinor: 87, discountTotalMinor: 0, discountTaxMinor: 0, coupons: [] });
  });

  it('W2 ignores sold figures without a return', () => {
    const lines = oneRow.lines.map((line) => ({ ...line, soldTotalMinor: line.totalMinor, soldTaxMinor: line.taxMinor }));
    expect(wcposSourceFromStoreOrder({ ...oneRow, lines }, plain)).toStrictEqual(wcposSourceFromStoreOrder(oneRow, plain));
  });

  it('W8 keeps the store cash amount without tender or change', () => {
    const view = wcpos(wcposSourceFromStoreOrder(twoRows, plain));
    expect(view.payments).toMatchObject([{ method_id: 'pos_cash', amount: 13.66 }]);
    expect(view.payments[0]).not.toHaveProperty('tendered');
    expect(view.payments[0]).not.toHaveProperty('change');
    expect(view.totals).toMatchObject({ paid_total: 13.66, change_total: 0 });
  });

  it('uses the billing person for a store customer or guest', () => {
    const billingAddress = { firstName: 'Grace', lastName: 'Hopper' };
    const source = wcposSourceFromStoreOrder({ ...oneRow, billingAddress }, plain);
    expect(wcpos(source).customer).toMatchObject({ name: 'Grace Hopper', first_name: 'Grace' });
    const guest = wcposSourceFromStoreOrder({ ...oneRow, customer: null, billingAddress }, plain);
    expect(guest.customer).not.toBeNull();
    expect(wcpos(guest).customer.name).toBe('Grace Hopper');
  });

  it('fills line taxes from its one tax row', () => {
    const view = wcpos(wcposSourceFromStoreOrder(oneRow, plain));
    expect(figures(view)).toEqual(oracle(buildReceiptDataFromStoreOrder(oneRow, plain)));
    expect(view.lines[0]!.taxes).toEqual([expect.objectContaining({ code: 'VAT', amount: 0.8 })]);
    expect(view.tax_summary).toEqual([expect.objectContaining({ code: 'VAT', tax_amount: 1.2, taxable_amount_excl: 8 })]);
    expect(view.customer).toMatchObject({ name: 'Ada Lovelace', first_name: 'Ada Lovelace', phone: '' });
    expect(view.order).toMatchObject({ wc_status: 'completed', needs_payment: false });
  });

  it('leaves line taxes out with two tax rows', () => {
    const view = wcpos(wcposSourceFromStoreOrder(twoRows, plain));
    expect(figures(view)).toEqual(oracle(buildReceiptDataFromStoreOrder(twoRows, plain)));
    expect(view.lines.map((line) => line.taxes)).toEqual([[], []]);
    expect(view.tax_summary.map((row) => [row.code, row.taxable_amount_excl])).toEqual([['US-CA-CA STATE-1', null], ['US-CA-CA REDUCED-1', null]]);
  });
});

describe('till orders', () => {
  it('uses the sent billing person for guests and keeps the customer email for a named account', () => {
    const order = { ...twoRateSale(false), addresses: { billing: { firstName: 'Grace', lastName: 'Hopper' } } };
    const guest = wcposSourceFromSentOrder({ ...order, customer: null }, plain);
    expect(wcpos(guest).customer).toMatchObject({ id: null, name: 'Grace Hopper', first_name: 'Grace' });
    const customer = { id: 'c1', name: 'Alice', email: 'alice@example.com' };
    const source = wcposSourceFromSentOrder({ ...order, customer }, plain);
    expect(wcpos(source).customer).toMatchObject({ name: 'Grace Hopper', first_name: 'Grace', email: customer.email });
  });

  it('uses the billing name on a stored PosOrder', () => {
    const customer = { id: 'c1', name: 'Alice', billing: { firstName: 'Grace', lastName: 'Hopper' } };
    const source = wcposSourceFromPosOrder({ ...finalize(twoRateSale(false)), customer }, plain);
    expect(wcpos(source).customer.name).toBe('Grace Hopper');
  });

  it('lists a store-priced coupon once, outside discount_total', () => {
    const builder = createOrderBuilder({ currency: 'GBP', taxContext: { getTaxRatePpm: () => 200000, pricesIncludeTax: false } });
    const line = builder.addLine({ productId: 'p1', name: 'P', unitPrice: { amount: 1000, currency: 'GBP' } });
    builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: line, amountMinor: 300 }] }]]) });
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const { sent, pos } = expectOracle(order);
    for (const view of [sent, pos]) {
      expect(view.discounts.map((row) => [row.label, row.total])).toEqual([['save', 3]]);
      expect(view.totals.discount_total).toBe(3);
    }
  });

  it.each([
    { id: 'W1', total: 750, legs: [{ method: 'cash', amountMinor: 1000 }],
      payments: [{ method_id: 'cash', amount: 7.5, tendered: 10, change: 2.5 }], paid_total: 7.5, change_total: 2.5 },
    { id: 'W2', total: 750, legs: [{ method: 'cash', amountMinor: 750 }],
      payments: [{ method_id: 'cash', amount: 7.5, tendered: 7.5, change: 0 }], paid_total: 7.5, change_total: 0 },
    { id: 'W3', total: 1200, legs: [{ method: 'external', amountMinor: 500 }, { method: 'cash', amountMinor: 1000 }],
      payments: [{ method_id: 'external', amount: 5 }, { method_id: 'cash', amount: 7, tendered: 10, change: 3 }],
      paid_total: 12, change_total: 3 },
    { id: 'W4', total: 750, legs: [{ method: 'external', amountMinor: 1000 }],
      payments: [{ method_id: 'external', amount: 10 }], paid_total: 10, change_total: 2.5 },
    { id: 'W5', total: 750, legs: [{ method: 'cash', amountMinor: 500 }, { method: 'cash', amountMinor: 500 }],
      payments: [{ method_id: 'cash', amount: 5, tendered: 5, change: 0 }, { method_id: 'cash', amount: 2.5, tendered: 5, change: 2.5 }],
      paid_total: 7.5, change_total: 2.5 },
  ])('$id prints the amount applied and the cash tender details', ({ id, total, legs, payments, paid_total, change_total }) => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: total, currency: 'USD' } });
    for (const leg of legs) builder.addPayment(leg);
    const order = builder.getSnapshot();
    const views = [wcpos(wcposSourceFromSentOrder(order, plain))];
    if (id !== 'W4') views.push(wcpos(wcposSourceFromPosOrder(finalize(order), plain)));
    for (const view of views) {
      expect(view.payments).toMatchObject(payments);
      expect(view.totals).toMatchObject({ paid_total, change_total });
      for (const payment of view.payments) {
        if (payment.method_id !== 'external') continue;
        expect(payment).not.toHaveProperty('tendered');
        expect(payment).not.toHaveProperty('change');
      }
    }
  });

  it('W7 keeps an old stored cash amount without reconstructing tender or change', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 750, currency: 'USD' } });
    builder.addPayment({ method: 'cash', amountMinor: 750 });
    const stored = finalize(builder.getSnapshot());
    const view = wcpos(wcposSourceFromPosOrder({ ...stored, payments: [{ id: 'old', method: 'cash', amountMinor: 750 }] }, plain));
    expect(view.payments).toMatchObject([{ method_id: 'cash', amount: 7.5 }]);
    expect(view.payments[0]).not.toHaveProperty('tendered');
    expect(view.payments[0]).not.toHaveProperty('change');
    expect(view.totals).toMatchObject({ paid_total: 7.5, change_total: 0 });
  });

  it.each([false, true])('a cash sale with change: paid = total (inclusive: %s)', (inc) => {
    const order = twoRateSale(inc);
    expect(order.changeDueMinor).toBe(37);
    const { sent, pos } = expectOracle(order);
    for (const view of [sent, pos]) {
      expect(view.totals.change_total).toBe(0.37);
      expect(view.totals.paid_total).toBe(view.totals.total_incl);
    }
  });

  it("T6: the WCPOS data carries the customer's tax IDs from the sent sale and its reprint", () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const order = { ...twoRateSale(false), customer: { id: 'c1', name: 'Alice', taxIds: [gb] } };
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 }, now: new Date(order.createdAt), newId: () => order.id });
    for (const source of [wcposSourceFromSentOrder(order, plain), wcposSourceFromPosOrder(posOrder, plain)]) {
      expect(wcpos(source).customer.tax_ids).toStrictEqual([{ ...gb, label: 'VAT No.' }]);
    }
    expect(wcposSourceFromStoreOrder(oneRow, plain).customer).not.toHaveProperty('taxIds');
  });

  it('copies a store customer’s tax IDs into the source and labels them on the reprint', () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const order = { ...oneRow, customer: { id: 'c1', name: 'Alice', taxIds: [gb] } } satisfies StoreOrder;
    const source = wcposSourceFromStoreOrder(order, plain);
    expect(wcpos(source).customer.tax_ids).toStrictEqual([{ ...gb, label: 'VAT No.' }]);
    expect(source.customer?.taxIds?.[0]).not.toBe(order.customer.taxIds[0]);
  });

  it('omits empty store customer tax IDs from the source', () => {
    const order: StoreOrder = { ...oneRow, customer: { id: 'c1', taxIds: [] } };
    expect(wcposSourceFromStoreOrder(order, plain).customer).not.toHaveProperty('taxIds');
  });

  it('keeps the store customer phone out of the source', () => {
    const order: StoreOrder = { ...oneRow, customer: { id: 'c1', phone: '+44 20 7946 0000' } };
    expect(wcposSourceFromStoreOrder(order, plain).customer).not.toHaveProperty('phone');
  });

  it('the SentOrder and its PosOrder reprint give the same data, apart from print_count', () => {
    const order = twoRateSale(false);
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 }, now: new Date(order.createdAt), newId: () => order.id });
    const config: ReceiptConfig = { ...plain, cashier: 'Bob', register: 'POS-1', registerName: 'Front till' };
    const sent = wcpos(wcposSourceFromSentOrder(order, config), config);
    const pos = wcpos(wcposSourceFromPosOrder(posOrder, config), { ...config, fiscal: { reprint_count: 1 } });
    expect(pos.fiscal).toMatchObject({ is_reprint: true, reprint_count: 1 });
    expect(sent.fiscal).toMatchObject({ is_reprint: false, reprint_count: 0 });
    const rest = (view: View) => ({ ...view, fiscal: { ...view.fiscal, is_reprint: false, reprint_count: 0 } });
    expect(rest(pos)).toEqual(rest(sent));
  });

  it('an empty display id prints the order id', () => {
    const order = twoRateSale(false);
    const posOrder = finalizeOrder(order, { capabilities: { orderCreate: 6 }, now: new Date(order.createdAt), newId: () => order.id });
    const serverRefs = { orderId: 's1', displayId: '', totalMinor: posOrder.totalMinor };
    expect(wcposSourceFromPosOrder({ ...posOrder, serverRefs }, plain).number).toBe(posOrder.id);
  });

  it.each(['sent', 'pos'] as const)('a %s order is completed and shows its payments', (kind) => {
    const order = twoRateSale(false);
    const view = wcpos(kind === 'sent' ? wcposSourceFromSentOrder(order, plain) : wcposSourceFromPosOrder(finalize(order), plain));
    expect(view.order).toMatchObject({ wc_status: 'completed', needs_payment: false });
    expect(view.payments.map((p) => [p.method_title, p.amount])).toEqual([['Card terminal', 5], ['Cash', (order.totalMinor - 500) / 100]]);
    expect(view.payments[1]).toMatchObject({ tendered: (order.totalMinor - 500 + 37) / 100, change: 0.37 });
  });
});

describe('the tax key', () => {
  it('is the plain code when every rate has its own', () => {
    const source = wcposSourceFromSentOrder(twoRateSale(false), plain);
    expect(source.taxLines.map((row) => row.rateId)).toEqual(['STATE', 'CITY', 'COUNTY', 'STD']);
    expect(source.lines[0]!.taxes!.map((tax) => tax.rateId)).toEqual(['STATE', 'CITY']);
  });

  it('is [code, ratePpm] on both sides when two rates share a code', () => {
    const order = twoRateSale(false, undefined, true);
    const { sent, pos } = expectOracle(order);
    const lines = order.lineItems.map((li) => li.netMinor);
    const charges = sum([...order.fees ?? [], ...order.shipping ?? []].map((charge) => charge.netMinor));
    for (const view of [sent, pos]) {
      expect(view.lines.map((line) => line.taxes.map((tax) => tax.code)))
        .toEqual([['["STATE",62500]', '["CITY",20000]'], ['["STATE",40000]']]);
      expect(view.tax_summary.map((row) => [row.code, row.taxable_amount_excl])).toEqual([
        ['["STATE",62500]', lines[0]! / 100], ['["CITY",20000]', lines[0]! / 100], ['["STATE",40000]', lines[1]! / 100],
        ['["STD",82500]', charges / 100],
      ]);
    }
  });
});

describe('PosOrder tax labels', () => {
  const stored = (): PosOrder => finalize(convertedSale(false), 6);
  it('takes config.taxLabels, then Tax n%', () => {
    expect(stored().taxByRate?.[0]).not.toHaveProperty('label');
    const labelled = wcpos(wcposSourceFromPosOrder(stored(), { ...plain, taxLabels: { 82500: 'Sales tax' } }));
    expect(labelled.tax_summary.map((row) => row.label)).toEqual(['Sales tax']);
    const withRate = { ...stored(), taxByRate: stored().taxByRate!.map((row) => ({ ...row, ratePpm: 100000 })) };
    expect(wcpos(wcposSourceFromPosOrder(withRate, plain)).tax_summary.map((row) => row.label)).toEqual(['Tax 10%']);
  });
});

describe('vendurepos gap 2.10: a charge entered in the other tax mode, through the sent form', () => {
  const sentFee = (pricesIncludeTax: boolean, fee: { name: string; amountMinor: number; amountIncludesTax: boolean }) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax, getTaxRatePpm: () => 100000 } });
    builder.addLine({ productId: 'p', name: 'Product', unitPrice: { amount: 2000, currency: 'EUR' } }); // G1's line; finalize needs one
    builder.addFee(fee);
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = builder.getSnapshot();
    const sent = withSentForm(order, finalize(order));
    return { sent, source: wcposSourceFromSentOrder(sent, plain) };
  };

  it('R1: an inclusive fee at an exclusive store is sent and printed in the order\'s mode', () => {
    const { sent, source } = sentFee(false, { name: 'Fee', amountMinor: 1100, amountIncludesTax: true });
    expect(source.fees[0]).toMatchObject({ totalMinor: 1000, totalTaxMinor: 100 });
    expect(sent.fees![0]).not.toHaveProperty('amountIncludesTax');
    expect(sent.fees![0].amountMinor).toBe(1000);
  });

  it('R2: an exclusive fee at an inclusive store is printed in the order\'s mode', () => {
    const { sent, source } = sentFee(true, { name: 'Fee', amountMinor: 1000, amountIncludesTax: false });
    expect(source.fees[0]).toMatchObject({ totalMinor: 1000, totalTaxMinor: 100 });
    expect(sent.fees![0]).not.toHaveProperty('amountIncludesTax');
  });
});

describe('cash rounding on a WCPOS reprint (ADR-094)', () => {
  it("S2: a store order's cashRoundingMinor prints as a tax-free Rounding fee (#1527)", () => {
    const order: StoreOrder = { ...twoRows, currency: 'EUR', pricesIncludeTax: false,
      lines: [{ id: '1', name: 'Item', quantity: 1, subtotalMinor: 102, subtotalTaxMinor: 0, totalMinor: 102, taxMinor: 0 }],
      taxLines: [], taxMinor: 0, cashRoundingMinor: -2, totalMinor: 100,
      payments: [{ method: 'cash', kind: 'cash', amountMinor: 100 }],
    };
    const data = wcpos(wcposSourceFromStoreOrder(order, plain));
    expect(data.fees).toHaveLength(1);
    expect(data.fees[0]).toMatchObject({ label: 'Rounding', total: -0.02, total_incl: -0.02, total_excl: -0.02 });
    expect(data.fees[0]).not.toHaveProperty('taxes');
    expect(data.totals.total_incl).toBe(1);
    expect(sum([...data.lines.map((line) => line.line_total_incl), ...data.fees.map((fee) => fee.total_incl),
      ...data.shipping.map((row) => row.total_incl)])).toBeCloseTo(data.totals.total_incl, 10);

    const inclusive = wcpos(wcposSourceFromStoreOrder({ ...oneRow, cashRoundingMinor: 2, totalMinor: 1322 }, plain));
    expect(inclusive.fees[0]).toMatchObject({ label: 'Rounding', total: 0.02 });
    const unrounded = { ...order, cashRoundingMinor: 0, totalMinor: 102, payments: [{ ...order.payments[0]!, amountMinor: 102 }] };
    expect(wcpos(wcposSourceFromStoreOrder(unrounded, plain)).fees).toHaveLength(0);
    const absent: StoreOrder = { ...unrounded };
    delete absent.cashRoundingMinor;
    expect(wcpos(wcposSourceFromStoreOrder(absent, plain)).fees).toHaveLength(0);
  });

  function reprinted(lineMinor: number, minor: number): PosOrder {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: lineMinor, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: lineMinor + minor, tenderedMinor: lineMinor + minor, changeMinor: 0 }, { minor });
    return finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
  }

  it('a reprinted cash-rounded sale has a Rounding fee row of -0.02, and its lines, fees and tax add up to its total', () => {
    const data = wcpos(wcposSourceFromPosOrder(reprinted(102, -2), plain));
    expect(data.fees).toHaveLength(1);
    expect(data.fees[0]).toMatchObject({ label: 'Rounding', total: -0.02, total_incl: -0.02, total_excl: -0.02 });
    expect(data.fees[0]).not.toHaveProperty('taxes');
    expect(data.totals.tax_total).toBe(0);
    expect(data.totals.total_incl).toBe(1);
    expect(sum([...data.lines.map((line) => line.line_total_incl), ...data.fees.map((fee) => fee.total_incl),
      ...data.shipping.map((row) => row.total_incl)])).toBeCloseTo(data.totals.total_incl, 10);
  });

  it('rounding up: a reprinted 1.03 sale rounded to 1.05 has a Rounding fee row of +0.02', () => {
    const data = wcpos(wcposSourceFromPosOrder(reprinted(103, 2), plain));
    expect(data.fees[0]).toMatchObject({ label: 'Rounding', total: 0.02 });
    expect(data.totals.total_incl).toBe(1.05);
  });

  it('the reprint carries the same Rounding fee as the first print', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 102, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 100, tenderedMinor: 100, changeMinor: 0 }, { minor: -2 });
    expect(wcpos(wcposSourceFromPosOrder(reprinted(102, -2), plain)).fees)
      .toEqual(wcpos(wcposSourceFromSentOrder(builder.getSnapshot(), plain)).fees);
  });
});

describe('ADR-094: a cash-rounded sale on the WCPOS receipt', () => {
  /** One untaxed EUR line, taken as one cash leg of 1.00 or 1.05 with its rounding entry. */
  function roundedSale(lineMinor: number, minor: number) {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: lineMinor, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: lineMinor + minor, tenderedMinor: lineMinor + minor, changeMinor: 0 }, { minor });
    return builder.getSnapshot();
  }
  const view = (lineMinor: number, minor: number) => wcpos(wcposSourceFromSentOrder(roundedSale(lineMinor, minor), plain));
  const addsUp = (data: View) => sum([...data.lines.map((line) => line.line_total_incl), ...data.fees.map((fee) => fee.total_incl),
    ...data.shipping.map((row) => row.total_incl)]);

  it('a cash-rounded sale\'s WCPOS data carries a tax-free Rounding fee of -0.02, and its lines, fees and tax add up to its total', () => {
    const data = view(102, -2);
    expect(data.fees).toHaveLength(1);
    expect(data.fees[0]).toMatchObject({ label: 'Rounding', total: -0.02, total_incl: -0.02, total_excl: -0.02 });
    expect(data.fees[0]).not.toHaveProperty('taxes');
    expect(data.totals.tax_total).toBe(0);
    expect(data.totals.total_incl).toBe(1);
    expect(data.totals.total_excl).toBe(1);
    expect(addsUp(data)).toBeCloseTo(data.totals.total_incl, 10);
  });

  it('rounding up: a 1.03 sale rounded to 1.05 carries a Rounding fee of +0.02', () => {
    const data = view(103, 2);
    expect(data.fees).toHaveLength(1);
    expect(data.fees[0]).toMatchObject({ label: 'Rounding', total: 0.02, total_incl: 0.02, total_excl: 0.02 });
    expect(data.totals.total_incl).toBe(1.05);
    expect(addsUp(data)).toBeCloseTo(data.totals.total_incl, 10);
  });

  it('an unrounded sale\'s WCPOS data is unchanged', () => {
    const data = wcpos(wcposSourceFromSentOrder(twoRateSale(false), plain));
    expect(data.fees.map((fee) => fee.label)).toEqual(['Bag']);
  });
});
