import { expect, it } from 'vitest';
import { cashDifference } from '../reports/cash-difference';

it.each([
  [{ cash: 150 }, { cash: 1000 }, { cash: 975 }, 150],
  [{ cash: 0 }, { cash: 1000 }, { cash: 975 }, 0],
  [{}, { cash: 1000 }, { cash: 975 }, -25],
  [{}, { cash: 1000 }, { cash: 1040 }, 40],
  [{}, { cash: 1000 }, {}, -1000],
  [{}, {}, { cash: 975 }, 0],
  [{}, {}, {}, 0],
  [{ cash: -30 }, {}, { cash: 975 }, -30],
] as const)('variance %j, expected %j, counted %j gives %i', (variance, expected, counted, result) => {
  expect(cashDifference({ variance, expected, counted })).toBe(result);
});
