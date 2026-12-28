import { describe, expect, it } from 'vitest';
import type { StoreOrder } from '@tallyui/core';
import { wcposSourceFromStoreOrder } from '../receipt-template/wcpos/from-orders';
import { asSold } from './as-sold';
import { buildReceiptDataFromStoreOrder } from './reprint';

const vat = { code: 'ES', ratePpm: 210000 };
const reduced = { code: 'Low', ratePpm: 100000 };
const returned = {
  id: '1', name: 'Coffee', quantity: 2, returnedQuantity: 2,
  subtotalMinor: 0, subtotalTaxMinor: 0, totalMinor: 0, taxMinor: 0,
  soldTotalMinor: 413, soldTaxMinor: 87, taxLines: [{ ...vat, amountMinor: 87 }],
};
const a1: StoreOrder = {
  id: '1', reference: '1', placedAt: '2026-12-01T10:00:00Z', status: 'refunded', customer: null,
  currency: 'EUR', pricesIncludeTax: true, lines: [returned], fees: [], shipping: [], coupons: [],
  taxLines: [{ ...vat, label: 'IVA general', amountMinor: 0 }],
  discountMinor: 0, discountTaxMinor: 0, totalMinor: 0, taxMinor: 0,
  payments: [{ method: 'cash', amountMinor: 500 }], refunds: [{ id: 'r', amountMinor: 500 }],
};
const partial = {
  ...returned, quantity: 3, returnedQuantity: 1, subtotalMinor: 827, subtotalTaxMinor: 173,
  totalMinor: 827, taxMinor: 173, soldTotalMinor: 1240, soldTaxMinor: 260, taxLines: [{ ...vat, amountMinor: 260 }],
};
const a2: StoreOrder = {
  ...a1, lines: [partial], totalMinor: 1000, taxMinor: 173, taxLines: [{ ...a1.taxLines[0]!, amountMinor: 173 }],
  payments: [{ method: 'cash', amountMinor: 1500 }],
};
const discounted = {
  id: '2', name: 'Tea', quantity: 1, subtotalMinor: 1000, subtotalTaxMinor: 210,
  totalMinor: 900, taxMinor: 189, soldTotalMinor: 900, soldTaxMinor: 189, taxLines: [{ ...vat, amountMinor: 189 }],
};
const a3: StoreOrder = {
  ...a1, lines: [returned, discounted], discountMinor: 100, discountTaxMinor: 21,
  totalMinor: 1089, taxMinor: 189, taxLines: [{ ...a1.taxLines[0]!, amountMinor: 189 }],
  payments: [{ method: 'cash', amountMinor: 1589 }],
};
const a4: StoreOrder = {
  ...a2, lines: [{ ...partial, subtotalMinor: 900, subtotalTaxMinor: 189 }],
  coupons: [{ code: 'SAVE', discountMinor: 73, discountTaxMinor: 16 }], discountMinor: 73, discountTaxMinor: 16,
};
const shipping = [{ name: 'Delivery', totalMinor: 500, taxMinor: 105, taxLines: [{ ...vat, amountMinor: 105 }] }];
const a5: StoreOrder = {
  ...a1, shipping, fees: [{ name: 'Bag', totalMinor: 100, taxMinor: 21, taxLines: [{ ...vat, amountMinor: 21 }] }],
  cashRoundingMinor: -2, totalMinor: 724, taxMinor: 126, taxLines: [{ ...a1.taxLines[0]!, amountMinor: 126 }],
  payments: [{ method: 'cash', amountMinor: 1224 }],
};
const a6: StoreOrder = {
  ...a1, shipping, totalMinor: 1705, taxMinor: 205, payments: [{ method: 'cash', amountMinor: 2205 }],
  lines: [returned, { ...discounted, subtotalTaxMinor: 100, totalMinor: 1000, soldTotalMinor: 1000,
    taxMinor: 100, soldTaxMinor: 100, taxLines: [{ ...reduced, amountMinor: 100 }] }],
  taxLines: [{ ...reduced, label: 'Reduced', amountMinor: 100 }, { ...a1.taxLines[0]!, amountMinor: 105 }],
};
const a8 = { ...a3, lines: a3.lines.map(({ taxLines: _, ...line }) => line) };

