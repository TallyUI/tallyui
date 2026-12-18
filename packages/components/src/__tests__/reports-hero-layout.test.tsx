import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures, type ReportOrder } from '@tallyui/pos';
import type { SalesFilters } from '../reports/filters-bar';
import { SalesHero } from '../reports/hero';

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});
afterEach(() => { cleanup(); dimensions = wide; });

const day = { from: '2026-11-11', to: '2026-11-11' };
const yesterday = { from: '2026-11-10', to: '2026-11-10' };
const order = (id: string, at: string, totalMinor: number): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }],
});
const orders = [
  order('a', '2026-11-11T09:00:00Z', 1500),
  order('b', '2026-11-11T10:00:00Z', 1000),
  order('c', '2026-11-10T09:00:00Z', 2000),
];
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
function setup(value = filters) {
  const onFiltersChange = vi.fn();
  const figures = salesFigures({ orders, range: value.range, compare: yesterday, timezone: 'UTC' });
  render(<SalesHero figures={figures} filters={value} onFiltersChange={onFiltersChange} currency="EUR" />);
  return onFiltersChange;
}
const get = (id: string) => screen.getByTestId(id);
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];

describe('SalesHero layout and comparison', () => {
  it('wide: puts the gross and its change beside the three companions', () => {
    setup();
    const figures = get('hero-figures');
    const figure = get('hero-figure');
    const companions = get('hero-companions');
    expect(classes(figures)).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'justify-between']));
    expect(classes(companions)).toEqual(expect.arrayContaining(['flex-row', 'flex-1']));
    expect(figures.children[0]).toBe(figure);
    expect(figures.children[1]).toBe(companions);
    expect(figure.children[0]).toBe(get('hero-total'));
    expect(figure.children[1]).toBe(get('hero-delta'));
    for (const id of ['hero-orders', 'hero-average', 'hero-items']) {
      expect(companions.contains(get(id))).toBe(true);
      expect(figure.contains(get(id))).toBe(false);
    }
    expect(classes(get('hero-orders'))).toEqual(expect.arrayContaining(['text-2xl', 'font-semibold']));
    expect(classes(get('hero-delta'))).toContain('font-semibold');
    expect(classes(get('hero-orders-delta'))).toContain('font-semibold');
  });

  it('phone: stacks the gross above a row of companions', () => {
    dimensions = phone;
    setup();
    expect(classes(get('hero-figures'))).toContain('gap-5');
    expect(classes(get('hero-figures'))).not.toContain('flex-row');
    expect(classes(get('hero-companions'))).toContain('flex-row');
    expect(classes(get('hero-companions'))).not.toContain('flex-1');
  });

  it('opens the daily comparison pill and closes the menu after changing the comparison', () => {
    const onFiltersChange = setup();
    const pill = get('hero-compare');
    expect(classes(pill)).toContain('rounded-full');
    expect(classes(pill)).not.toContain('rounded-md');
    expect(pill.getAttribute('role')).toBe('button');
    expect(screen.queryByTestId('hero-compare-previous')).toBeNull();
    fireEvent.click(pill);
    expect(get('hero-compare-week').getAttribute('aria-checked')).toBe('false');
    expect(get('hero-compare-previous').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(get('hero-compare-week'));
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, compare: 'week' });
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
  });

  it('closes the menu without changing filters when choosing the current comparison', () => {
    const onFiltersChange = setup();
    fireEvent.click(get('hero-compare'));
    fireEvent.click(get('hero-compare-previous'));
    expect(onFiltersChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
  });

  it('shows a dimmed, non-interactive comparison pill for a week', () => {
    const onFiltersChange = setup({ ...filters, preset: 'thisWeek', range: { from: '2026-11-09', to: day.to } });
    const pill = get('hero-compare');
    expect(pill.textContent).toBe('vs the week before');
    expect(classes(pill)).toEqual(expect.arrayContaining(['rounded-full', 'opacity-60']));
    expect(pill.hasAttribute('role')).toBe(false);
    fireEvent.click(pill);
    expect(screen.queryByTestId('hero-compare-menu')).toBeNull();
    expect(onFiltersChange).not.toHaveBeenCalled();
  });
});
