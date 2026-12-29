import { describe, expect, it } from 'vitest';
import type { VendureOrder, VendureRefundItemsLeft } from './orders';
import { vendureDiscountedLineTotal, vendureLineRefundWithTax, vendureRefundable } from './refunds';

const line: VendureOrder['lines'][number] = {
  id: 'line-1', quantity: 3, orderPlacedQuantity: 3, proratedUnitPrice: 80, proratedUnitPriceWithTax: 100,
  proratedLinePrice: 240, proratedLinePriceWithTax: 300,
  taxRate: 25, productVariant: { id: 'variant-1', name: 'Coffee', sku: 'COFFEE' },
  unitPrice: 100, unitPriceWithTax: 125, linePrice: 300, linePriceWithTax: 375,
  discountedLinePrice: 240, discountedLinePriceWithTax: 300, discounts: [],
};
const refund = {
  id: 'refund-1', total: 120, items: 100, shipping: 20, adjustment: 0,
  state: 'Settled', reason: 'Return', metadata: {}, lines: [{ orderLineId: 'line-1', quantity: 1 }],
};
const markedFailedRefund = { ...refund, state: 'Failed', metadata: { tallyFailedObservedAt: '2026-12-01T10:00:00.000Z' } };
const payment = {
  id: 'payment-1', method: 'cash', amount: 360, state: 'Settled',
  transactionId: '', createdAt: '2026-01-02T10:00:00.000Z', metadata: {}, refunds: [refund],
};
const order = { lines: [line], shippingWithTax: 60 };

