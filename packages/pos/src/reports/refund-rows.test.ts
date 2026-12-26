import { expect, it } from 'vitest';
import { refundRowAmount } from './refund-rows';

it.each([
  [1000, undefined, 1000],
  [-1000, 'correction', -1000],
  [0, undefined, 0],
  [0, 'correction', 0],
  [-0, undefined, 0],
  [-0, 'correction', 0],
  [1000, 'correction', undefined],
  [-1000, undefined, undefined],
  [NaN, undefined, undefined],
  [10.5, undefined, undefined],
  [Number.MAX_SAFE_INTEGER + 1, undefined, undefined],
  [1000, 'unknown', undefined],
  [-1000, 'unknown', undefined],
  [0, 'unknown', undefined],
] as const)('6 refundRowAmount(%s, %s) returns %s', (amountMinor, kind, expected) => {
  expect(refundRowAmount({ amountMinor, kind: kind as 'correction' | undefined })).toBe(expected);
});
