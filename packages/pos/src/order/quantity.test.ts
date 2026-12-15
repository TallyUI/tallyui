import * as core from '@tallyui/core';
import { expect, it } from 'vitest';
import { addQuantities, isValidQuantity, lineGrossMinor, QUANTITY_PLACES } from './quantity';

it('re-exports the shared core quantity helpers', () => {
  expect(QUANTITY_PLACES).toBe(core.QUANTITY_PLACES);
  expect(isValidQuantity).toBe(core.isValidQuantity);
  expect(lineGrossMinor).toBe(core.lineGrossMinor);
  expect(addQuantities).toBe(core.addQuantities);
});