describe('vendureRefundable', () => {
  it('leaves everything refundable with no payments, but has no refundable money', () => {
    expect(vendureRefundable(order)).toStrictEqual({
      lines: [{
        orderLineId: 'line-1', quantity: 3, refundedQuantity: 0, cancelledQuantity: 0,
        refundableQuantity: 3, unitRefundWithTax: 100, lineTotalWithTax: 300,
      }],
      shippingWithTax: 60, moneyWithTax: 0,
    });
  });

  it('subtracts a settled partial refund from quantities, shipping and money', () => {
    expect(vendureRefundable({ ...order, payments: [payment] })).toStrictEqual({
      lines: [{
        orderLineId: 'line-1', quantity: 3, refundedQuantity: 1, cancelledQuantity: 0,
        refundableQuantity: 2, unitRefundWithTax: 100, lineTotalWithTax: 300,
      }],
      shippingWithTax: 40, moneyWithTax: 240,
    });
  });

  it('counts Pending and custom Manual refunds but excludes Failed refunds', () => {
    const result = vendureRefundable({ ...order, payments: [{ ...payment, refunds: [
      { ...refund, state: 'Pending' },
      { ...refund, id: 'refund-2', state: 'Failed' },
      { ...refund, id: 'refund-3', state: 'Manual' },
    ] }] });
    expect(result.lines[0]).toMatchObject({ refundedQuantity: 2, refundableQuantity: 1 });
    expect(result.shippingWithTax).toBe(20);
    expect(result.moneyWithTax).toBe(120);
  });

  it("counts a marked-failed refund's units but not its shipping or money", () => {
    expect(vendureRefundable({ ...order, payments: [{ ...payment, refunds: [markedFailedRefund] }] })).toStrictEqual({
      lines: [{
        orderLineId: 'line-1', quantity: 3, refundedQuantity: 1, cancelledQuantity: 0,
        refundableQuantity: 2, unitRefundWithTax: 100, lineTotalWithTax: 300,
      }],
      shippingWithTax: 60, moneyWithTax: 360,
    });
  });

  it.each([{ tallyFailedObservedAt: '' }, { tallyFailedObservedAt: null }, null, 'marked'])(
    'treats a Failed refund with metadata %j as not refunded', metadata => {
      const result = vendureRefundable({ ...order, payments: [{ ...payment, refunds: [{ ...refund, state: 'Failed', metadata }] }] });
      expect(result.lines[0].refundedQuantity).toBe(0);
      expect(result.shippingWithTax).toBe(60);
      expect(result.moneyWithTax).toBe(360);
    },
  );

  it('ignores tallyFailedObservedAt on a refund that is not Failed', () => {
    const result = vendureRefundable({ ...order, payments: [{ ...payment, refunds: [{ ...refund, metadata: markedFailedRefund.metadata }] }] });
    expect(result.lines[0].refundedQuantity).toBe(1);
    expect(result.shippingWithTax).toBe(40);
    expect(result.moneyWithTax).toBe(240);
  });

  it('only adds Settled payments to money while counting refunds from a Declined payment', () => {
    const result = vendureRefundable({ ...order, payments: [
      { ...payment, refunds: [] },
      { ...payment, id: 'payment-2', state: 'Declined', amount: 200 },
    ] });
    expect(result.moneyWithTax).toBe(360);
    expect(result.shippingWithTax).toBe(40);
    expect(result.lines[0]).toMatchObject({ refundedQuantity: 1, refundableQuantity: 2 });
  });

  it('clamps each over-refunded payment and over-refunded shipping at zero', () => {
    const result = vendureRefundable({ ...order, shippingWithTax: 10, payments: [
      { ...payment, amount: 100 },
      { ...payment, id: 'payment-2', amount: 200, refunds: [] },
    ] });
    expect(result.moneyWithTax).toBe(200);
    expect(result.shippingWithTax).toBe(0);
  });

  it('reports cancelled quantity separately from the current refundable quantity', () => {
    expect(vendureRefundable({ ...order, lines: [{ ...line, quantity: 1 }] }).lines).toStrictEqual([{
      orderLineId: 'line-1', quantity: 1, refundedQuantity: 0, cancelledQuantity: 2,
      refundableQuantity: 1, unitRefundWithTax: 100, lineTotalWithTax: 300,
    }]);
  });

  it('reports no cancelled quantity when the line grew after placement', () => {
    expect(vendureRefundable({ ...order, lines: [{ ...line, quantity: 5, orderPlacedQuantity: 3 }] }).lines).toStrictEqual([{
      orderLineId: 'line-1', quantity: 5, refundedQuantity: 0, cancelledQuantity: 0,
      refundableQuantity: 5, unitRefundWithTax: 100, lineTotalWithTax: 300,
    }]);
  });

  it('ignores unknown refund line ids and preserves the order of the order lines', () => {
    const result = vendureRefundable({ ...order, lines: [{ ...line, id: 'line-2' }, line], payments: [
      { ...payment, refunds: [{ ...refund, lines: [
        { orderLineId: 'unknown', quantity: 100 }, ...refund.lines,
      ] }] },
    ] });
    expect(result.lines).toStrictEqual([
      { orderLineId: 'line-2', quantity: 3, refundedQuantity: 0, cancelledQuantity: 0, refundableQuantity: 3, unitRefundWithTax: 100, lineTotalWithTax: 300 },
      { orderLineId: 'line-1', quantity: 3, refundedQuantity: 1, cancelledQuantity: 0, refundableQuantity: 2, unitRefundWithTax: 100, lineTotalWithTax: 300 },
    ]);
  });

  it('handles missing orderPlacedQuantity, missing refunds and a NaN payment amount', () => {
    const { orderPlacedQuantity, ...readLine } = line;
    const { refunds, ...readPayment } = payment;
    const malformed = { ...order, lines: [readLine], payments: [{ ...readPayment, amount: NaN }] };
    const result = vendureRefundable(malformed as unknown as Parameters<typeof vendureRefundable>[0]);
    expect(result.lines[0]).toMatchObject({ cancelledQuantity: 0, refundedQuantity: 0, refundableQuantity: 3 });
    expect(result.moneyWithTax).toBe(0);
    expect(result.shippingWithTax).toBe(60);
  });

  it.each([undefined, NaN, Infinity, -Infinity])('counts malformed numeric fields (%s) as zero', value => {
    const malformed = {
      lines: [{ ...line, quantity: value, orderPlacedQuantity: value, proratedUnitPriceWithTax: value, proratedLinePriceWithTax: value }],
      shippingWithTax: value,
      payments: [{ ...payment, amount: value, refunds: [{
        ...refund, total: value, shipping: value, lines: [{ orderLineId: 'line-1', quantity: value }],
      }] }],
    };
    expect(vendureRefundable(malformed as unknown as Parameters<typeof vendureRefundable>[0])).toStrictEqual({
      lines: [{
        orderLineId: 'line-1', quantity: 0, refundedQuantity: 0, cancelledQuantity: 0,
        refundableQuantity: 0, unitRefundWithTax: 0, lineTotalWithTax: 0,
      }],
      shippingWithTax: 0, moneyWithTax: 0,
    });
  });

  it('adds refunds for the same line across two payments and clamps refundable quantity at zero', () => {
    const result = vendureRefundable({ ...order, lines: [{ ...line, quantity: 1 }], payments: [
      { ...payment, amount: 180 },
      { ...payment, id: 'payment-2', amount: 180, refunds: [{ ...refund, id: 'refund-2' }] },
    ] });
    expect(result.lines[0]).toMatchObject({ quantity: 1, refundedQuantity: 2, refundableQuantity: 0 });
    expect(result.shippingWithTax).toBe(20);
    expect(result.moneyWithTax).toBe(120);
  });
});

