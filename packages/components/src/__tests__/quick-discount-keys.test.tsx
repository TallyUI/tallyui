import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';
import { PriceForm, quickKeys } from '../sale/price-form';

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => { cleanup(); dimensions = wide; });

const EIGHT = [5, 10, 15, 20, 25, 30, 40, 50];
/** Each drawn row's keys, top to bottom. */
const rows = () => {
  const found: number[][] = [];
  let parent: Element | null = null;
  for (const key of Array.from(screen.getByTestId('price-quick-discounts').querySelectorAll('[data-testid^="price-discount-"]'))) {
    if (key.parentElement !== parent) found.push([]);
    parent = key.parentElement;
    found.at(-1)!.push(Number(key.getAttribute('data-testid')!.slice('price-discount-'.length)));
  }
  return found;
};

describe('quickKeys (WCPOS v2: eight, sorted, each once)', () => {
  it.each([
    ['QK1: each once, smallest first', [20, 10, 5, 10], [5, 10, 20]],
    ['QK2: the eight smallest', [60, 10, 15, 20, 25, 30, 40, 50, 5], EIGHT],
    ['QK3: values that are no percentage are left out before the eight are counted', [0, -5, 150, Number.NaN, Infinity, 100, 12.5], [12.5, 100]],
    ['QK4: an empty list', [], []],
  ])('%s', (_name, list, expected) => {
    const given = Object.freeze([...list]);
    expect(quickKeys(given)).toEqual(expected);
  });
});

describe('the rows the keys are drawn in', () => {
  it.each([
    ['QK5: three keys fill one row', [15, 5, 10], [[5, 10, 15]]],
    ['QK6: four keys fill one row', [5, 10, 15, 20], [[5, 10, 15, 20]]],
    ['QK7: five keys go three to a row', [5, 10, 15, 20, 25], [[5, 10, 15], [20, 25]]],
    ['QK8: eight keys go three to a row', EIGHT, [[5, 10, 15], [20, 25, 30], [40, 50]]],
  ])('%s in PriceForm', (_name, quickDiscounts, expected) => {
    render(<PriceForm lineName="Shirt" currency="EUR" currentMinor={1000} quickDiscounts={quickDiscounts} onApply={vi.fn()} onClose={vi.fn()} />);
    expect(rows()).toEqual(expected);
  });

  it.each([
    ['apply', wide], ['close', wide], ['apply', { ...wide, width: 390, height: 844 }], ['close', { ...wide, width: 390, height: 844 }],
  ] as const)('QK9: eight keys go three to a row in the line popover (%s, %o), and the last one sets its price', (commit, size) => {
    dimensions = size;
    const onApply = vi.fn(() => null);
    render(<><LinePopover kind="price" lineName="Shirt" value={1000} currency="EUR" commit={commit} quickDiscounts={EIGHT} onApply={onApply} /><PortalHost /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
    expect(rows()).toEqual([[5, 10, 15], [20, 25, 30], [40, 50]]);
    fireEvent.click(screen.getByTestId('price-discount-50'));
    fireEvent.click(screen.getByRole('button', { name: commit === 'apply' ? 'Apply' : 'Done' }));
    expect(onApply).toHaveBeenCalledExactlyOnceWith(500);
  });
});
