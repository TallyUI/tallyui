import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf } from '@tallyui/core';
import { Tender } from '../sale/tender';
import { tenderTileColumns } from '../sale/tender-pane';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
// Record the className prop before react-native-web filters it; keep the real Pressable.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const Pressable: React.ElementType = rn.Pressable;
  return { ...rn, useWindowDimensions: () => dimensions, Pressable: React.forwardRef((props: { className?: string }, ref) => (
    <Pressable ref={ref} {...props} dataSet={{ class: props.className }} />
  )) };
});

afterEach(() => { cleanup(); dimensions = tablet; });

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
function start(priceMinor: number, method: 'cash' | 'external' = 'cash', methods?: Parameters<typeof Tender>[0]['methods']) {
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} methods={methods} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, priceMinor));
  act(() => sale.startTender(method));
}

describe('Tender method tiles', () => {
  it('draws each method as a tile with its icon and title', () => {
    start(2500);
    const cash = within(screen.getByTestId('tender-method-cash'));
    const external = within(screen.getByTestId('tender-method-external'));
    expect(cash.getByText('Cash')).toBeTruthy();
    expect(cash.getByTestId('tender-method-cash-icon')).toBeTruthy();
    expect(external.getByText('Card terminal')).toBeTruthy();
    expect(external.getByTestId('tender-method-external-icon')).toBeTruthy();
  });

  it('lays the tiles out in rows of five equal cells', () => {
    start(2500);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(1);
    expect(grid.children[0].children).toHaveLength(5);
  });

  it('lays the tiles out in rows of two on a phone (v2)', () => {
    dimensions = { ...tablet, width: 390, height: 844 };
    start(2500);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(1);
    expect(grid.children[0].children).toHaveLength(2);
  });

  it('fills two rows of two cells with four methods on a phone', () => {
    dimensions = { ...tablet, width: 390, height: 844 };
    const card = paymentMethodOf('external');
    start(2500, 'cash', [paymentMethodOf('cash'), card, { ...card, id: 'voucher' }, { ...card, id: 'transfer' }]);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(2);
    expect(grid.children[0].children).toHaveLength(2);
    expect(grid.children[1].children).toHaveLength(2);
  });

  it('uses five columns from 768 px', () => {
    dimensions = { ...tablet, width: 768 };
    start(2500);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(1);
    expect(grid.children[0].children).toHaveLength(5);
  });

  it('uses two columns on a phone on its side (844 x 390), as v2', () => {
    dimensions = { ...tablet, width: 844, height: 390 };
    start(2500);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(1);
    expect(grid.children[0].children).toHaveLength(2);
  });

  it('uses five columns at 768 x 480', () => {
    dimensions = { ...tablet, width: 768, height: 480 };
    start(2500);
    const grid = screen.getByTestId('tender-methods');
    expect(grid.children).toHaveLength(1);
    expect(grid.children[0].children).toHaveLength(5);
  });

  it('marks the picked tile with a border, not a filled button, and a tap still picks the method', () => {
    start(2500);
    const cash = screen.getByTestId('tender-method-cash');
    const external = screen.getByTestId('tender-method-external');
    expect(cash.getAttribute('aria-selected')).toBe('true');
    expect(external.getAttribute('aria-selected')).toBe('false');
    expect(cash.getAttribute('data-class')?.split(/\s+/)).toContain('border-primary');
    expect(cash.getAttribute('data-class')?.split(/\s+/)).not.toContain('bg-primary');
    fireEvent.click(external);
    expect(external.getAttribute('aria-selected')).toBe('true');
    expect(cash.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByTestId('tender-take').textContent).toBe(`Take ${money(2500)} in Card terminal`);
  });
});

describe('tenderTileColumns', () => {
  it('gives a phone window two columns, whatever the grid width', () => {
    for (const window of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      expect(tenderTileColumns(window)).toBe(2);
      expect(tenderTileColumns(window, 0)).toBe(2);
      expect(tenderTileColumns(window, 1000)).toBe(2);
    }
  });

  it('gives a 360 x 780 phone two columns (v2 TileGrid columns={phone ? 2 : 5})', () => {
    expect(tenderTileColumns({ width: 360, height: 780 }, 328)).toBe(2);
  });

  it('gives a wide window five columns before the grid is measured', () => {
    expect(tenderTileColumns({ width: 1024, height: 768 })).toBe(5);
    expect(tenderTileColumns({ width: 1024, height: 768 }, 0)).toBe(5);
  });

  it('narrows a wide window to three when a tile would be under 96 px (#2180)', () => {
    expect(tenderTileColumns({ width: 1024, height: 768 }, 511)).toBe(3);
    expect(tenderTileColumns({ width: 1024, height: 768 }, 512)).toBe(5);
  });
});
