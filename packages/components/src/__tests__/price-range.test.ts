import { expect, it } from 'vitest';
import type { Money } from '@tallyui/core';
import { PRICE_RANGE_SEPARATOR, priceRangeParts } from '../product/price-range';

const format = (m: Money) => `€${m.amount.toFixed(2)}`;

it('PR1: differing amounts give the lowest then the highest', () => {
  const range = { min: { amount: 25, currency: 'EUR' }, max: { amount: 28, currency: 'EUR' } };
  expect(priceRangeParts(range, format)).toEqual(['€25.00', '€28.00']);
});

it('PR2: matching amounts give one price', () => {
  const range = { min: { amount: 25, currency: 'EUR' }, max: { amount: 25, currency: 'EUR' } };
  expect(priceRangeParts(range, format)).toEqual(['€25.00']);
});

it("PR3: the separator is v2's spaced hyphen", () => {
  expect(PRICE_RANGE_SEPARATOR).toBe(' - ');
});