describe('vendureLineRefundWithTax', () => {
  const refundOrder = { ...order, lines: [{ ...line, proratedUnitPriceWithTax: 416, proratedLinePriceWithTax: 1249 }] };

  it('refunding a whole line returns its total exactly, not quantity × unit', () => {
    const refundable = vendureRefundable(refundOrder).lines[0];
    expect(vendureLineRefundWithTax(refundable, 3)).toBe(1249);
  });

  it('single-unit refunds of 1249 over three units give 416, 417, 416', () => {
    const amounts = [0, 1, 2].map(quantity => {
      const refundable = vendureRefundable({ ...refundOrder, payments: [{ ...payment, refunds: quantity === 0 ? [] : [{
        ...refund, lines: [{ orderLineId: 'line-1', quantity }],
      }] }] }).lines[0];
      return vendureLineRefundWithTax(refundable, 1);
    });
    expect(amounts).toStrictEqual([416, 417, 416]);
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(1249);
  });

  it('a partial refund after an earlier one takes the remainder of the line total', () => {
    const refundable = vendureRefundable({ ...refundOrder, payments: [payment] }).lines[0];
    expect(vendureLineRefundWithTax(refundable, 2)).toBe(833);
  });

  it('prices the remaining units after a marked-failed refund as the rest of the line total', () => {
    const refundable = vendureRefundable({ ...refundOrder, payments: [{ ...payment, refunds: [markedFailedRefund] }] }).lines[0];
    expect(refundable.refundableQuantity).toBe(2);
    expect(vendureLineRefundWithTax(refundable, 2)).toBe(833);
  });

  it('rounds a half share up', () => {
    const halfOrder = { ...order, lines: [{ ...line, quantity: 2, proratedLinePriceWithTax: 5 }] };
    expect(vendureLineRefundWithTax(vendureRefundable(halfOrder).lines[0], 1)).toBe(3);
    expect(vendureLineRefundWithTax(vendureRefundable({ ...halfOrder, payments: [payment] }).lines[0], 1)).toBe(2);
  });

  it('a Failed refund does not count towards the units already refunded', () => {
    const refundable = vendureRefundable({ ...refundOrder, payments: [{
      ...payment, refunds: [{ ...refund, state: 'Failed' }],
    }] }).lines[0];
    expect(vendureLineRefundWithTax(refundable, 1)).toBe(416);
  });

  it('refuses a quantity that is not a whole number from 1 to the refundable quantity', () => {
    const refundable = vendureRefundable({ ...refundOrder, payments: [payment] }).lines[0];
    for (const quantity of [0, 1.5, 3, NaN]) {
      expect(() => vendureLineRefundWithTax(refundable, quantity)).toThrow(RangeError);
    }
  });
});

