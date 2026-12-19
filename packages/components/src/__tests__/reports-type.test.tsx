import * as React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures, type ReportOrder } from '@tallyui/pos';
import type { SalesFilters } from '../reports/filters-bar';
import { SalesHero } from '../reports/hero';
import { SalesCards } from '../reports';

// v2 parity: the hero chart is h-56 (v2 reports/hero/index.tsx:582) and the cards use v2's type ladder
// (reports/cards/card.tsx head, primitives.tsx StatGrid).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }), View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});
afterEach(cleanup);

const range = { from: '2026-11-11', to: '2026-11-11' };
const order = (id: string, at: string, totalMinor: number): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }],
});
const figures = salesFigures({
  orders: [order('a', '2026-11-11T09:00:00Z', 1500), order('b', '2026-11-11T10:00:00Z', 1000)],
  range, compare: { from: '2026-11-10', to: '2026-11-10' }, timezone: 'UTC',
});
const filters: SalesFilters = { preset: 'today', range, compare: 'previous', status: 'done', cashierId: null, registerId: null };
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];

function expectHead() {
  const figure = classes(screen.getByTestId('card-orders-figure'));
  expect(figure).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'tabular-nums']));
  expect(figure).not.toContain('text-lg');
  const name = classes(within(screen.getByTestId('card-orders')).getByText('Orders'));
  expect(name).toEqual(expect.arrayContaining(['text-base', 'text-muted-foreground']));
  expect(name).not.toContain('text-sm');
}

describe('Reports hero chart height and card type (v2)', () => {
  it('T1: the hero chart is h-56', () => {
    render(<SalesHero figures={figures} filters={filters} onFiltersChange={vi.fn()} currency="EUR" />);
    const chart = classes(screen.getByTestId('hero-chart'));
    expect(chart).toContain('h-56');
    expect(chart).not.toContain('h-40');
  });

  it('T2: the pressable card head uses body type for the name and a semibold tabular figure', () => {
    render(<SalesCards figures={figures} currency="EUR" onOpenCard={vi.fn()} />);
    expect(screen.getByTestId('card-orders-open')).toBeTruthy();
    expectHead();
  });

  it('T3: the plain card head uses the same type', () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    expect(screen.queryByTestId('card-orders-open')).toBeNull();
    expectHead();
  });

  it('T4: a stat grid cell has a key label over a regular tabular body value', () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    const valueEl = screen.getByTestId('card-orders-median');
    const value = classes(valueEl);
    expect(value).toEqual(expect.arrayContaining(['text-base', 'tabular-nums']));
    expect(value).not.toContain('font-medium');
    expect(value).not.toContain('text-sm');
    const labelEl = within(screen.getByTestId('card-orders')).getByText('Median');
    const label = classes(labelEl);
    expect(label).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
    expect(label).not.toContain('text-xs');
    const cell = valueEl.parentElement as HTMLElement;
    expect(cell.contains(labelEl)).toBe(true);
    expect(classes(cell)).toEqual(expect.arrayContaining(['gap-1', 'pr-2', 'basis-1/3']));
    expect(classes(cell.parentElement as HTMLElement)).toContain('gap-y-3');
  });

  // v2 reports/hero/index.tsx:180 and :198.
  it('T6: the hero total and its companions are tabular', () => {
    render(<SalesHero figures={figures} filters={filters} onFiltersChange={vi.fn()} currency="EUR" />);
    expect(classes(screen.getByTestId('hero-total'))).toEqual(expect.arrayContaining(['text-4xl', 'font-bold', 'tabular-nums']));
    for (const id of ['hero-orders', 'hero-average', 'hero-items']) {
      expect(classes(screen.getByTestId(id))).toEqual(expect.arrayContaining(['text-2xl', 'font-semibold', 'tabular-nums']));
    }
  });
});
