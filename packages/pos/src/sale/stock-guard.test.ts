import type { StockLevel } from '@tallyui/core';
import { describe, expect, it } from 'vitest';
import { stockRefusal, stockWarning } from './stock-guard';

describe('stockRefusal', () => {
  it.each<[StockLevel | undefined, number, string | null]>([
    [undefined, 1, "Stock for Shirt hasn't loaded on this device yet. Try again in a moment."],
    [{ status: 'out_of_stock' }, 1, 'Shirt out of stock'],
    [{ status: 'unknown' }, 1, null],
    [{ status: 'backorder' }, 1, null],
    [{ status: 'in_stock', quantity: 2 }, 2, null],
    [{ status: 'in_stock', quantity: 0.3 }, 0.1 + 0.2, null],
    [{ status: 'in_stock', quantity: 3 }, 3.0000004, 'Only 3 available for Shirt'],
    [{ status: 'in_stock', quantity: 2 }, 3, 'Only 2 available for Shirt'],
    [{ status: 'in_stock', quantity: 2, backorders: 'no' }, 3, 'Only 2 available for Shirt'],
    [{ status: 'in_stock', quantity: 2, backorders: 'notify' }, 3, null],
    [{ status: 'in_stock', quantity: 2, backorders: 'yes' }, 3, null],
    [{ status: 'out_of_stock', quantity: 0 }, 1, 'Only 0 available for Shirt'],
    [{ status: 'backorder', quantity: -3 }, 1, null],
    [{ status: 'out_of_stock', quantity: -3, backorders: 'no' }, 1, 'Only 0 available for Shirt'],
  ])('stock %j with %i requested returns %s', (stock, requested, expected) => {
    expect(stockRefusal(stock, requested, 'Shirt')).toBe(expected);
  });
});

describe('stockWarning', () => {
  it.each<[StockLevel | undefined, number, 'backorder' | null]>([
    [{ status: 'in_stock', quantity: 2, backorders: 'notify' }, 3, 'backorder'],
    [{ status: 'in_stock', quantity: 2, backorders: 'yes' }, 3, null],
    [{ status: 'in_stock', quantity: 2, backorders: 'no' }, 3, null],
    [{ status: 'in_stock', quantity: 2, backorders: 'notify' }, 2, null],
    [{ status: 'in_stock', quantity: 0.3, backorders: 'notify' }, 0.1 + 0.2, null],
    [{ status: 'in_stock', quantity: 3, backorders: 'notify' }, 3.0000004, 'backorder'],
    [{ status: 'backorder' }, 5, null],
    [{ status: 'backorder', quantity: 2 }, 3, null],
    [{ status: 'unknown', backorders: 'notify' }, 1, null],
    [undefined, 1, null],
  ])('stock %j with %s requested returns %s', (stock, requested, expected) => {
    expect(stockWarning(stock, requested)).toBe(expected);
  });
});
