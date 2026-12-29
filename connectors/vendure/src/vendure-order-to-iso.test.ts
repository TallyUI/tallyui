import { expect, it } from 'vitest';
import { toVendureStoreOrder, vendureOrderToIso, VendureRegisterPrecisionError, type VendureOrder, type VendureOrderSummary } from './index';

const fixture: VendureOrder = {
  id: '12', code: 'ORDER-12', state: 'PaymentSettled', active: false,
  orderPlacedAt: '2026-01-02T11:00:00.000+01:00', updatedAt: '2026-01-02T10:01:00.000Z',
  currencyCode: 'USD', totalQuantity: 3, total: 1500, totalWithTax: 1749,
  customer: { id: '1', firstName: 'Ada', lastName: 'Lovelace', emailAddress: 'ada@example.com' },
  customFields: {
    tallyClientOrderId: 'client-12', tallySaleAt: '2026-01-02T10:00:00.000Z',
    tallyRegisterId: 'register-1', tallySessionId: 'session-1', tallyCashierRef: null,
    tallyRejected: false, tallyRejectedClientOrderId: null,
    tallyPayments: null, tallySnapshot: null, tallyShipping: null,
  },
  lines: [{
    id: 'line-1', quantity: 2, orderPlacedQuantity: 2, taxRate: 20,
    productVariant: { id: 'variant-1', name: 'Coffee', sku: 'COFFEE' },
    proratedUnitPrice: 450, proratedUnitPriceWithTax: 540, proratedLinePrice: 900, proratedLinePriceWithTax: 1080,
    unitPrice: 600, unitPriceWithTax: 720, linePrice: 1200, linePriceWithTax: 1440,
    discountedLinePrice: 1000, discountedLinePriceWithTax: 1200,
    discounts: [{ description: 'Line promotion', amount: -200, amountWithTax: -240 }],
    customFields: {
      tallyCustomName: 'Till coffee', tallyCustomSku: 'TILL-COFFEE', tallyUnitPrice: 600,
      tallyPriceIncludesTax: false, tallyClientLineId: 'client-line-1',
    },
  }, {
    id: 'line-2', quantity: 1, orderPlacedQuantity: 1, taxRate: 7.25,
    productVariant: { id: 'variant-2', name: 'Tea', sku: 'TEA' },
    proratedUnitPrice: 400, proratedUnitPriceWithTax: 429, proratedLinePrice: 400, proratedLinePriceWithTax: 429,
    unitPrice: 400, unitPriceWithTax: 429, linePrice: 400, linePriceWithTax: 429,
    discountedLinePrice: 400, discountedLinePriceWithTax: 429, discounts: [],
    customFields: {
      tallyCustomName: null, tallyCustomSku: null, tallyUnitPrice: null,
      tallyPriceIncludesTax: null, tallyClientLineId: 'client-line-2',
    },
  }],
  shippingLines: [{ shippingMethod: { name: 'Delivery' }, price: 200, priceWithTax: 240, discountedPrice: 100, discountedPriceWithTax: 120 }],
  surcharges: [{ id: 's1', description: 'Service', sku: 'SERVICE', price: 100, priceWithTax: 120 }],
  subTotal: 1300, subTotalWithTax: 1509, shipping: 100, shippingWithTax: 120,
  taxSummary: [
    { description: 'Standard', taxRate: 20, taxBase: 1100, taxTotal: 220 },
    { description: 'Reduced', taxRate: 7.25, taxBase: 400, taxTotal: 29 },
  ],
  discounts: [{ description: 'Promotion', amount: -400, amountWithTax: -480 }],
  couponCodes: ['COFFEE'],
  payments: [{
    id: 'payment-1', method: 'cash', amount: 1500, state: 'Settled', transactionId: '',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {},
    refunds: [
      { id: 'refund-1', createdAt: '2026-01-02T11:00:00.000Z', total: 600, items: 600, shipping: 0, adjustment: 0, state: 'Settled', reason: 'Return', metadata: {}, lines: [{ orderLineId: 'line-1', quantity: 1 }] },
      { id: 'refund-2', total: 120, items: 0, shipping: 120, adjustment: 0, state: 'Pending', reason: '', metadata: {}, lines: [] },
      { id: 'refund-3', total: 240, items: 240, shipping: 0, adjustment: 0, state: 'Failed', reason: 'Failed return', metadata: {}, lines: [] },
    ],
  }, {
    id: 'payment-2', method: 'card', amount: 249, state: 'Authorized', transactionId: 'card-1',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {}, refunds: [],
  }, {
    id: 'payment-3', method: 'declined-card', amount: 1749, state: 'Declined', transactionId: '',
    createdAt: '2026-01-02T10:00:00.000Z', metadata: {}, refunds: [],
  }],
};

