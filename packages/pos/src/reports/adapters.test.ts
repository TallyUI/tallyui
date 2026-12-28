import { assert, describe, expect, it, vi } from 'vitest';
import type { OrderRefundWire, StoreOrder, TaxRounding } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { applyOrderPayRecord } from '../order-pay/apply-record';
import { finalizeOrder } from '../pos-order/finalize';
import type { PosOrder } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import { pagePaymentRows, takingsByMethod } from '../register/expected';
import { roundMicrosToMinor } from '../tax/exact';
import { reportOrderFromPosOrder, reportOrderFromStoreOrder, reportRefundFromPosRefund } from './adapters';
import { salesFigures } from './sales-figures';

function finalizedSale(pricesIncludeTax: boolean, rounding?: TaxRounding, charges = false) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax, rounding } });
  const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', sku: 'ESP-001', unitPrice: { amount: 450, currency: 'USD' }, quantity: 2 });
  builder.addLine({ productId: 'p2', name: 'Muffin', sku: 'MUF-001', unitPrice: { amount: 300, currency: 'USD' } });
  builder.applyLineDiscount(lineId, { type: 'fixed', value: 50, label: 'Regular' });
  builder.applyOrderDiscount({ type: 'percentage', value: 10, label: 'Staff' });
  if (charges) {
    builder.addLine({ productId: 'p3', name: 'Bag', sku: 'BAG', unitPrice: { amount: 110, currency: 'USD', taxInclusive: !pricesIncludeTax } });
    builder.addFee({ name: 'Handling', amountMinor: 23 });
    builder.addShipping({ name: 'Courier', amountMinor: 650 });
  }
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor + 37 });
  const order = builder.getSnapshot();
  let next = 0;
  const posOrder = finalizeOrder(order, {
    capabilities: { orderCreate: 6 }, now: new Date('2026-10-14T09:30:00.000Z'), newId: () => `id-${++next}`,
  });
  return { order, posOrder };
}

it.each([
  { name: '2 key reports page cash and card with the stored card title', title: 'Card (Stripe)', label: 'Card (Stripe)' },
  { name: '3 key uses the gateway id for an untitled page card even when the host has a title', title: undefined, label: 'stripe' },
])('$name', ({ title, label }) => {
  const { posOrder } = finalizedSale(false);
  const applied = applyOrderPayRecord({
    ...posOrder, saleId: 'sale', payments: [], totalMinor: 1000, serverRefs: { orderId: '42', totalMinor: 1000 },
  }, {
    attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: posOrder.currency, paidAt: posOrder.createdAt,
    readTotalMinor: 1000, storeTotalMinor: 1000, paidMinor: 1000, drawerMinor: 600,
    payments: [
      { id: 'p1', method: 'cod', amountMinor: 600, drawer: true },
      { id: 'p2', method: 'stripe', title, amountMinor: 400, drawer: false },
    ],
  }, { openSessionId: posOrder.sessionId });
  assert(applied.kind === 'applied');
  const methodTitle = vi.fn(() => 'Host title');
  const payments = [
    { method: 'cash', amountMinor: 600 },
    { method: 'external:stripe', label, amountMinor: 400 },
  ];
  expect(reportOrderFromPosOrder(applied.order).payments).toStrictEqual(payments);
  expect(reportOrderFromPosOrder(applied.order, undefined, methodTitle).payments).toStrictEqual(payments);
  expect(methodTitle).not.toHaveBeenCalled();
  expect(pagePaymentRows([applied.order])[0].name).toBe(label);
});

it('16 reports earlier store money separately on a reopened order', () => {
  const report = reportOrderFromPosOrder({ ...finalizedSale(false).posOrder, storeOrderId: '42', totalMinor: 1000, payments: [
    { id: 'old', storePaymentId: 'store', method: 'external', amountMinor: 500 },
    { id: 'till', method: 'cash', amountMinor: 500 },
  ] });
  expect(report.payments).toStrictEqual([{ method: 'cash', amountMinor: 500 }]);
  expect(report.paidEarlierMinor).toBe(500);
});

