import * as React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { salesFigures, type ReportOrder, type SalesFigures } from '@tallyui/pos';
import { SalesCards } from '../reports';

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) => (
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />
  ));
  return { ...actual, View: withClass(actual.View), useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }) };
});
afterEach(cleanup);

const range = { from: '2026-11-11', to: '2026-11-11' };
const order: ReportOrder = {
  id: 'a', at: '2026-11-11T09:00:00Z', inStore: true, totalMinor: 2520, taxMinor: 420, discountMinor: 0,
  payments: [{ method: 'cash', amountMinor: 2520 }], taxes: [], refunds: [],
  lines: [{ key: 'p1', name: 'Tea', quantity: 6, netMinor: 2100, taxMinor: 420, brand: { id: 'acme', name: 'Acme' } }],
};
const base = salesFigures({ orders: [order], range, timezone: 'UTC' });
const { margin } = base.categories[0];
const figures: SalesFigures = {
  ...base,
  payments: {
    ...base.payments,
    rows: [
      { method: 'cash', label: 'Cash', amountMinor: 720, orders: 1 },
      { method: 'card', label: 'Card', amountMinor: 600, orders: 1 },
      { method: 'bank', label: 'Bank', amountMinor: 480, orders: 1 },
      { method: 'credit', label: 'Credit', amountMinor: 360, orders: 1 },
      { method: 'gift', label: 'Gift', amountMinor: 240, orders: 1 },
      { method: 'cheque', label: 'Cheque', amountMinor: 120, orders: 1 },
    ],
  },
  categories: [
    { key: 'tea', name: 'Tea', quantity: 1, netMinor: 600, margin },
    { key: 'coffee', name: 'Coffee', quantity: 1, netMinor: 500, margin },
    { key: 'juice', name: 'Juice', quantity: 1, netMinor: 400, margin },
    { key: 'milk', name: 'Milk', quantity: 1, netMinor: 300, margin },
    { key: 'water', name: 'Water', quantity: 1, netMinor: 200, margin },
    { key: 'soda', name: 'Soda', quantity: 1, netMinor: 100, margin },
  ],
  brands: [
    { key: 'a', name: 'Acme', quantity: 1, netMinor: 500, margin },
    { key: 'b', name: 'Bee', quantity: 1, netMinor: 400, margin },
    { key: 'c', name: 'Cove', quantity: 1, netMinor: 300, margin },
    { key: 'd', name: 'Dale', quantity: 1, netMinor: 150, margin },
    { key: 'e', name: 'Elm', quantity: 1, netMinor: 100, margin },
    { key: 'f', name: 'Fern', quantity: 1, netMinor: 50, margin },
  ],
  cashiers: [
    { key: 'Amy', orders: 1, amountMinor: 720, share: 6 / 21 },
    { key: 'Ben', orders: 1, amountMinor: 600, share: 5 / 21 },
    { key: 'Cal', orders: 1, amountMinor: 480, share: 4 / 21 },
    { key: 'Dee', orders: 1, amountMinor: 360, share: 3 / 21 },
    { key: 'Eve', orders: 1, amountMinor: 240, share: 2 / 21 },
    { key: 'Flo', orders: 1, amountMinor: 120, share: 1 / 21 },
  ],
  taxes: [
    { key: 'a', label: 'Tax A', ratePpm: 200000, taxMinor: 120, netMinor: 600 },
    { key: 'b', label: 'Tax B', ratePpm: 200000, taxMinor: 100, netMinor: 500 },
    { key: 'c', label: 'Tax C', ratePpm: 200000, taxMinor: 80, netMinor: 400 },
    { key: 'd', label: 'Tax D', ratePpm: 200000, taxMinor: 60, netMinor: 300 },
    { key: 'e', label: 'Tax E', ratePpm: 200000, taxMinor: 40, netMinor: 200 },
    { key: 'f', label: 'Tax F', ratePpm: 200000, taxMinor: 20, netMinor: 100 },
  ],
};

const foldedIds = ['payments', 'categories', 'brands', 'cashiers'];
const swatches = ['bg-c1', 'bg-c2', 'bg-c3', 'bg-c4', 'bg-c5', 'bg-c5'];
const taxSwatches = ['bg-c1', 'bg-c2', 'bg-c3', 'bg-c4', 'bg-c5', 'bg-c1'];
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const legendClasses = (id: string, i: number) => classes(screen.getByTestId(`card-${id}-legend-${i}`).firstElementChild!);
const renderCards = () => render(<SalesCards figures={figures} currency="EUR" cashierName={(id) => id} />);
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });

describe('Sales card swatches', () => {
  it.each(foldedIds)('RS1: %s legend uses the chart palette and c5 for Other', (id) => {
    renderCards();
    swatches.forEach((colour, i) => {
      const row = legendClasses(id, i);
      expect(row).toContain(colour);
      for (const old of ['bg-muted-foreground', 'bg-primary', 'bg-info', 'bg-success', 'bg-warning', 'bg-destructive']) {
        expect(row).not.toContain(old);
      }
    });
    expect(within(screen.getByTestId(`card-${id}-legend-5`)).getByText('Other')).toBeTruthy();
  });

  it('RS1: taxes cycle the chart palette and show every rate', () => {
    renderCards();
    taxSwatches.forEach((colour, i) => {
      expect(legendClasses('taxes', i).filter((name) => name.startsWith('bg-'))).toEqual([colour]);
    });
    expect(screen.getByTestId('card-taxes-legend-5').textContent).toContain('Tax F');
    expect(screen.getByTestId('card-taxes').textContent).not.toContain('Other');
  });

  it.each([...foldedIds, 'taxes'])('RS2: %s bar segments match their legend swatches', (id) => {
    renderCards();
    const expected = id === 'taxes' ? taxSwatches : swatches;
    expected.forEach((colour, i) => {
      const segment = classes(screen.getByTestId(`card-${id}-bar-${i}`));
      expect(segment).toContain(colour);
      expect(segment.filter((name) => name.startsWith('bg-'))).toEqual(legendClasses(id, i).filter((name) => name.startsWith('bg-')));
    });
  });

  it('RS3: the five figures retain their original text', () => {
    renderCards();
    expect(screen.getByTestId('card-payments-figure').textContent).toBe(money(2520));
    expect(screen.getByTestId('card-categories-figure').textContent).toBe(money(2100));
    expect(screen.getByTestId('card-brands-figure').textContent).toBe(money(1500));
    expect(screen.getByTestId('card-cashiers-figure').textContent).toBe('6');
    expect(screen.getByTestId('card-taxes-figure').textContent).toBe(money(420));
  });

  it('RS4: Where sold keeps the first chart colour for the in-store channel', () => {
    render(<SalesCards figures={base} currency="EUR" />);
    expect(legendClasses('where-sold', 0)).toContain('bg-c1');
  });

  it('RS5: a zero payment keeps its legend row without shifting later bar indices', () => {
    const rows = figures.payments.rows.map((row) => row.method === 'bank' ? { ...row, amountMinor: 0 } : row);
    render(<SalesCards figures={{ ...figures, payments: { ...figures.payments, rows } }} currency="EUR" />);
    expect(screen.queryByTestId('card-payments-bar-2')).toBeNull();
    expect(screen.getByTestId('card-payments-legend-2')).toBeTruthy();
    expect(classes(screen.getByTestId('card-payments-bar-3'))).toContain('bg-c4');
    expect(legendClasses('payments', 3)).toContain('bg-c4');
  });
});