const yen: VendureOrder = {
  ...fixture, currencyCode: 'JPY',
  lines: [{ ...fixture.lines[0], linePrice: 39950, proratedLinePriceWithTax: 43945,
    discounts: [{ ...fixture.lines[0].discounts[0], amount: -250 }] }, ...fixture.lines.slice(1)],
  surcharges: [{ ...fixture.surcharges[0], price: 19950 }],
  payments: [{ ...fixture.payments![0], amount: 21950,
    refunds: [{ ...fixture.payments![0].refunds[0], total: 250 }, ...fixture.payments![0].refunds.slice(1)] }, ...fixture.payments!.slice(1)],
};

function expectParity(order: VendureOrder, precision: number) {
  const store = toVendureStoreOrder(order, false, precision);
  const iso = vendureOrderToIso(order, precision);
  expect(store.lines.map(line => [line.subtotalMinor, line.subtotalTaxMinor, line.totalMinor, line.taxMinor])).toEqual(
    iso.lines.map(line => [line.linePrice, line.linePriceWithTax - line.linePrice, line.proratedLinePrice, line.proratedLinePriceWithTax - line.proratedLinePrice]));
  expect(store.fees.map(fee => [fee.totalMinor, fee.taxMinor])).toEqual(
    iso.surcharges.map(fee => [fee.price, fee.priceWithTax - fee.price]));
  expect(store.shipping.map(row => [row.totalMinor, row.taxMinor])).toEqual(
    iso.shippingLines.map(row => [row.discountedPrice, row.discountedPriceWithTax - row.discountedPrice]));
  expect(store.totalMinor).toBe(iso.totalWithTax);
  expect(store.taxMinor).toBe(iso.totalWithTax - iso.total);
  expect(store.taxLines.map(row => row.amountMinor)).toEqual(iso.taxSummary.map(row => row.taxTotal));
  expect(store.payments.map(row => row.amountMinor)).toEqual(
    iso.payments!.filter(row => !['Declined', 'Error', 'Cancelled'].includes(row.state)).map(row => row.amount));
  expect(store.refunds.map(row => row.amountMinor)).toEqual(
    iso.payments!.flatMap(row => row.refunds).filter(refund => refund.state !== 'Failed').map(refund => refund.total));
  return iso;
}

it('I1: returns the same USD order at p2', () => {
  expect(vendureOrderToIso(fixture, 2)).toBe(fixture);
});

it('I2: returns the same order for an unknown currency', () => {
  for (const currencyCode of ['XXX', '']) {
    const order = { ...fixture, currencyCode };
    expect(vendureOrderToIso(order, 4)).toBe(order);
  }
});

it('P1: matches receipt figures on a JPY order at p2', () => {
  expectParity(yen, 2);
});

it('P2: matches both fees including a negative half-yen rounding surcharge', () => {
  const rounding = { id: 's2', description: 'Cash rounding', sku: 'ROUNDING', price: -250, priceWithTax: -250 };
  const iso = expectParity({ ...yen, surcharges: [...yen.surcharges, rounding] }, 2);
  expect(iso.surcharges[1].priceWithTax).toBe(-3);
});