describe("with the store's count", () => {
  const row: VendureRefundItemsLeft = {
    orderLineId: 'line-1', quantityLeft: 1, uncertain: false, quantity: 2, lineTotalWithTax: 2000,
    cancelled: 0, discountQuantity: 2, refundAsAmount: false,
  };
  // [quantity, quantityLeft, discountQuantity, lineTotalWithTax, cancelled] as the store reads them, then [items refunded, right amount].
  type Step = [number, number, number, number, number, number, number];

  it.each<[string, number, Step[]]>([
    ['C1: 2 mugs, 1 cancelled', -500, [[1, 1, 2, 1000, 1, 1, 750]]],
    ['C2: 3 mugs, 1 cancelled', -600, [[2, 2, 3, 2000, 1, 2, 1600]]],
    ['C3: the same, one by one', -600, [[2, 2, 3, 2000, 1, 1, 800], [2, 1, 3, 2000, 1, 1, 800]]],
    ['C4: a discount larger than one mug', -1200, [[1, 1, 2, 1000, 1, 1, 400]]],
    ['C5: the discount of a single-line order', -500, [[1, 1, 2, 1000, 1, 1, 750]]],
    ['C6: no discount, 1 cancelled', 0, [[1, 1, 2, 1000, 1, 1, 1000]]],
    ['C7: one taken off by an order edit', -600, [[2, 2, 2, 2000, 0, 1, 700]]],
    ['C8: 1 refunded at the till, 1 cancelled, then the last', -600, [[2, 1, 3, 2000, 1, 1, 800]]],
    ['C9: 1 cancelled, 2 one by one', -100, [[2, 2, 3, 2000, 1, 1, 967], [2, 1, 3, 2000, 1, 1, 966]]],
    ['C10: refunds and cancellations in turn', -200, [[6, 6, 6, 6000, 0, 1, 967], [4, 3, 6, 4000, 2, 1, 966], [3, 1, 6, 3000, 3, 1, 967]]],
    ['C13: a cash sale, its rounding aside', 0, [[2, 1, 2, 2000, 0, 1, 1000]]],
  ])('%s', (_name, discountWithTax, steps) => {
    for (const [quantity, quantityLeft, discountQuantity, lineTotalWithTax, cancelled, items, amount] of steps) {
      const counted = vendureRefundable({ ...order, lines: [{ ...line, quantity, proratedLinePriceWithTax: lineTotalWithTax }],
        refundItemsLeft: [{ ...row, quantity, quantityLeft, discountQuantity, lineTotalWithTax, cancelled }] }).lines[0];
      expect(counted).toMatchObject({ quantity, refundedQuantity: quantity - quantityLeft, refundableQuantity: quantityLeft,
        cancelledQuantity: cancelled, lineTotalWithTax, discountQuantity });
      const total = vendureDiscountedLineTotal(counted, discountWithTax);
      expect(vendureLineRefundWithTax({ ...counted, lineTotalWithTax: total }, items)).toBe(amount);
    }
  });

  const oneItem = { ...payment, amount: 1000, refunds: [{ ...refund, total: 500, items: 500, shipping: 0 }] };
  it.each([
    ['C11: one item refunded over two payments', { quantity: 2, proratedLinePriceWithTax: 2000 }, [oneItem, { ...oneItem, id: 'payment-2' }], 0, 1000],
    ['C12: one item returned to stock', { quantity: 1, proratedLinePriceWithTax: 1000 }, [oneItem], -400, 800],
  ])('%s leaves the other one refundable, and none without the count', (_name, figures, payments, discountWithTax, amount) => {
    const read = { ...order, lines: [{ ...line, ...figures }], payments };
    const today = vendureRefundable(read);
    expect(today.lines[0].refundableQuantity).toBe(0);
    const counted = vendureRefundable({ ...read, refundItemsLeft: [row] });
    expect(counted).toStrictEqual({ ...today, lines: [{
      orderLineId: 'line-1', quantity: 2, refundedQuantity: 1, cancelledQuantity: 0,
      refundableQuantity: 1, unitRefundWithTax: 100, lineTotalWithTax: 2000, discountQuantity: 2,
    }] });
    const lineTotalWithTax = vendureDiscountedLineTotal(counted.lines[0], discountWithTax);
    expect(vendureLineRefundWithTax({ ...counted.lines[0], lineTotalWithTax }, 1)).toBe(amount);
  });

  it("C14: an order without the count gives today's line and today's amount", () => {
    const [today] = vendureRefundable({ ...order, lines: [{ ...line, quantity: 1, orderPlacedQuantity: 2, proratedLinePriceWithTax: 1000 }] }).lines;
    expect(today).toStrictEqual({
      orderLineId: 'line-1', quantity: 1, refundedQuantity: 0, cancelledQuantity: 1,
      refundableQuantity: 1, unitRefundWithTax: 100, lineTotalWithTax: 1000,
    });
    expect(vendureLineRefundWithTax({ ...today, lineTotalWithTax: vendureDiscountedLineTotal(today, -500) }, 1)).toBe(500);
  });

  it.each(['uncertain', 'refundAsAmount'] as const)('carries %s only when the store says so', key => {
    const other = key === 'uncertain' ? 'refundAsAmount' : 'uncertain';
    const [counted] = vendureRefundable({ ...order, refundItemsLeft: [{ ...row, [key]: true }] }).lines;
    expect(counted[key]).toBe(true);
    expect(counted).not.toHaveProperty(other);
  });

  it('takes each line from its own row and refuses a line without one', () => {
    const lines = [{ ...line, id: 'line-2' }, line];
    const counted = vendureRefundable({ ...order, lines, refundItemsLeft: [row, { ...row, orderLineId: 'line-2', quantityLeft: 2 }] });
    expect(counted.lines.map(item => [item.orderLineId, item.refundableQuantity])).toStrictEqual([['line-2', 2], ['line-1', 1]]);
    expect(() => vendureRefundable({ ...order, lines, refundItemsLeft: [row] })).toThrow('Vendure sent an unexpected refund count');
  });
});

