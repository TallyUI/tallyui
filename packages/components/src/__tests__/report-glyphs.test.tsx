import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SalesFiltersBar, type SalesFilters } from '../reports';
import { DateRangeMenu, rangeLabel } from '../reports/date-range-menu';
import {
  ICON_NAMES, IconSetProvider, ShoppingCartCheckIcon, ShoppingCartIcon, tablerIconSet, UserIcon, UserStarIcon, type IconSet,
} from '../ui';

afterEach(cleanup);

const now = () => new Date('2026-11-10T20:00:00Z');
const today = { preset: 'today' as const, range: { from: '2026-11-11', to: '2026-11-11' } };

it('the cashier pill draws UserStarIcon and the status pill ShoppingCartCheckIcon', () => {
  const set = Object.fromEntries(ICON_NAMES.map((name) => [name, () => <svg data-glyph={name} />])) as IconSet;
  const filters: SalesFilters = { ...today, compare: 'previous', status: 'done', cashierId: null, registerId: null };
  render(
    <IconSetProvider set={set}>
      <SalesFiltersBar filters={filters} onFiltersChange={vi.fn()} timezone="Pacific/Auckland" now={now}
        statusOptions={[{ value: 'done', label: 'Completed & processing' }]}
        cashierOptions={[{ value: 'u1', label: 'Ana' }]} registerOptions={[{ value: 'r1', label: 'Front' }]} />
    </IconSetProvider>,
  );
  expect(screen.getByTestId('sales-filter-cashier-icon').querySelector('[data-glyph="cashier"]')).not.toBeNull();
  expect(screen.getByTestId('sales-filter-status-icon').querySelector('[data-glyph="cartDone"]')).not.toBeNull();
  expect(screen.getByTestId('sales-filter-register-icon').querySelector('[data-glyph="register"]')).not.toBeNull();
});

it('UserStarIcon and ShoppingCartCheckIcon draw distinct default glyphs', () => {
  const drawings = [UserStarIcon, ShoppingCartCheckIcon, UserIcon, ShoppingCartIcon].map((Icon) => {
    const { container } = render(<Icon />);
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute('viewBox')).toBe('0 0 24 24');
    return svgs[0].innerHTML;
  });
  expect(new Set(drawings).size).toBe(4);
});

it("the tabler set draws v2's user-star and shopping-cart-check", () => {
  expect(tablerIconSet.cashier.name).toBe('TablerCashier');
  expect(tablerIconSet.cartDone.name).toBe('TablerCartDone');
  expect(render(<tablerIconSet.cashier />).container.innerHTML).not.toBe(render(<tablerIconSet.customer />).container.innerHTML);
  expect(render(<tablerIconSet.cartDone />).container.innerHTML).not.toBe(render(<tablerIconSet.cart />).container.innerHTML);
});

it('the period reads a weekday for one day', () => {
  const props = { onChange: vi.fn(), timezone: 'Pacific/Auckland', now };
  const { rerender } = render(<DateRangeMenu {...props} value={today} />);
  expect(screen.getByTestId('reports-period').textContent).toBe('Today · Wed 11 Nov');
  rerender(<DateRangeMenu {...props} value={{ preset: 'custom', range: { from: '2026-11-03', to: '2026-11-03' } }} />);
  expect(screen.getByTestId('reports-period').textContent).toBe('Custom range · Tue 3 Nov');
});

it('the period reads the month name for This Month and Last Month', () => {
  const props = { onChange: vi.fn(), timezone: 'Pacific/Auckland', now };
  const { rerender } = render(
    <DateRangeMenu {...props} value={{ preset: 'thisMonth', range: { from: '2026-11-01', to: '2026-11-11' } }} />,
  );
  expect(screen.getByTestId('reports-period').textContent).toBe('This Month · November');
  rerender(<DateRangeMenu {...props} value={{ preset: 'lastMonth', range: { from: '2026-10-01', to: '2026-10-31' } }} />);
  expect(screen.getByTestId('reports-period').textContent).toBe('Last Month · October');
  rerender(<DateRangeMenu {...props} value={{ preset: 'thisMonth', range: { from: '2026-11-01', to: '2026-11-01' } }} />);
  expect(screen.getByTestId('reports-period').textContent).toBe('This Month · November');
});

it('rangeLabel keeps the Orders format', () => {
  expect(rangeLabel(today.range, 'en')).toBe('11 Nov');
});