it('P3: matches receipt figures on a USD order at p4', () => {
  expectParity({ ...fixture }, 4);
});

it('C1: converts store prices and rounds positive and negative halves away from zero', () => {
  const iso = vendureOrderToIso(yen, 2);
  expect(iso.lines[0].unitPrice).toBe(6);
  expect(iso.lines[0].linePrice).toBe(400);
  expect(iso.lines[0].customFields?.tallyUnitPrice).toBe(6);
  expect(iso.lines[1].customFields?.tallyUnitPrice).toBeNull();
  expect(iso.total).toBe(15);
  expect(iso.lines[0].discounts[0].amount).toBe(-3);
});

it('C2: converts every payment and every refund regardless of state', () => {
  const iso = vendureOrderToIso(yen, 2);
  expect(iso.payments!.map(payment => payment.amount)).toEqual([220, 2, 17]);
  expect(iso.payments!.flatMap(payment => payment.refunds).map(refund => [refund.total, refund.items, refund.shipping, refund.adjustment]))
    .toEqual([[3, 6, 0, 0], [1, 0, 1, 0], [2, 2, 0, 0]]);
});

it('C3: converts every other money field', () => {
  const order = {
    ...yen,
    payments: [{
      ...yen.payments![0],
      refunds: [{ ...yen.payments![0].refunds[0], adjustment: -150 }, ...yen.payments![0].refunds.slice(1)],
    }, ...yen.payments!.slice(1)],
  };
  const iso = vendureOrderToIso(order, 2);
  expect(iso.lines[0].proratedUnitPrice).toBe(5);
  expect(iso.lines[0].proratedUnitPriceWithTax).toBe(5);
  expect(iso.lines[0].unitPriceWithTax).toBe(7);
  expect(iso.lines[0].discountedLinePrice).toBe(10);
  expect(iso.lines[0].discountedLinePriceWithTax).toBe(12);
  expect(iso.lines[0].discounts[0].amountWithTax).toBe(-2);
  expect(iso.shippingLines[0].price).toBe(2);
  expect(iso.shippingLines[0].priceWithTax).toBe(2);
  expect(iso.subTotal).toBe(13);
  expect(iso.subTotalWithTax).toBe(15);
  expect(iso.shipping).toBe(1);
  expect(iso.shippingWithTax).toBe(1);
  expect(iso.taxSummary[0].taxBase).toBe(11);
  expect(iso.taxSummary[1].taxBase).toBe(4);
  expect(iso.discounts[0].amount).toBe(-4);
  expect(iso.discounts[0].amountWithTax).toBe(-5);
  expect(iso.payments![0].refunds[0].adjustment).toBe(-2);
});

it('C4: multiplies when the store keeps fewer digits than the currency', () => {
  const iso = vendureOrderToIso({ ...fixture, currencyCode: 'KWD' }, 2);
  expect(iso.lines[0].unitPrice).toBe(6000);
  expect(iso.lines[0].discounts[0].amount).toBe(-2000);
  expect(iso.total).toBe(15000);
  expect(iso.payments![0].refunds[0].total).toBe(6000);
});

it('S1: converts only summary totals without adding detail keys', () => {
  const { id, code, state, orderPlacedAt, updatedAt, totalQuantity, total, totalWithTax, customer } = fixture;
  const { tallyPayments: _payments, tallySnapshot: _snapshot, tallyShipping: _shipping, ...customFields } = fixture.customFields!;
  const summary: VendureOrderSummary = { id, code, state, orderPlacedAt, updatedAt, totalQuantity, total, totalWithTax, customer, customFields, currencyCode: 'JPY' };
  const iso = vendureOrderToIso(summary, 2);
  expect(Object.keys(iso)).toEqual(Object.keys(summary));
  expect(iso.total).toBe(15);
  expect(iso.totalWithTax).toBe(17);
});