describe('vendureDiscountedLineTotal', () => {
  const counted = {
    orderLineId: 'line-1', quantity: 3, refundedQuantity: 0, cancelledQuantity: 4, refundableQuantity: 3,
    unitRefundWithTax: 1000, lineTotalWithTax: 3000, discountQuantity: 7,
  };

  it("multiplies before it divides, as the store does, and does not round", () => {
    // 3000 - 600 * (3 / 7) is 2742.857142857143: another last digit.
    expect(vendureDiscountedLineTotal(counted, -600)).toBe(2742.8571428571427);
  });

  it('gives the line total when no items are on the line', () => {
    expect(vendureDiscountedLineTotal({ ...counted, quantity: 0, lineTotalWithTax: 0, discountQuantity: 0 }, -600)).toBe(0);
  });

  it('refuses a discount given on no items, naming the line', () => {
    const discount = () => vendureDiscountedLineTotal({ ...counted, discountQuantity: 0 }, -600);
    expect(discount).toThrow(RangeError);
    expect(discount).toThrow('line-1');
  });

  it('refuses a discount of 0 on no items too', () => {
    expect(() => vendureDiscountedLineTotal({ ...counted, discountQuantity: 0 }, 0)).toThrow(RangeError);
  });

  it("adds the whole discount without the store's count", () => {
    const { discountQuantity: _discountQuantity, ...today } = counted;
    expect(vendureDiscountedLineTotal(today, -600)).toBe(2400);
  });
});