it('leaves a leg paid back to zero out of report payments and order counts by method', () => {
  const report = reportOrderFromPosOrder({ ...finalizedSale(false).posOrder, totalMinor: 70, payments: [
    { id: 'c', method: 'cash', amountMinor: 0, paidBackMinor: 100, paidBackKind: 'cash_returned' },
    { id: 'e', method: 'external', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'terminal_refund_owed' },
  ] });
  expect(report.payments).toStrictEqual([{ method: 'external', amountMinor: 70 }]);
  const { rows } = salesFigures({ orders: [report], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' }).payments;
  expect(rows.map(({ method, orders }) => ({ method, orders }))).toStrictEqual([{ method: 'external', orders: 1 }]);
});

it('reports an ordinary zero cash leg when all the tendered cash was change', () => {
  const report = reportOrderFromPosOrder({ ...finalizedSale(false).posOrder, totalMinor: 100, payments: [
    { id: 'e', method: 'external', amountMinor: 100 },
    { id: 'c', method: 'cash', amountMinor: 0, tenderedMinor: 20, changeMinor: 20 },
  ] });
  expect(report.payments).toStrictEqual([{ method: 'external', amountMinor: 100 }, { method: 'cash', amountMinor: 0 }]);
});

it('a report leaves out card legs the store could not capture', () => {
  const { posOrder } = finalizedSale(false);
  const report = reportOrderFromPosOrder({ ...posOrder, syncStatus: 'applied', storeOrderId: '900', payments: [
    ...posOrder.payments, { id: 'b', method: 'external', amountMinor: 700 }, { id: 'b2', method: 'external', amountMinor: 600 },
    { id: 'locked', method: 'external', amountMinor: 500, storePaymentId: '901' },
  ], warnings: [
    { code: 'payment_capture_failed', clientPaymentId: 'b', paymentIntentId: 'pi_1', holdReleased: true },
    { code: 'payment_capture_uncertain', clientPaymentId: 'b2', paymentIntentId: 'pi_2' },
  ] });
  expect(report.payments).toEqual([{ method: 'cash', amountMinor: posOrder.totalMinor }]);
  expect(report.paidEarlierMinor).toBe(500);
});

const splitPayments: PosOrder['payments'] = [
  { id: 'cash', method: 'cash', amountMinor: 1000 }, { id: 'card', method: 'external', amountMinor: 540 },
];

it.each([
  { code: 'payment_capture_failed', clientPaymentId: 'card', paymentIntentId: 'pi_1', holdReleased: true },
  { code: 'payment_capture_uncertain', clientPaymentId: 'card', paymentIntentId: 'pi_2' },
] as const)('a card leg the store could not capture is unpaid in the report: $code', (warning) => {
  const { posOrder } = finalizedSale(false);
  const report = reportOrderFromPosOrder({ ...posOrder, totalMinor: 1540, payments: splitPayments, syncStatus: 'applied', warnings: [warning] });
  const { rows, takenMinor } = salesFigures({ orders: [report], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' }).payments;
  expect(rows.map(({ method, amountMinor }) => ({ method, amountMinor }))).toEqual([
    { method: 'cash', amountMinor: 1000 }, { method: 'unpaid', amountMinor: 540 },
  ]);
  expect(takenMinor).toBe(1000);
});

it('a capture warning on an order not yet applied changes nothing in the report', () => {
  const { posOrder } = finalizedSale(false);
  const warning = { code: 'payment_capture_failed', clientPaymentId: 'card', paymentIntentId: 'pi_1' } as const;
  for (const state of [
    { syncStatus: 'pending', warnings: [{ ...warning, holdReleased: true }] },
    { syncStatus: 'applied', warnings: [warning] as NonNullable<PosOrder['warnings']> },
  ] satisfies Pick<PosOrder, 'syncStatus' | 'warnings'>[]) {
    const report = reportOrderFromPosOrder({ ...posOrder, totalMinor: 1540, payments: splitPayments, ...state });
    expect(report.needsPayment).toBe(false);
    const { rows } = salesFigures({ orders: [report], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' }).payments;
    expect(rows.map(({ method, amountMinor }) => ({ method, amountMinor }))).toEqual([
      { method: 'cash', amountMinor: 1000 }, { method: 'external', amountMinor: 540 },
    ]);
  }
});

it.each([false, true])('maps a finalized PosOrder', (pricesIncludeTax) => {
  const { order, posOrder } = finalizedSale(pricesIncludeTax);
  const result = reportOrderFromPosOrder(posOrder);
  expect(result).toMatchObject({
    id: posOrder.id, at: posOrder.createdAt, totalMinor: posOrder.totalMinor, taxMinor: posOrder.taxMinor,
    discountMinor: posOrder.discountMinor, needsPayment: false, refunds: [],
  });
  expect(result.payments).toEqual([{ method: 'cash', amountMinor: posOrder.totalMinor }]);
  expect(result.payments.reduce((sum, payment) => sum + payment.amountMinor, 0)).toBe(posOrder.totalMinor);
  expect(posOrder.payments[0].tenderedMinor).toBe(posOrder.totalMinor + 37);
  expect(result.lines).toHaveLength(2);
  result.lines.forEach((line, index) => {
    const source = order.lineItems[index];
    const tax = roundMicrosToMinor(BigInt(source.taxMicros));
    const gross = source.netMinor + (source.taxInclusive ? 0 : tax);
    expect(line.netMinor + line.taxMinor).toBe(gross);
    expect(line.taxMinor).toBe(tax);
    expect(line).toMatchObject({ key: source.productId, name: source.name, quantity: source.quantity });
    if (!pricesIncludeTax) expect(line.netMinor).toBe(posOrder.lines[index].netMinor);
  });
  expect(result.taxes.reduce((sum, tax) => sum + tax.taxMinor, 0)).toBe(posOrder.taxMinor);
});

it('takes a WooCommerce line net as already exclusive of tax', () => {
  for (const pricesIncludeTax of [false, true]) {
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
      const result = reportOrderFromPosOrder(posOrder);
      result.lines.forEach((line, index) => {
        expect(line.netMinor).toBe(posOrder.lines[index].netMinor);
        // Net and tax are each rounded half up, so their sum can differ from the rounded gross by up to 2.
        expect(Math.abs(line.netMinor + line.taxMinor - order.lineItems[index].totalMinor!)).toBeLessThanOrEqual(2);
      });
    }
  }
});

it('falls back to taxLinesByRate when a PosOrder has no taxByRate', () => {
  for (const pricesIncludeTax of [false, true]) {
    const { posOrder } = finalizedSale(pricesIncludeTax);
    const { taxByRate: _taxByRate, ...legacy } = posOrder;
    const result = reportOrderFromPosOrder(legacy);
    expect(result.taxes.reduce((sum, tax) => sum + tax.taxMinor, 0)).toBe(posOrder.taxMinor);
    expect(result.taxes).toEqual(reportOrderFromPosOrder(posOrder).taxes);
  }
});

it('includes fees and shipping in fallback taxes and respects each line tax mode', () => {
  const roundings: TaxRounding[] = [
    { granularity: 'per_order', mode: 'half_away_from_zero' },
    { granularity: 'woocommerce', roundAtSubtotal: false },
    { granularity: 'woocommerce', roundAtSubtotal: true },
  ];
  for (const pricesIncludeTax of [false, true]) {
    for (const rounding of roundings) {
      const { posOrder } = finalizedSale(pricesIncludeTax, rounding, true);
      const { taxByRate: _taxByRate, ...legacy } = posOrder;
      const result = reportOrderFromPosOrder(legacy);
      expect(result.lines).toHaveLength(3);
      expect(result.taxes).toEqual(reportOrderFromPosOrder(posOrder).taxes);
      expect(result.taxes.reduce((sum, tax) => sum + tax.taxMinor, 0)).toBe(posOrder.taxMinor);
      result.lines.forEach((line, index) => {
        const source = posOrder.lines[index];
        expect(line.netMinor).toBe(posOrder.taxRounding.granularity === 'woocommerce' && source.netMicros !== undefined
          ? source.netMinor
          : (source.taxInclusive ?? pricesIncludeTax) ? source.netMinor - line.taxMinor : source.netMinor);
      });
    }
  }
});

it('joins a unit cost and category, and leaves a missing cost absent', () => {
  const { posOrder } = finalizedSale(false);
  const seen: Array<{ productId?: string; variantId?: string }> = [];
  const result = reportOrderFromPosOrder(posOrder, (ids) => {
    seen.push(ids);
    return ids.productId === 'p1' ? { unitCostMinor: 100, category: { id: 'c1', name: 'Coffee' } } : undefined;
  });
  expect(seen).toEqual([{ productId: 'p1' }, { productId: 'p2' }]);
  expect(result.lines[0]).toMatchObject({ costMinor: 100 * posOrder.lines[0].quantity, category: { id: 'c1', name: 'Coffee' } });
  expect('costMinor' in result.lines[1]).toBe(false);
  expect('category' in result.lines[1]).toBe(false);
  for (const unitCostMinor of [undefined, null, NaN, Infinity]) {
    expect('costMinor' in reportOrderFromPosOrder(posOrder, () => ({ unitCostMinor })).lines[0]).toBe(false);
  }
  expect(reportOrderFromPosOrder(posOrder, () => ({ unitCostMinor: 0 })).lines[0].costMinor).toBe(0);
  expect(reportOrderFromPosOrder(posOrder, () => ({ unitCostMinor: 100.3 })).lines[0].costMinor).toBe(201);
});

const storeOrder: StoreOrder = {
  id: 's1', reference: '1001', status: 'refunded', placedAt: '2026-11-02T10:00:00.000Z',
  currency: 'USD', pricesIncludeTax: true, customer: null,
  lines: [
    { id: 'l1', productId: 'p1', variantId: 'v1', name: 'Coffee', quantity: 2, subtotalMinor: 1000,
      subtotalTaxMinor: 100, totalMinor: 900, taxMinor: 90 },
    { id: 'l2', name: 'Muffin', quantity: 1, subtotalMinor: 500, subtotalTaxMinor: 50, totalMinor: 500, taxMinor: 50 },
  ],
  fees: [], shipping: [], coupons: [], discountMinor: 100, discountTaxMinor: 10, taxMinor: 140, totalMinor: 1540,
  payments: [{ method: 'cash', title: 'Cash', amountMinor: 1000 }, { method: 'card', amountMinor: 540 }],
  taxLines: [{ ratePpm: 100000, code: 'vat', label: 'VAT', amountMinor: 140 }],
  refunds: [{ id: 'r1', amountMinor: 250, reason: 'Returned' }],
};

it('store order reference is copied', () => {
  expect(reportOrderFromStoreOrder(storeOrder).reference).toBe('1001');
});

it('store order with an empty reference has no reference key', () => {
  const result = reportOrderFromStoreOrder({ ...storeOrder, reference: '' });
  expect('reference' in result).toBe(false);
});

it('pos order with a server display id carries it', () => {
  const { posOrder } = finalizedSale(false);
  const serverRefs = { orderId: 's1', displayId: '1001', totalMinor: posOrder.totalMinor };
  expect(reportOrderFromPosOrder({ ...posOrder, serverRefs }).reference).toBe('1001');
});

it('pos order without server refs has no reference', () => {
  const { posOrder } = finalizedSale(false);
  expect('reference' in reportOrderFromPosOrder(posOrder)).toBe(false);
});

it('pos order with an empty display id has no reference', () => {
  const { posOrder } = finalizedSale(false);
  const serverRefs = { orderId: 's1', displayId: '', totalMinor: posOrder.totalMinor };
  expect('reference' in reportOrderFromPosOrder({ ...posOrder, serverRefs })).toBe(false);
});

it('pos order with server refs but no display id has no reference', () => {
  const { posOrder } = finalizedSale(false);
  const serverRefs = { orderId: 's1', totalMinor: posOrder.totalMinor };
  expect('reference' in reportOrderFromPosOrder({ ...posOrder, serverRefs })).toBe(false);
});

it('marks store orders in store by createdVia unless the caller overrides it', () => {
  const wcpos = { ...storeOrder, createdVia: 'woocommerce-pos' };
  const checkout = { ...storeOrder, createdVia: 'checkout' };
  expect(reportOrderFromStoreOrder(wcpos).inStore).toBe(true);
  for (const online of [checkout, { ...storeOrder, createdVia: '' }, storeOrder]) {
    expect(reportOrderFromStoreOrder(online)).not.toHaveProperty('inStore');
  }
  expect(reportOrderFromStoreOrder(checkout, undefined, { inStore: (received) => {
    expect(received).toBe(checkout);
    return true;
  } }).inStore).toBe(true);
  expect(reportOrderFromStoreOrder(wcpos, undefined, { inStore: () => false })).not.toHaveProperty('inStore');
});

it('always marks a till order in store', () => {
  expect(reportOrderFromPosOrder(finalizedSale(false).posOrder).inStore).toBe(true);
});

it('A1 copies a till cashierRef and omits cashierId for missing or empty refs', () => {
  const { posOrder } = finalizedSale(false);
  expect(reportOrderFromPosOrder({ ...posOrder, cashierRef: 'till-user' }).cashierId).toBe('till-user');
  expect(reportOrderFromPosOrder(posOrder)).not.toHaveProperty('cashierId');
  expect(reportOrderFromPosOrder({ ...posOrder, cashierRef: '' })).not.toHaveProperty('cashierId');
});

it('A2 copies a store cashierId and omits it when missing or empty', () => {
  expect(reportOrderFromStoreOrder({ ...storeOrder, cashierId: '007' }).cashierId).toBe('007');
  expect(reportOrderFromStoreOrder(storeOrder)).not.toHaveProperty('cashierId');
  expect(reportOrderFromStoreOrder({ ...storeOrder, cashierId: '' })).not.toHaveProperty('cashierId');
});

it('copies a joined brand in both adapters and omits the key on unbranded lines', () => {
  const brand = { id: 'b1', name: 'Acme' };
  const join = ({ productId }: { productId?: string }) => productId === 'p1' ? { brand } : {};
  const { posOrder } = finalizedSale(false);
  for (const result of [reportOrderFromPosOrder(posOrder, join), reportOrderFromStoreOrder(storeOrder, join)]) {
    expect(result.lines[0].brand).toEqual(brand);
    expect('brand' in result.lines[1]).toBe(false);
  }
});

it('maps a StoreOrder', () => {
  const result = reportOrderFromStoreOrder(storeOrder);
  expect(result).toStrictEqual({
    id: 's1', reference: '1001', at: storeOrder.placedAt, totalMinor: 1540, taxMinor: 140, discountMinor: 100,
    lines: [
      { key: 'v1', name: 'Coffee', quantity: 2, netMinor: 900, taxMinor: 90 },
      { key: 'Muffin', name: 'Muffin', quantity: 1, netMinor: 500, taxMinor: 50 },
    ],
    payments: [{ method: 'cash', label: 'Cash', amountMinor: 1000 }, { method: 'card', amountMinor: 540 }],
    taxes: [{ ratePpm: 100000, code: 'vat', label: 'VAT', taxMinor: 140, netMinor: null }],
    refunds: [{ id: 'r1', amountMinor: 250 }],
  });
  expect('needsPayment' in result).toBe(false);
  const seen: Array<{ productId?: string; variantId?: string }> = [];
  const joined = reportOrderFromStoreOrder(storeOrder, (ids) => {
    seen.push(ids);
    return ids.variantId === 'v1' ? { unitCostMinor: 100, category: { id: 'c1', name: 'Coffee' } } : undefined;
  });
  expect(seen).toEqual([{ productId: 'p1', variantId: 'v1' }, {}]);
  expect(joined.lines[0]).toMatchObject({ costMinor: 200, category: { id: 'c1', name: 'Coffee' } });
  expect('costMinor' in joined.lines[1]).toBe(false);
});

describe('a sale returned in the store', () => {
  const period = { range: { from: '2026-11-02', to: '2026-11-03' }, timezone: 'UTC' };
  const vat = { ratePpm: 210000, label: 'VAT' };
  const liveLine = {
    ...storeOrder.lines[0]!, quantity: 3, subtotalMinor: 826, subtotalTaxMinor: 174, totalMinor: 826, taxMinor: 174,
    taxLines: [{ ...vat, amountMinor: 174 }],
  };
  const soldLine = { ...liveLine, soldTotalMinor: 1240, soldTaxMinor: 260, taxLines: [{ ...vat, amountMinor: 260 }] };
  const partial: StoreOrder = {
    ...storeOrder, currency: 'EUR', discountMinor: 0, discountTaxMinor: 0, totalMinor: 1000, taxMinor: 174,
    lines: [{ ...soldLine, returnedQuantity: 1 }], taxLines: [{ ...vat, amountMinor: 174 }],
    payments: [{ method: 'cash', amountMinor: 1500 }], refunds: [{ id: 'r1', amountMinor: 500, reason: 'Returned' }],
  };
  const returnedLine = {
    ...storeOrder.lines[0]!, quantity: 2, returnedQuantity: 2, subtotalMinor: 0, subtotalTaxMinor: 0, totalMinor: 0, taxMinor: 0,
    soldTotalMinor: 413, soldTaxMinor: 87, taxLines: [{ ...vat, amountMinor: 87 }],
  };

  it('R1 counts a full return and refund once', () => {
    const order = reportOrderFromStoreOrder({
      ...partial, lines: [returnedLine], totalMinor: 0, taxMinor: 0, taxLines: [{ ...vat, amountMinor: 0 }],
      payments: [{ method: 'cash', amountMinor: 500 }],
    });
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 500, taxMinor: 87, grossAfterRefundsMinor: 0,
    });
    expect(order.lines).toMatchObject([{ quantity: 2, netMinor: 413, taxMinor: 87 }]);
    expect(order.taxes).toMatchObject([{ ratePpm: 210000, taxMinor: 87 }]);
    expect(order.payments).toEqual([{ method: 'cash', amountMinor: 500 }]);
  });

  it('R2 counts a partial return and refund once', () => {
    const order = reportOrderFromStoreOrder(partial);
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 1500, taxMinor: 260, grossAfterRefundsMinor: 1000,
    });
    expect(order.lines).toMatchObject([{ quantity: 3, netMinor: 1240, taxMinor: 260 }]);
    expect(order.taxes).toMatchObject([{ ratePpm: 210000, taxMinor: 260 }]);
    expect(order.payments).toEqual([{ method: 'cash', amountMinor: 1500 }]);
  });

  it('R9 counts no discount for a returned line and keeps the discount of the other', () => {
    const other = { ...soldLine, quantity: 1, subtotalMinor: 500, subtotalTaxMinor: 105, totalMinor: 413, taxMinor: 87,
      soldTotalMinor: 413, soldTaxMinor: 87, taxLines: [{ ...vat, amountMinor: 87 }] };
    const order = reportOrderFromStoreOrder({
      ...partial, discountMinor: 179, discountTaxMinor: 37, totalMinor: 1500, taxMinor: 261,
      lines: [{ ...soldLine, returnedQuantity: 1, subtotalMinor: 918, subtotalTaxMinor: 193 }, other],
      taxLines: [{ ...vat, amountMinor: 261 }], payments: [{ method: 'cash', amountMinor: 2000 }],
    });
    expect(order).toMatchObject({ totalMinor: 2000, taxMinor: 347, discountMinor: 87 });
  });

  it('R3 keeps the full sale until a refund is recorded', () => {
    const order = reportOrderFromStoreOrder({ ...partial, refunds: [] });
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 1500, taxMinor: 260, grossAfterRefundsMinor: 1500,
    });
  });

  it('R4 keeps live amounts when the sold amounts are missing', () => {
    const order = reportOrderFromStoreOrder({ ...partial, lines: [{ ...liveLine, returnedQuantity: 1 }] });
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 1000, taxMinor: 174, grossAfterRefundsMinor: 500,
    });
  });

  it('R5 keeps a sale the store did not lower on return', () => {
    const order = reportOrderFromStoreOrder({
      ...partial, totalMinor: 1500, taxMinor: 260, taxLines: [{ ...vat, amountMinor: 260 }],
      lines: [{ ...soldLine, subtotalMinor: 1240, subtotalTaxMinor: 260, totalMinor: 1240, taxMinor: 260 }],
    });
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 1500, taxMinor: 260, grossAfterRefundsMinor: 1000,
    });
  });

  it('R6 keeps the live total and tax on an exchange', () => {
    const order = reportOrderFromStoreOrder({
      ...partial, totalMinor: 3000, taxMinor: 521, taxLines: [{ ...vat, amountMinor: 521 }], refunds: [],
      payments: [{ method: 'cash', amountMinor: 2000 }, { method: 'cash', amountMinor: 1000 }],
      lines: [
        { ...returnedLine, quantity: 1, returnedQuantity: 1, soldTotalMinor: 1653, soldTaxMinor: 347, taxLines: [{ ...vat, amountMinor: 347 }] },
        { ...storeOrder.lines[1]!, subtotalMinor: 2479, subtotalTaxMinor: 521, totalMinor: 2479, taxMinor: 521,
          soldTotalMinor: 2479, soldTaxMinor: 521, taxLines: [{ ...vat, amountMinor: 521 }] },
      ],
    });
    expect(salesFigures({ orders: [order], ...period }).totals).toMatchObject({
      grossMinor: 3000, taxMinor: 521, grossAfterRefundsMinor: 3000,
    });
  });

  it('R7 subtracts the same refund once with either embedded or dated refunds', () => {
    const orders = [reportOrderFromStoreOrder(partial)];
    const refunds = [{ id: 'r1', orderId: partial.id, at: '2026-11-03T10:00:00.000Z', amountMinor: 500 }];
    const expected = { grossMinor: 1500, taxMinor: 260, grossAfterRefundsMinor: 1000, embeddedRefundsMinor: 500 };
    expect(salesFigures({ orders, ...period }).totals).toMatchObject({ ...expected, refundBasis: 'embedded', refundsMinor: 0 });
    expect(salesFigures({ orders, refunds, ...period }).totals).toMatchObject({ ...expected, refundBasis: 'dated', refundsMinor: 500 });
  });

  it('R8 passes the original order to inStore', () => {
    const inStore = vi.fn((_order: StoreOrder) => true);
    reportOrderFromStoreOrder(partial, undefined, { inStore });
    expect(inStore.mock.calls[0]![0]).toBe(partial);
  });
});