describe('asSold', () => {
  it('A1 restores a full return and keeps the original tax label', () => {
    const sold = asSold(a1);
    expect(sold.lines[0]).toStrictEqual({ ...returned, subtotalMinor: 413, subtotalTaxMinor: 87, totalMinor: 413, taxMinor: 87 });
    expect(sold).toMatchObject({ taxMinor: 87, totalMinor: 500, payments: a1.payments, refunds: a1.refunds });
    expect(sold.taxLines).toStrictEqual([{ ...vat, label: 'IVA general', amountMinor: 87 }]);
  });

  it('A2 restores all three units after one came back', () => {
    expect(asSold(a2)).toMatchObject({ totalMinor: 1500, taxMinor: 260 });
  });

  it('A3 keeps the untouched line and its discount', () => {
    const sold = asSold(a3);
    expect(sold.lines[1]).toBe(discounted);
    expect(sold).toMatchObject({ discountMinor: 100, discountTaxMinor: 21, totalMinor: 1589, taxMinor: 276 });
  });

  it('A4 drops the shrunken discount and coupon', () => {
    expect(asSold(a4)).toMatchObject({
      lines: [{ subtotalMinor: 1240, subtotalTaxMinor: 260, totalMinor: 1240, taxMinor: 260 }],
      discountMinor: 0, discountTaxMinor: 0, coupons: [],
    });
  });

  it('A5 counts the fee, shipping and signed rounding once', () => {
    expect(asSold(a5)).toMatchObject({
      fees: a5.fees, shipping, cashRoundingMinor: -2, totalMinor: 1224, taxMinor: 213, taxLines: [{ amountMinor: 213 }],
    });
  });

  it('A6 keeps rate order and includes shipping in the matching rate', () => {
    const sold = asSold(a6);
    expect(sold.taxLines).toStrictEqual([a6.taxLines[0], { ...vat, label: 'IVA general', amountMinor: 192 }]);
    expect(sold.taxMinor).toBe(292);
    expect(sold.taxLines.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(sold.taxMinor);
  });

  it('A7 leaves the order alone when a taxed line lacks a split across rates', () => {
    const order = { ...a6, lines: [{ ...returned, taxLines: undefined }, a6.lines[1]!] };
    expect(asSold(order)).toBe(order);
  });

  it('A8 assigns unsplit tax to the only row and leaves absent rows absent', () => {
    expect(asSold(a8).taxLines).toStrictEqual([{ ...vat, label: 'IVA general', amountMinor: 276 }]);
    expect(asSold({ ...a8, taxLines: [] })).toMatchObject({ taxLines: [], taxMinor: 276, totalMinor: 1589 });
  });

  it('A9 requires sold figures on every line', () => {
    const { soldTotalMinor: _net, soldTaxMinor: _tax, ...live } = discounted;
    const order = { ...a3, lines: [returned, live] };
    expect(asSold(order)).toBe(order);
  });

  it('A10 requires a positive returned quantity', () => {
    const order = { ...a3, lines: [{ ...returned, returnedQuantity: 0 }, discounted] };
    expect(asSold(order)).toBe(order);
  });

  it('B4 keeps the original total, discounts and coupons when a requested return changed no line amounts', () => {
    const order = { ...a3, lines: [{ ...discounted, returnedQuantity: 1 }], totalMinor: 1088,
      payments: [{ method: 'cash', amountMinor: 1088 }],
      coupons: [{ code: 'SAVE', discountMinor: 100, discountTaxMinor: 21 }] };
    expect(asSold(order)).toBe(order);
  });

  it.each([a1, a2, a3, a4, a5, a6])('A12 applying twice gives the same order (#%#)', (order) => {
    const sold = asSold(order);
    expect(asSold(sold)).toStrictEqual(sold);
  });

  it.each([['JPY', 500, 50, 550], ['KWD', 12345, 617, 12962]] as const)(
    'A13 sums exact %s minor units', (currency, soldTotalMinor, soldTaxMinor, totalMinor) => {
      const order = { ...a1, currency, lines: [{ ...returned, soldTotalMinor, soldTaxMinor, taxLines: undefined }],
        payments: [{ method: 'cash', amountMinor: totalMinor }] };
      expect(asSold(order)).toMatchObject({ totalMinor, taxMinor: soldTaxMinor, taxLines: [{ amountMinor: soldTaxMinor }] });
    });

  it('A14 reads a deeply frozen order without changing it', () => {
    const order = structuredClone(a6);
    function freeze(value: unknown) {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
    }
    freeze(order);
    expect(asSold(order).totalMinor).toBe(2205);
    expect(order).toStrictEqual(a6);
  });

  it('A15 appends missing rates by code and percent', () => {
    const order = { ...a6, taxLines: [a6.taxLines[0]!], lines: [
      { ...returned, taxLines: [{ ...vat, amountMinor: 80 }, { ratePpm: 12500, amountMinor: 7 }] }, a6.lines[1]!,
    ] };
    expect(asSold(order).taxLines).toStrictEqual([
      a6.taxLines[0], { ...vat, label: 'ES', amountMinor: 185 }, { label: '1.25%', ratePpm: 12500, amountMinor: 7 },
    ]);
  });

  it('A16 keeps two codes at the same rate apart', () => {
    const city = { code: 'City', ratePpm: 210000 };
    const order = { ...a3, lines: [returned, { ...discounted, taxLines: [{ ...city, amountMinor: 189 }] }],
      taxLines: [{ ...city, label: 'City', amountMinor: 189 }, a1.taxLines[0]!] };
    expect(asSold(order).taxLines).toStrictEqual([{ ...city, label: 'City', amountMinor: 189 }, { ...vat, label: 'IVA general', amountMinor: 87 }]);
  });

  const shirt = { ...returned, name: 'Shirt', quantity: 1, returnedQuantity: 1, soldTotalMinor: 2000, soldTaxMinor: 0, taxLines: [] };
  const trousers = { ...shirt, id: '2', name: 'Trousers', returnedQuantity: 0, subtotalMinor: 3000, totalMinor: 3000, soldTotalMinor: 3000 };
  const payment = { method: 'cash', amountMinor: 2000 };

  it('B1 keeps the store figures for an exchange with an extra payment', () => {
    const order = { ...a1, lines: [shirt, trousers], totalMinor: 3000, payments: [payment, { method: 'card', amountMinor: 1000 }] };
    expect(asSold(order)).toBe(order);
  });

  it('B2 keeps the store figures for a return shipping charge', () => {
    const order = { ...a1, lines: [{ ...shirt, name: 'Coat', soldTotalMinor: 5000 }], totalMinor: 500,
      shipping: [{ name: 'Return', totalMinor: 500, taxMinor: 0 }], payments: [{ method: 'cash', amountMinor: 5000 }] };
    expect(asSold(order)).toBe(order);
  });

  it('B11 restores the sale when the return shipping charge was paid on its own', () => {
    const order = { ...a1, lines: [{ ...shirt, name: 'Coat', soldTotalMinor: 5000 }], totalMinor: 500,
      shipping: [{ name: 'Return', totalMinor: 500, taxMinor: 0 }],
      payments: [{ method: 'cash', amountMinor: 5000 }, { method: 'card', amountMinor: 500 }] };
    expect(asSold(order)).toMatchObject({ totalMinor: 5500, lines: [{ totalMinor: 5000 }] });
  });

  it('B3 keeps the store figures for an even swap', () => {
    const order = { ...a1, lines: [shirt, { ...trousers, subtotalMinor: 2000, totalMinor: 2000, soldTotalMinor: 2000 }],
      totalMinor: 2000, payments: [payment] };
    expect(asSold(order)).toBe(order);
  });

  const b5: StoreOrder = {
    ...a1, pricesIncludeTax: false, totalMinor: 10781, taxMinor: 1715, payments: [{ method: 'cash', amountMinor: 11280 }],
    lines: [
      returned,
      { id: '2', name: 'Tea', quantity: 1, subtotalMinor: 1720, totalMinor: 1720, soldTotalMinor: 1720,
        subtotalTaxMinor: 172, taxMinor: 172, soldTaxMinor: 172, taxLines: [{ ...reduced, amountMinor: 172 }] },
      { id: '3', name: 'Coffee maker', quantity: 1, subtotalMinor: 7346, totalMinor: 7346, soldTotalMinor: 7346,
        subtotalTaxMinor: 1543, taxMinor: 1543, soldTaxMinor: 1543, taxLines: [{ ...vat, amountMinor: 1543 }] },
    ],
    taxLines: [{ ...reduced, label: 'Reduced', amountMinor: 172 }, { ...vat, label: 'IVA', amountMinor: 1543 }],
  };

  it('B5 puts the rounding difference in the largest tax row when prices exclude tax', () => {
    const sold = asSold(b5);
    expect(sold).toMatchObject({ totalMinor: 11280, taxMinor: 1801, taxLines: [{ amountMinor: 172 }, { amountMinor: 1629 }] });
    expect(sold.taxLines.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(sold.taxMinor);
  });

  it('B10 finds the largest tax row when it comes first', () => {
    const sold = asSold({ ...b5, taxLines: [b5.taxLines[1]!, b5.taxLines[0]!] });
    expect(sold).toMatchObject({ taxMinor: 1801, taxLines: [{ amountMinor: 1629 }, { amountMinor: 172 }] });
  });

  it('B6 keeps the summed tax when prices include tax', () => {
    expect(asSold({ ...b5, pricesIncludeTax: true })).toMatchObject({
      totalMinor: 11280, taxMinor: 1802, taxLines: [{ amountMinor: 172 }, { amountMinor: 1630 }],
    });
  });

  it('B7 allows exactly one minor unit per line, fee and shipping row', () => {
    const within = { ...a5, payments: [{ method: 'cash', amountMinor: 1227 }] };
    const beyond = { ...a5, payments: [{ method: 'cash', amountMinor: 1228 }] };
    expect(asSold(within)).toMatchObject({ totalMinor: 1227, lines: [{ totalMinor: 413 }] });
    expect(asSold(beyond)).toBe(beyond);
  });

  it('B8 leaves unpaid and partly paid orders alone', () => {
    const unpaid = { ...a1, payments: [] };
    const partlyPaid = { ...a1, payments: [{ method: 'cash', amountMinor: 250 }] };
    expect(asSold(unpaid)).toBe(unpaid);
    expect(asSold(partlyPaid)).toBe(partlyPaid);
  });

  it('B9 uses the payment total without adding tax to an untaxed sale', () => {
    const order = { ...a1, pricesIncludeTax: false, lines: [shirt], payments: [{ method: 'cash', amountMinor: 2001 }] };
    expect(asSold(order)).toMatchObject({ totalMinor: 2001, taxMinor: 0 });
  });

  it.each([
    ['A1', a1], ['A2', a2], ['A3', a3], ['A4', a4], ['A5', a5], ['A6', a6], ['A8', a8], ['B5', b5],
  ] as const)('%s both builders show the amount paid at the sale', (_, order) => {
    const config = { storeName: 'Shop' };
    const paid = order.payments[0]!.amountMinor;
    expect(buildReceiptDataFromStoreOrder(order, config).totals.totalMinor).toBe(paid);
    expect(wcposSourceFromStoreOrder(order, config).totalMinor).toBe(paid);
  });
});
