import { expect, it } from 'vitest';
import type { StoreTaxRate } from '@tallyui/core';
import { provinceKey, provinceRates, provinceTaxRatesPpm, resolveMedusaRates } from './tax-provinces';

const location = { country: 'de', region: 'de-by' };
const by = { id: 'txr_by', name: 'DE-BY VAT', rate: '18', location };
const food = { reference: 'product_type', referenceId: 'ptyp_food' };
const book = { reference: 'product', referenceId: 'prod_book' };
const byFood = { ...by, id: 'txr_byfood', rate: '9', rules: [food] };
const byBook = { ...by, id: 'txr_bybook', rate: '10', rules: [book] };

function rates(province: StoreTaxRate[], combinable = '', defaultId = 'txr_by') {
  const country = { country: 'de' };
  return provinceRates({
    currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 },
    pricingContext: { tax_country: 'de', tax_province: 'de-by', tax_province_default: defaultId, tax_country_default: 'txr_de', tax_combinable: combinable },
    allTaxRates: [
      { ...by, id: 'txr_de', rate: '19', location: country },
      { ...byFood, id: 'txr_food', rate: '7', location: country },
      { ...byBook, id: 'txr_cbook', rate: '5', location: country }, ...province,
    ],
  })!;
}

it('P-R3: a province type rule outranks a country product rule', () => {
  const list = rates([by, byFood]);
  expect(provinceKey(list, book.referenceId, food.referenceId)).toBe('override:txr_byfood');
  expect(provinceTaxRatesPpm(list)).toEqual({ default: 180000, 'override:txr_byfood': 90000 });
});

it('P-R4: a province product rule outranks an earlier province type rule', () => {
  const list = rates([by, byFood, byBook]);
  expect(resolveMedusaRates(list, book.referenceId, food.referenceId).winner?.id).toBe('txr_bybook');
});

it('P-R5: a combinable province type rule adds the best matching country rate', () => {
  const list = rates([by, byFood], 'txr_byfood');
  expect(provinceKey(list, 'prod_apple', food.referenceId)).toBe('override:txr_byfood+txr_food');
  expect(provinceKey(list, book.referenceId, food.referenceId)).toBe('override:txr_byfood+txr_cbook');
  expect(provinceTaxRatesPpm(list)).toEqual({ default: 180000, 'override:txr_byfood+txr_food': 160000,
    'override:txr_byfood+txr_cbook': 140000, 'override:txr_byfood+txr_de': 280000 });
});

it('P-R6: without a province candidate, the country rules and default apply', () => {
  const list = rates([], '', '');
  expect(provinceKey(list, book.referenceId, food.referenceId)).toBe('override:txr_cbook');
  expect(provinceKey(list, undefined, food.referenceId)).toBe('override:txr_food');
  expect(provinceKey(list, 'plain', undefined)).toBeUndefined();
  expect(provinceTaxRatesPpm(list)).toEqual({ default: 190000, 'override:txr_food': 70000, 'override:txr_cbook': 50000 });
});

it('P-R7: province rules on the same type pick the lowest id in either order', () => {
  const list = rates([by, byFood, { ...byFood, id: 'txr_byaaa' }]);
  for (const order of [list, [...list].reverse()]) {
    expect(provinceKey(order, undefined, food.referenceId)).toBe('override:txr_byaaa');
  }
});

it('P-R8: without a province candidate, tied country product rules pick the lowest id in either order', () => {
  const list = rates([{ ...byBook, id: 'txr_cbaa', location: { country: 'de' } }], '', '');
  for (const order of [list, [...list].reverse()]) {
    expect(provinceKey(order, book.referenceId, undefined)).toBe('override:txr_cbaa');
  }
});

it('P-R9: a combinable province winner adds the lowest tied country product rate id in either order', () => {
  const list = rates([byFood, { ...byBook, id: 'txr_cbaa', location: { country: 'de' } }], 'txr_byfood');
  for (const order of [list, [...list].reverse()]) {
    expect(provinceKey(order, book.referenceId, food.referenceId)).toBe('override:txr_byfood+txr_cbaa');
  }
});

it('P-R10: a province type rule beats a country product rule with a lower id', () => {
  const list = rates([{ ...byFood, id: 'txr_zzz' }]);
  expect(provinceKey(list, book.referenceId, food.referenceId)).toBe('override:txr_zzz');
});