it('places a paid store order on its paidAt', () => {
  expect(reportOrderFromStoreOrder({ ...storeOrder, paidAt: '2026-11-03T09:00:00.000Z' }).at).toBe('2026-11-03T09:00:00.000Z');
});

it('counts a store order on its paid day, not on the day it was placed or changed', () => {
  const a = reportOrderFromStoreOrder({ ...storeOrder, id: 'a', placedAt: '2026-11-01T10:00:00.000Z', paidAt: '2026-11-01T10:00:00.000Z' });
  const b = reportOrderFromStoreOrder({ ...storeOrder, id: 'b', placedAt: '2026-11-01T10:00:00.000Z', paidAt: '2026-11-05T10:00:00.000Z' });
  const c = reportOrderFromStoreOrder({
    ...storeOrder, id: 'c', placedAt: '2026-11-05T09:00:00.000Z', paidAt: '2026-11-07T09:00:00.000Z', totalMinor: 2000,
  });
  const range = { from: '2026-11-05', to: '2026-11-06' };
  const timezone = 'UTC';
  const onlyB = salesFigures({ orders: [b], range, timezone }).totals;
  expect(salesFigures({ orders: [a, b, c], range, timezone }).totals).toStrictEqual(onlyB);
  expect(salesFigures({ orders: [a], range, timezone }).totals).not.toStrictEqual(onlyB);
});

