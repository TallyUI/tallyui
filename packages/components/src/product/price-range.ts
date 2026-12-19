import type { Money } from '@tallyui/core';

/** The lowest and highest variant prices as v2's Products screen draws them
 *  (packages/core/src/screens/main/components/product/variable-price.tsx):
 *  one formatted price when they match, else [min, max]. */
export function priceRangeParts(range: { min: Money; max: Money }, format: (money: Money) => string): string[] {
  return range.min.amount === range.max.amount && range.min.currency === range.max.currency
    ? [format(range.min)]
    : [format(range.min), format(range.max)];
}

// v2's variable-price.tsx uses <Text> - </Text> between the two prices.
export const PRICE_RANGE_SEPARATOR = ' - ';

// v2's phone Products row (products/row.tsx) draws an en dash between the two prices, spaced by the row's gap.
export const PHONE_PRICE_RANGE_SEPARATOR = '–';