function strip(order: VendureOrder) {
  const copy = structuredClone(order);
  const remove = <Row extends object>(row: Row, ...keys: (keyof Row)[]) => {
    for (const key of keys) delete row[key];
  };
  remove(copy, 'total', 'totalWithTax', 'subTotal', 'subTotalWithTax', 'shipping', 'shippingWithTax');
  for (const line of copy.lines) {
    remove(line, 'proratedUnitPrice', 'proratedUnitPriceWithTax', 'proratedLinePrice', 'proratedLinePriceWithTax',
      'unitPrice', 'unitPriceWithTax', 'linePrice', 'linePriceWithTax', 'discountedLinePrice', 'discountedLinePriceWithTax');
    if (line.customFields) remove(line.customFields, 'tallyUnitPrice');
    for (const discount of line.discounts) remove(discount, 'amount', 'amountWithTax');
  }
  for (const row of copy.shippingLines) remove(row, 'price', 'priceWithTax', 'discountedPrice', 'discountedPriceWithTax');
  for (const row of copy.surcharges) remove(row, 'price', 'priceWithTax');
  for (const row of copy.taxSummary) remove(row, 'taxBase', 'taxTotal');
  for (const row of copy.discounts) remove(row, 'amount', 'amountWithTax');
  for (const payment of copy.payments!) {
    remove(payment, 'amount');
    for (const refund of payment.refunds) remove(refund, 'total', 'items', 'shipping', 'adjustment');
  }
  return copy;
}

it('N1: leaves non-money fields and the entire input untouched', () => {
  const before = structuredClone(yen);
  const iso = vendureOrderToIso(yen, 2);
  expect(strip(iso)).toEqual(strip(yen));
  expect(yen).toEqual(before);
});

it('R1: refuses invalid precision before checking identity', () => {
  for (const precision of [-1, 9, 2.5, NaN]) {
    for (const order of [yen, fixture, { ...fixture, currencyCode: 'XXX' }]) {
      const convert = () => vendureOrderToIso(order, precision);
      expect(convert).toThrow(VendureRegisterPrecisionError);
      expect(convert).toThrow(expect.objectContaining({ field: 'moneyPrecision' }));
    }
  }
});

it('R2: identifies the exact field that overflows when scaling up', () => {
  const order = { ...fixture, currencyCode: 'KWD', lines: [{ ...fixture.lines[0], unitPrice: Number.MAX_SAFE_INTEGER }, ...fixture.lines.slice(1)] };
  const convert = () => vendureOrderToIso(order, 0);
  expect(convert).toThrow(VendureRegisterPrecisionError);
  expect(convert).toThrow(expect.objectContaining({ field: 'lines.0.unitPrice' }));
});

it("L1: converts the line total of the store's refund count and leaves its counts alone", () => {
  const row = { orderLineId: 'line-1', quantityLeft: 1, uncertain: true, quantity: 2, lineTotalWithTax: 10000, cancelled: 3, discountQuantity: 5, refundAsAmount: false };
  const order = { ...fixture, refundItemsLeft: [row, { ...row, orderLineId: 'line-2', lineTotalWithTax: 4290 }] };
  expect(vendureOrderToIso(order, 3).refundItemsLeft).toStrictEqual([
    { ...row, lineTotalWithTax: 1000 }, { ...row, orderLineId: 'line-2', lineTotalWithTax: 429 },
  ]);
  expect(order.refundItemsLeft[0].lineTotalWithTax).toBe(10000);
  expect(vendureOrderToIso(fixture, 3)).not.toHaveProperty('refundItemsLeft');
  const large = { ...order, currencyCode: 'KWD', refundItemsLeft: [row, { ...row, lineTotalWithTax: Number.MAX_SAFE_INTEGER }] };
  expect(() => vendureOrderToIso(large, 0)).toThrow(expect.objectContaining({ field: 'refundItemsLeft.1.lineTotalWithTax' }));
});
