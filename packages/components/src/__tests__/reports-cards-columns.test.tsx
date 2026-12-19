import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LayoutChangeEvent } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { salesFigures, type ReportOrder } from '@tallyui/pos';
import { SalesCards, type SalesCardId } from '../reports';

// v2 parity (reports/cards/index.tsx:37-95): the card section measures itself and lays out 3 columns from
// 1000 px, 2 from 600 px, else 1, in fixed cells. jsdom fires no onLayout, so the mocked View hands
// sales-cards' onLayout to the test, and the window size is mutable.
const rn = vi.hoisted(() => ({ width: 1280, height: 800, layout: undefined as ((event: LayoutChangeEvent) => void) | undefined }));
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; testID?: string; onLayout?: (event: LayoutChangeEvent) => void }, ref) => {
    if (props.testID === 'sales-cards') rn.layout = props.onLayout;
    return <Base ref={ref} {...props} dataSet={{ class: props.className }} />;
  });
  return { ...actual, useWindowDimensions: () => ({ width: rn.width, height: rn.height, scale: 1, fontScale: 1 }),
    View: withClass(actual.View), Text: withClass(actual.Text), Pressable: withClass(actual.Pressable) };
});
beforeEach(() => {
  rn.width = 1280;
  rn.height = 800;
  rn.layout = undefined;
});
afterEach(cleanup);

const ORDER: SalesCardId[] = ['orders', 'payments', 'where-sold', 'products', 'categories', 'brands', 'cashiers', 'taxes', 'refunds'];
const range = { from: '2026-11-11', to: '2026-11-11' };
// A branded line, so all nine cards show (Brands needs a brand or a cost).
const order: ReportOrder = {
  id: 'a', at: '2026-11-11T09:00:00Z', totalMinor: 1200, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: 'p1', name: 'Tea', quantity: 2, netMinor: 1200, taxMinor: 0, brand: { id: 'acme', name: 'Acme' } }],
};
const figures = salesFigures({ orders: [order], range, timezone: 'UTC' });
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const row = (n: number) => screen.getByTestId(`sales-cards-row-${n}`);
const cells = (n: number) => Array.from(row(n).children);
const cardIn = (cell: Element) => cell.firstElementChild?.getAttribute('data-testid') ?? null;
const layout = (width: number) => act(() => rn.layout!({ nativeEvent: { layout: { x: 0, y: 0, width, height: 500 } } } as LayoutChangeEvent));

describe('Sales cards columns (v2)', () => {
  it('C1: before layout, a 1280 window gives three cards a row', () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    for (const n of [0, 1, 2]) expect(cells(n)).toHaveLength(3);
    expect(screen.queryByTestId('sales-cards-row-3')).toBeNull();
    expect(cells(0).map(cardIn)).toEqual(['card-orders', 'card-payments', 'card-where-sold']);
  });

  it('C2: before layout, a phone window gives one card a row', () => {
    rn.width = 360;
    rn.height = 740;
    render(<SalesCards figures={figures} currency="EUR" />);
    for (let n = 0; n < 9; n++) {
      expect(cells(n)).toHaveLength(1);
      expect(cardIn(cells(n)[0])).toBe(`card-${ORDER[n]}`);
    }
    expect(screen.queryByTestId('sales-cards-row-9')).toBeNull();
  });

  it("C3: the measured width picks the columns at v2's thresholds", () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    expect(rn.layout).toBeTypeOf('function');
    for (const [width, columns] of [[999, 2], [1000, 3], [599, 1], [600, 2]] as const) {
      layout(width);
      expect(cells(0), `width ${width}`).toHaveLength(columns);
    }
  });

  it('C4: a short last row keeps empty cells', () => {
    render(<SalesCards figures={figures} currency="EUR" hide={['refunds']} />);
    layout(1200);
    const visible = ORDER.filter((id) => id !== 'refunds');
    expect(visible).toHaveLength(8);
    expect(screen.queryByTestId('sales-cards-row-3')).toBeNull();
    const last = cells(2);
    expect(last).toHaveLength(3);
    expect(last.slice(0, 2).map(cardIn)).toEqual([`card-${visible[6]}`, `card-${visible[7]}`]);
    expect(last[2].childElementCount).toBe(0);
    expect(screen.getByTestId('sales-cards-cell-2-2')).toBe(last[2]);
    for (const n of [0, 1, 2]) {
      for (const cell of cells(n)) expect(classes(cell)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
    }
  });

  it('C5: a card has no minimum width', () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    const card = classes(screen.getByTestId('card-orders'));
    expect(card).toContain('flex-1');
    expect(card).not.toContain('min-w-72');
  });

  it("C6: a column change keeps each card's node", () => {
    render(<SalesCards figures={figures} currency="EUR" />);
    layout(1280);
    const node = screen.getByTestId('card-products');
    layout(700);
    expect(node.getAttribute('data-testid')).toBe('card-products');
    expect(screen.getByTestId('card-products')).toBe(node);
    expect(cardIn(cells(1)[1])).toBe('card-products');
  });

  it("C7: a press on a card's head after a column change opens that card", () => {
    const onOpenCard = vi.fn();
    render(<SalesCards figures={figures} currency="EUR" onOpenCard={onOpenCard} />);
    layout(1280);
    const head = screen.getByTestId('card-products-open');
    layout(700);
    fireEvent.click(head);
    expect(onOpenCard).toHaveBeenCalledTimes(1);
    expect(onOpenCard).toHaveBeenCalledWith('products');
  });
});