it("S3: a store order's cashRoundingMinor reaches the report as roundingMinor (#1527)", () => {
  const rounded = reportOrderFromStoreOrder({ ...storeOrder, cashRoundingMinor: 2, totalMinor: 1542 });
  expect(rounded.roundingMinor).toBe(2);
  expect(reportOrderFromStoreOrder({ ...storeOrder, cashRoundingMinor: 0 })).not.toHaveProperty('roundingMinor');
  expect(reportOrderFromStoreOrder(storeOrder)).not.toHaveProperty('roundingMinor');
  const { totals } = salesFigures({ orders: [rounded], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' });
  expect(totals.roundingMinor).toBe(2);
  expect(totals.netMinor).toBe(totals.grossMinor - totals.taxMinor - 2);
});

it("carries a store order's needsPayment", () => {
  expect(reportOrderFromStoreOrder({ ...storeOrder, needsPayment: true }).needsPayment).toBe(true);
  expect(reportOrderFromStoreOrder({ ...storeOrder, needsPayment: false }).needsPayment).toBe(false);
});

it("a store order's unpaid remainder follows needsPayment", () => {
  const rows = (order: StoreOrder) => salesFigures({
    orders: [reportOrderFromStoreOrder(order)], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC',
  }).payments.rows.map(({ method, amountMinor }) => ({ method, amountMinor }));
  const taken = (order: StoreOrder) => salesFigures({
    orders: [reportOrderFromStoreOrder(order)], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC',
  }).payments.takenMinor;
  const below = { payments: [storeOrder.payments[0]!] };
  const paid = [{ method: 'cash', amountMinor: 1000 }, { method: 'card', amountMinor: 540 }];
  expect(rows({ ...storeOrder, ...below, needsPayment: true })).toEqual([{ method: 'cash', amountMinor: 1000 }, { method: 'unpaid', amountMinor: 540 }]);
  expect(rows({ ...storeOrder, ...below, needsPayment: false })).toEqual([{ method: 'cash', amountMinor: 1000 }, { method: 'unknown', amountMinor: 540 }]);
  expect(rows({ ...storeOrder, ...below })).toEqual([{ method: 'cash', amountMinor: 1000 }, { method: 'unknown', amountMinor: 540 }]);
  expect(rows({ ...storeOrder, needsPayment: true })).toEqual(paid);
  expect(rows({ ...storeOrder, needsPayment: false })).toEqual(paid);
  expect(rows(storeOrder)).toEqual(paid);
  expect(taken({ ...storeOrder, ...below, needsPayment: true })).toBe(1000);
  expect(taken({ ...storeOrder, ...below, needsPayment: false })).toBe(1540);
  expect(taken({ ...storeOrder, ...below })).toBe(1540);
  expect(taken({ ...storeOrder, needsPayment: true })).toBe(1540);
});

it.each(['no wire', 'A-wire'])('%s: maps only an applied PosRefund, dated when it was made', (mode) => {
  const refund: PosRefund = {
    id: 'r1', commandId: 'cmd1', orderId: 'o1', sessionId: 's1', registerId: 't1', status: 'applied',
    createdAt: '2026-11-04T09:00:00.000Z', updatedAt: '2026-11-04T10:00:00.000Z',
    envelope: {
      id: 'cmd1', type: 'order.refund', version: 1, deviceId: 'd1', attempt: 1, createdAt: '2026-11-04T09:00:00.000Z',
      payload: {
        clientRefundId: 'r1', orderId: 'o1', lines: [], shippingMinor: 0, adjustmentMinor: 500, totalMinor: 500,
        destination: 'cash', reason: 'Return', registerId: 't1', sessionId: 's1', createdAt: '2026-11-04T08:59:00.000Z',
      },
    },
    result: { totalMinor: 450, byMethod: { cash: 450 }, refunds: [] },
  };
  expect(reportRefundFromPosRefund(refund)).toEqual({ id: 'r1', orderId: 'o1', at: refund.envelope.payload.createdAt, amountMinor: 450, reason: 'Return' });
  for (const status of ['pending', 'rejected', 'unsent'] as const) expect(reportRefundFromPosRefund({ ...refund, status })).toBeUndefined();
  const { result: _result, ...withoutResult } = refund;
  if (mode === 'A-wire') withoutResult.envelope = { ...refund.envelope, wire: { totalMinor: 50000 } as unknown as OrderRefundWire };
  expect(reportRefundFromPosRefund({ ...withoutResult, status: 'pending', error: {
    code: 'needs_admin', message: 'Ask a manager.', data: { reason: 'session_closed', at: refund.updatedAt },
  } })).toBeUndefined();
  expect(reportRefundFromPosRefund(withoutResult)?.amountMinor).toBe(500);
  for (const totalMinor of [NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(reportRefundFromPosRefund({ ...refund, result: { totalMinor, byMethod: {}, refunds: [] } })?.amountMinor).toBe(500);
  }
  expect(reportRefundFromPosRefund({ ...refund, envelope: { ...refund.envelope, payload: { ...refund.envelope.payload, createdAt: '' } } })?.at)
    .toBe(refund.createdAt);
  // A1: the till refund's reason is kept untrimmed; a blank one leaves no reason key (as useStoreRefundsInRange).
  const withReason = (reason: string) => reportRefundFromPosRefund({ ...refund, envelope: { ...refund.envelope, payload: { ...refund.envelope.payload, reason } } });
  expect(withReason('Damaged')?.reason).toBe('Damaged');
  expect(withReason(' Wrong size ')?.reason).toBe(' Wrong size ');
  for (const reason of ['', '   ']) expect(withReason(reason)).not.toHaveProperty('reason');
});

describe('payment method ids (condition 4)', () => {
  /** finalizedSale's order, paid by a card leg and a cash leg, as the base build (b1c661e4) finalized it. */
  function splitSale() {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax: false } });
    const lineId = builder.addLine({ productId: 'p1', name: 'Espresso', sku: 'ESP-001', unitPrice: { amount: 450, currency: 'USD' }, quantity: 2 });
    builder.addLine({ productId: 'p2', name: 'Muffin', sku: 'MUF-001', unitPrice: { amount: 300, currency: 'USD' } });
    builder.applyLineDiscount(lineId, { type: 'fixed', value: 50, label: 'Regular' });
    builder.applyOrderDiscount({ type: 'percentage', value: 10, label: 'Staff' });
    const total = builder.getSnapshot().totalMinor;
    builder.addPayment({ method: 'external', amountMinor: 500, reference: 'T-1' });
    builder.addPayment({ method: 'cash', amountMinor: total - 500 + 37 });
    let next = 0;
    return finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 6 }, now: new Date('2026-10-14T09:30:00.000Z'), newId: () => `id-${++next}` });
  }
  const withIds = (order: PosOrder): PosOrder => ({ ...order, payments: [{ ...order.payments[0], methodId: 'stripe' }, order.payments[1]] });
  const methodTitle = (methodId: string) => ({ stripe: 'Stripe' } as Record<string, string>)[methodId];

  it('reports an order with no ids exactly as the base build did', () => {
    const posOrder = splitSale();
    expect(posOrder.payments).toStrictEqual([{ id: 'id-4', method: 'external', amountMinor: 500, reference: 'T-1' },
      { id: 'id-5', method: 'cash', amountMinor: 639, tenderedMinor: 676, changeMinor: 37 }]);
    const pinned = { id: 'id-1', at: '2026-10-14T09:30:00.000Z', totalMinor: 1139, taxMinor: 104, discountMinor: 165, needsPayment: false, refunds: [],
      inStore: true,
      lines: [{ key: 'p1', name: 'Espresso', quantity: 2, netMinor: 765, taxMinor: 77 }, { key: 'p2', name: 'Muffin', quantity: 1, netMinor: 270, taxMinor: 27 }],
      payments: [{ method: 'external', amountMinor: 500 }, { method: 'cash', amountMinor: 639 }],
      taxes: [{ ratePpm: 100000, label: 'Tax 10%', taxMinor: 104, netMinor: 1035 }] };
    expect(reportOrderFromPosOrder(posOrder)).toStrictEqual(pinned);
    expect(reportOrderFromPosOrder(posOrder, undefined, methodTitle)).toStrictEqual(pinned);
  });

  it('6 key keeps the till method id in takings and the host title in the report', () => {
    const posOrder = withIds(splitSale());
    const asked: string[] = [];
    expect(reportOrderFromPosOrder(posOrder, undefined, (id) => { asked.push(id); return methodTitle(id); }).payments)
      .toStrictEqual([{ method: 'external:stripe', label: 'Stripe', amountMinor: 500 }, { method: 'cash', amountMinor: 639 }]);
    expect(asked).toStrictEqual(['stripe']);
    expect({ ...takingsByMethod([{ ...posOrder, sessionId: 's1' }], 's1') }).toStrictEqual({
      'external:stripe': { amountMinor: 500, count: 1 }, cash: { amountMinor: 639, count: 1 },
    });
  });

  it('labels a leg whose id the host cannot name with the id itself', () => {
    const posOrder = withIds(splitSale());
    expect(reportOrderFromPosOrder(posOrder).payments).toStrictEqual([{ method: 'external:stripe', label: 'stripe', amountMinor: 500 }, { method: 'cash', amountMinor: 639 }]);
    expect(reportOrderFromPosOrder(posOrder, undefined, () => undefined).payments[0]).toStrictEqual({ method: 'external:stripe', label: 'stripe', amountMinor: 500 });
  });

  it("keeps an external leg whose id is 'cash' in its own row beside cash", () => {
    const posOrder = splitSale();
    const odd: PosOrder = { ...posOrder, payments: [{ ...posOrder.payments[0], methodId: 'cash' }, posOrder.payments[1]] };
    const { rows, takenMinor } = salesFigures({ orders: [reportOrderFromPosOrder(odd, undefined, methodTitle)], range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' }).payments;
    expect(takenMinor).toBe(1139);
    expect(rows.map(({ method, label, amountMinor }) => ({ method, label, amountMinor })))
      .toStrictEqual([{ method: 'cash', label: '', amountMinor: 639 }, { method: 'external:cash', label: 'cash', amountMinor: 500 }]);
  });

  it('keeps the takings total over orders with and without ids', () => {
    const figures = (orders: PosOrder[]) => salesFigures({ orders: orders.map((order) => reportOrderFromPosOrder(order, undefined, methodTitle)),
      range: { from: '2000-01-01', to: '2100-01-01' }, timezone: 'UTC' }).payments.takenMinor;
    expect(figures([splitSale(), withIds(splitSale())])).toBe(figures([splitSale(), splitSale()]));
    expect(figures([splitSale()])).toBe(1139);
  });
});

it('reportOrderFromPosOrder carries roundingMinor only when the order has cash roundings', () => {
  const { posOrder } = finalizedSale(false);
  expect(reportOrderFromPosOrder(posOrder)).not.toHaveProperty('roundingMinor');
  const rounded = { ...posOrder, cashRoundings: [{ paymentId: 'a', minor: 3 }, { paymentId: 'b', minor: -1 }] };
  expect(reportOrderFromPosOrder(rounded).roundingMinor).toBe(2);
  const cancelled = { ...posOrder, cashRoundings: [{ paymentId: 'a', minor: 1 }, { paymentId: 'b', minor: -1 }] };
  expect(reportOrderFromPosOrder(cancelled)).not.toHaveProperty('roundingMinor');
});
