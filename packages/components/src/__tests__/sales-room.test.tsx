import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { salesFigures, type ReportOrder, type SalesFigures } from '@tallyui/pos';
import { SalesCards, SalesRoom, type SalesFilters, type SalesRoomProps } from '../reports';

// jsdom's window is 0 wide, and these tests pin the wide bar.
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
}));

const day = { from: '2026-11-11', to: '2026-11-11' };
const yesterday = { from: '2026-11-10', to: '2026-11-10' };
const order = (id: string, at: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const orders = [
  order('a', '2026-11-11T09:00:00Z', 1500, { payments: [{ method: 'cash', amountMinor: 1500 }] }),
  order('b', '2026-11-11T10:00:00Z', 1000),
  order('c', '2026-11-10T09:00:00Z', 2000),
];
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
const text = (testID: string) => screen.getByTestId(testID).textContent;
const money = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
// The cards in document order (they sit in row cells, so not as sales-cards' direct children).
const CARD_ID = /^card-(orders|payments|where-sold|products|categories|brands|cashiers|taxes|refunds)$/;
const shownCards = () => Array.from(screen.getByTestId('sales-cards').querySelectorAll('[data-testid^="card-"]'),
  (el) => el.getAttribute('data-testid')).filter((id) => CARD_ID.test(id ?? ''));

function setup(figures: SalesFigures, props: Partial<SalesRoomProps> = {}) {
  const onFiltersChange = vi.fn();
  const onOpenCard = vi.fn();
  render(
    <SalesRoom figures={figures} filters={filters} onFiltersChange={onFiltersChange} onOpenCard={onOpenCard}
      currency="EUR" timezone="Pacific/Auckland" now={() => new Date('2026-11-10T20:00:00Z')}
      statusOptions={[{ value: 'done', label: 'Completed & processing' }, { value: 'all', label: 'Every status' }]}
      cashierOptions={[{ value: 'u1', label: 'Ana' }]} registerOptions={[{ value: 'r1', label: 'Front' }]} {...props} />,
    { wrapper: ({ children }) => <>{children}<PortalHost /></> },
  );
  return { onFiltersChange, onOpenCard };
}

afterEach(cleanup);

describe('SalesRoom hero', () => {
  it('draws 24 hourly bars for both periods with wall-clock axis labels', () => {
    setup(salesFigures({ orders, range: day, compare: yesterday, timezone: 'UTC', bucket: 'hour' }),
      { now: () => new Date('2026-11-12T20:00:00Z') });
    expect(screen.getByTestId('hero-bar-23')).toBeTruthy();
    expect(screen.queryByTestId('hero-bar-24')).toBeNull();
    expect(screen.getByTestId('hero-bar-compare-23')).toBeTruthy();
    expect(text('hero-axis-start')).toBe('00:00');
    expect(text('hero-axis-end')).toBe('23:00');
  });

  it('cuts the hero chart at the clock it is given', () => {
    setup(salesFigures({ orders, range: day, compare: yesterday, timezone: 'UTC', bucket: 'hour' }));
    expect(screen.getByTestId('hero-bar-9')).toBeTruthy();
    expect(screen.queryByTestId('hero-bar-10')).toBeNull();
    expect(screen.getByTestId('hero-bar-compare-23')).toBeTruthy();
  });

  it('keeps the single daily bar and day label by default', () => {
    setup(salesFigures({ orders, range: day, compare: yesterday, timezone: 'UTC' }));
    expect(screen.getByTestId('hero-bar-0')).toBeTruthy();
    expect(screen.queryByTestId('hero-bar-1')).toBeNull();
    expect(text('hero-axis-start')).not.toBe('00:00');
  });

  it('shows the gross with its change against the comparison and the companions\' differences', () => {
    setup(salesFigures({ orders, range: day, compare: yesterday, timezone: 'UTC' }));
    expect(text('hero-total')).toBe(money(2500));
    expect(text('hero-delta')).toBe('+25.0% vs yesterday');
    expect(text('hero-orders-delta')).toBe('+1');
    expect(text('hero-average-delta')).toBe(`−${money(750)}`);
    expect(screen.getByTestId('hero-bar-compare-0')).toBeTruthy();
  });

  it('shows a dash, not 0%, when the comparison has no orders', () => {
    setup(salesFigures({ orders, range: day, compare: { from: '2026-11-01', to: '2026-11-01' }, timezone: 'UTC' }));
    expect(text('hero-delta')).toBe('—');
    expect(screen.getByTestId('hero-delta').getAttribute('aria-label')).toBe('No comparison');
    expect(text('hero-orders-delta')).toBe('—');
  });
});

describe('SalesRoom cards', () => {
  it('says so when a card has no data, and shows margin as unknown without cost', () => {
    setup(salesFigures({ orders: [], range: day, timezone: 'UTC' }));
    expect(text('card-orders-empty')).toBe('No orders in this period');
    expect(text('card-payments-empty')).toBe('No payments in this period');
    expect(text('card-products-empty')).toBe('No sales in this period');
    cleanup();
    setup(salesFigures({ orders, range: day, timezone: 'UTC' }));
    expect(text('card-orders-margin')).toBe('—');
    expect(text('card-orders-cost-missing')).toBe('Cost missing on 2 of 2 items');
  });

  it("reads 'Every order is left out' when the host left out every order", () => {
    setup(salesFigures({ orders: [], range: day, timezone: 'UTC' }), { allLeftOut: true });
    expect(text('card-orders-empty')).toBe('Every order is left out');
  });

  it('allLeftOut is ignored while the card counts orders', () => {
    setup(salesFigures({ orders, range: day, timezone: 'UTC' }), { allLeftOut: true });
    expect(screen.queryByTestId('card-orders-empty')).toBeNull();
  });

  it('the Orders card shows Median and Largest', () => {
    const figures = salesFigures({ orders, range: day, timezone: 'UTC' });
    setup(figures);
    expect(text('card-orders-median')).toBe(money(1250));
    expect(text('card-orders-largest')).toBe(money(1500));
    cleanup();
    setup({ ...figures, totals: { ...figures.totals, largestMinor: null } });
    expect(text('card-orders-largest')).toBe('—');
    cleanup();
    setup({ ...figures, totals: { ...figures.totals, largestMinor: undefined } });
    expect(text('card-orders-largest')).toBe('—');
  });

  it('opens a card\'s panel from its head', () => {
    const { onOpenCard } = setup(salesFigures({ orders, range: day, timezone: 'UTC' }));
    fireEvent.click(screen.getByTestId('card-payments-open'));
    expect(onOpenCard).toHaveBeenCalledWith('payments');
  });

  it('shows every card by default and Brands only with a brand or a cost', () => {
    setup(salesFigures({ orders, range: day, timezone: 'UTC' }));
    for (const id of ['orders', 'payments', 'where-sold', 'products', 'categories', 'cashiers', 'taxes', 'refunds']) {
      expect(screen.getByTestId(`card-${id}`)).toBeTruthy();
    }
    expect(screen.queryByTestId('card-brands')).toBeNull();
  });

  it('leaves out the cards named in hideCards and keeps the rest in order', () => {
    setup(salesFigures({ orders, range: day, timezone: 'UTC' }), { hideCards: ['categories', 'refunds'] });
    expect(screen.queryByTestId('card-categories')).toBeNull();
    expect(screen.queryByTestId('card-refunds')).toBeNull();
    expect(screen.queryByTestId('card-categories-empty')).toBeNull();
    const shown = shownCards();
    expect(shown).toEqual(['card-orders', 'card-payments', 'card-where-sold', 'card-products', 'card-cashiers', 'card-taxes']);
  });
});

describe('SalesRoom Where sold and Brands cards', () => {
  const brandedOrder = order('b', '2026-11-11T09:00:00Z', 1700, { lines: [
    { key: 'p1', name: 'Tea', quantity: 2, netMinor: 900, taxMinor: 0, brand: { id: 'acme', name: 'Acme' } },
    { key: 'p2', name: 'Jam', quantity: 1, netMinor: 300, taxMinor: 0, brand: { id: 'zest', name: 'Zest' } },
    { key: 'p3', name: 'Bread', quantity: 1, netMinor: 500, taxMinor: 0 },
  ] });

  it('splits gross between in store and online, largest first', () => {
    setup(salesFigures({ orders: [
      order('s', '2026-11-11T09:00:00Z', 1500, { inStore: true, taxMinor: 200 }),
      order('o1', '2026-11-11T10:00:00Z', 400),
      order('o2', '2026-11-11T11:00:00Z', 600),
    ], range: day, timezone: 'UTC' }));
    expect(text('card-where-sold-figure')).toBe(money(2500));
    expect(text('card-where-sold-legend-0')).toContain('In store');
    expect(text('card-where-sold-legend-0')).toContain('1 order');
    expect(text('card-where-sold-legend-0')).not.toContain('1 orders');
    expect(text('card-where-sold-legend-0')).toContain(money(1500));
    expect(text('card-where-sold-legend-1')).toContain('Online');
    expect(text('card-where-sold-legend-1')).toContain('2 orders');
    expect(text('card-where-sold-legend-1')).toContain(money(1000));
    expect(screen.queryByTestId('card-where-sold-legend-2')).toBeNull();
  });

  it('shows Online first when online sold more', () => {
    setup(salesFigures({ orders: [
      order('s', '2026-11-11T09:00:00Z', 300, { inStore: true }),
      order('o', '2026-11-11T10:00:00Z', 900),
    ], range: day, timezone: 'UTC' }));
    expect(text('card-where-sold-legend-0')).toContain('Online');
    expect(text('card-where-sold-legend-1')).toContain('In store');
  });

  it('shows the Where sold empty line with no orders', () => {
    setup(salesFigures({ orders: [], range: day, timezone: 'UTC' }));
    expect(text('card-where-sold-empty')).toBe('No sales in this period');
    expect(text('card-where-sold-figure')).toBe(money(0));
  });

  it('shows Brands over branded lines only', () => {
    setup(salesFigures({ orders: [brandedOrder], range: day, timezone: 'UTC' }));
    expect(text('card-brands-figure')).toBe(money(1200));
    expect(text('card-brands-legend-0')).toContain('Acme');
    expect(text('card-brands-legend-0')).toContain('2 sold');
    expect(text('card-brands-legend-0')).toContain(money(900));
    expect(text('card-brands-legend-1')).toContain('Zest');
    expect(text('card-brands-legend-1')).toContain('1 sold');
    expect(text('card-brands-legend-1')).toContain(money(300));
    expect(screen.queryByTestId('card-brands-legend-2')).toBeNull();
    expect(screen.queryByTestId('card-brands-empty')).toBeNull();
  });

  it('shows Brands with an empty line when lines carry a cost but no brand', () => {
    const costedOrder = order('c', '2026-11-11T09:00:00Z', 800, { lines: [
      { key: 'p1', name: 'Tea', quantity: 1, netMinor: 800, taxMinor: 0, costMinor: 300 },
    ] });
    setup(salesFigures({ orders: [costedOrder], range: day, timezone: 'UTC' }));
    expect(screen.getByTestId('card-brands')).toBeTruthy();
    expect(text('card-brands-empty')).toBe('No brands on these products');
    expect(text('card-brands-figure')).toBe(money(0));
  });

  it('keeps Brands hidden when hideCards names it, even with a brand', () => {
    setup(salesFigures({ orders: [brandedOrder], range: day, timezone: 'UTC' }), { hideCards: ['brands'] });
    expect(screen.queryByTestId('card-brands')).toBeNull();
  });

  it('opens Where sold and Brands by their id', () => {
    const { onOpenCard } = setup(salesFigures({ orders: [brandedOrder], range: day, timezone: 'UTC' }));
    fireEvent.click(screen.getByTestId('card-where-sold-open'));
    fireEvent.click(screen.getByTestId('card-brands-open'));
    expect(onOpenCard).toHaveBeenNthCalledWith(1, 'where-sold');
    expect(onOpenCard).toHaveBeenNthCalledWith(2, 'brands');
  });
});

describe('SalesRoom Cashiers card', () => {
  const at = '2026-11-11T09:00:00Z';

  it('a cashierName prop names the Cashiers card in place of cashierOptions', () => {
    setup(salesFigures({ orders: [order('one', at, 400, { cashierId: 'u7' })], range: day, timezone: 'UTC' }),
      { cashierName: (id) => (id === 'u7' ? 'Mere' : undefined) });
    expect(text('card-cashiers-legend-0')).toContain('Mere');
    cleanup();
    setup(salesFigures({ orders: [order('one', at, 400, { cashierId: 'u1' })], range: day, timezone: 'UTC' }));
    expect(text('card-cashiers-legend-0')).toContain('Ana');
  });

  it('K1 shows named cashiers by gross, their order counts and the number of cashiers', () => {
    setup(salesFigures({ orders: [
      order('one', at, 400, { cashierId: 'u1' }),
      order('two', at, 750, { cashierId: 'u2' }),
      order('three', at, 250, { cashierId: 'u2' }),
    ], range: day, timezone: 'UTC' }), { cashierOptions: [{ value: 'u1', label: 'Ana' }, { value: 'u2', label: 'Sam' }] });
    expect(text('card-cashiers-figure')).toBe('2');
    expect(text('card-cashiers-legend-0')).toContain('Sam');
    expect(text('card-cashiers-legend-0')).toContain('2 orders');
    expect(text('card-cashiers-legend-0')).toContain(money(1000));
    expect(text('card-cashiers-legend-1')).toContain('Ana');
    expect(text('card-cashiers-legend-1')).toContain('1 order');
    expect(text('card-cashiers-legend-1')).not.toContain('1 orders');
    expect(text('card-cashiers-legend-1')).toContain(money(400));
  });

  it('K2 labels both a missing cashier and an unresolved id Unknown', () => {
    setup(salesFigures({ orders: [order('one', at, 700), order('two', at, 400, { cashierId: 'u2' })], range: day, timezone: 'UTC' }));
    expect(text('card-cashiers-legend-0')).toContain('Unknown');
    expect(text('card-cashiers-legend-1')).toContain('Unknown');
  });

  it('K3 shows zero cashiers and the empty line without sales', () => {
    setup(salesFigures({ orders: [], range: day, timezone: 'UTC' }));
    expect(text('card-cashiers-figure')).toBe('0');
    expect(text('card-cashiers-empty')).toBe('No sales in this period');
  });

  it('K4 folds the two smallest of seven cashiers into Other', () => {
    setup(salesFigures({ orders: Array.from({ length: 7 }, (_, index) =>
      order(`order-${index}`, at, (index + 1) * 100, { cashierId: `u${index + 1}` })), range: day, timezone: 'UTC' }));
    expect(text('card-cashiers-figure')).toBe('7');
    expect(text('card-cashiers-legend-5')).toContain('Other');
    expect(text('card-cashiers-legend-5')).toContain(money(300));
    expect(screen.queryByTestId('card-cashiers-legend-6')).toBeNull();
  });

  it('K5 hides Cashiers and keeps the remaining cards in order', () => {
    setup(salesFigures({ orders: [order('one', at, 400, { lines: [
      { key: 'tea', name: 'Tea', quantity: 1, netMinor: 400, taxMinor: 0, costMinor: 100 },
    ] })], range: day, timezone: 'UTC' }), { hideCards: ['cashiers'] });
    expect(screen.queryByTestId('card-cashiers')).toBeNull();
    const shown = shownCards();
    expect(shown).toEqual(['card-orders', 'card-payments', 'card-where-sold', 'card-products', 'card-categories', 'card-brands', 'card-taxes', 'card-refunds']);
  });

  it('K6 opens Cashiers by its id', () => {
    const { onOpenCard } = setup(salesFigures({ orders: [], range: day, timezone: 'UTC' }));
    fireEvent.click(screen.getByTestId('card-cashiers-open'));
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('cashiers');
  });

  it('K7 shows Unknown when SalesCards has no cashierName', () => {
    const figures = salesFigures({ orders: [order('one', at, 400, { cashierId: 'u1' })], range: day, timezone: 'UTC' });
    render(<SalesCards figures={figures} currency="EUR" />);
    expect(text('card-cashiers-legend-0')).toContain('Unknown');
  });

  it('PL1 the Payments legend says 1 order for one order and 2 orders for two', () => {
    setup(salesFigures({ orders: [
      order('p1', at, 1500, { payments: [{ method: 'card', amountMinor: 1500 }] }),
      order('p2', at, 1000, { payments: [{ method: 'card', amountMinor: 1000 }] }),
      order('p3', at, 400, { payments: [{ method: 'cash', amountMinor: 400 }] }),
    ], range: day, timezone: 'UTC' }));
    expect(text('card-payments-legend-0')).toContain('card');
    expect(text('card-payments-legend-0')).toContain('2 orders');
    expect(text('card-payments-legend-1')).toContain('cash');
    expect(text('card-payments-legend-1')).toContain('1 order');
    expect(text('card-payments-legend-1')).not.toContain('1 orders');
  });
});

describe('SalesRoom filters', () => {
  const figures = salesFigures({ orders, range: day, timezone: 'UTC' });
  const choose = (select: string, value: string) => {
    fireEvent.click(screen.getByTestId(select));
    fireEvent.click(screen.getByTestId(`${select}-option-${value}`));
  };

  it('calls back with a preset\'s range in store time', () => {
    const { onFiltersChange } = setup(figures);
    fireEvent.click(screen.getByTestId('sales-filter-period'));
    fireEvent.click(screen.getByTestId('sales-filter-period-thisWeek'));
    expect(onFiltersChange).toHaveBeenCalledWith({ ...filters, preset: 'thisWeek', range: { from: '2026-11-09', to: '2026-11-11' } });
  });

  it('calls back with a custom range picked on the calendar', () => {
    const { onFiltersChange } = setup(figures);
    fireEvent.click(screen.getByTestId('sales-filter-period'));
    fireEvent.click(screen.getByTestId('sales-filter-period-calendar-day-2026-11-02'));
    fireEvent.click(screen.getByTestId('sales-filter-period-calendar-day-2026-11-04'));
    fireEvent.click(screen.getByTestId('sales-filter-period-apply'));
    expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ ...filters, preset: 'custom', range: { from: '2026-11-02', to: '2026-11-04' } });
  });

  it('compares a three-day custom range with the week before', () => {
    const range = { from: '2026-11-09', to: '2026-11-11' };
    setup(salesFigures({ orders, range, timezone: 'UTC' }), { filters: { ...filters, preset: 'custom', range } });
    expect(text('hero-compare')).toBe('vs the week before');
    expect(text('sales-filter-period')).toBe('Custom range · 9–11 Nov');
  });

  it.each([
    [{ from: '2026-11-05', to: '2026-11-11' }, 'vs the week before'],
    [{ from: '2026-11-04', to: '2026-11-11' }, 'vs the month before'],
  ])('labels the custom range %o %s', (range, label) => {
    setup(salesFigures({ orders, range, timezone: 'UTC' }), { filters: { ...filters, preset: 'custom', range } });
    expect(text('hero-compare')).toBe(label);
  });

  it('gives a one-day custom range the one-day comparison pill, as for Today', () => {
    setup(salesFigures({ orders, range: day, compare: yesterday, timezone: 'UTC' }), { filters: { ...filters, preset: 'custom' } });
    expect(text('hero-compare')).toBe('vs yesterday');
    expect(screen.queryByTestId('hero-compare-previous')).toBeNull();
    fireEvent.click(screen.getByTestId('hero-compare'));
    expect(text('hero-compare-previous')).toBe('vs yesterday');
    expect(text('hero-compare-week')).toBe('vs last Wednesday');
  });

  it('calls back with the status, cashier and register chosen, and null for everyone', () => {
    const { onFiltersChange } = setup(figures, { filters: { ...filters, cashierId: 'u1', registerId: 'r1' } });
    choose('sales-filter-status', 'all');
    expect(onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'all' }));
    choose('sales-filter-cashier', 'all');
    expect(onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ cashierId: null, registerId: 'r1' }));
    choose('sales-filter-register', 'all');
    expect(onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ registerId: null, cashierId: 'u1' }));
    cleanup();
    const second = setup(figures);
    choose('sales-filter-cashier', 'u1');
    expect(second.onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ cashierId: 'u1' }));
    expect(screen.getByTestId('sales-filter-cashier').textContent).toBe('Everyone');
  });
});

describe('SalesFiltersBar slots', () => {
  const figures = salesFigures({ orders, range: day, timezone: 'UTC' });

  it('renders actions passed through SalesRoom at the end of the row', () => {
    setup(figures, { actions: <Text testID="print-summary">Print</Text> });
    const actions = screen.getByTestId('sales-filters-actions');
    expect(actions.contains(screen.getByTestId('print-summary'))).toBe(true);
    expect(screen.getByTestId('sales-filters').lastElementChild).toBe(actions);
  });

  it('omits the actions wrapper when actions is false', () => {
    setup(figures, { actions: false });
    expect(screen.queryByTestId('sales-filters-actions')).toBeNull();
  });

  it('places the cashier first, then Status, then the accessory', () => {
    setup(figures, { accessory: <Text testID="kind-chip">Kind</Text> });
    const elements = Array.from(screen.getByTestId('sales-filters').querySelectorAll('[data-testid]'));
    const period = elements.indexOf(screen.getByTestId('sales-filter-period'));
    const cashier = elements.indexOf(screen.getByTestId('sales-filter-cashier'));
    const status = elements.indexOf(screen.getByTestId('sales-filter-status'));
    const accessory = elements.indexOf(screen.getByTestId('kind-chip'));
    expect(period).toBeGreaterThanOrEqual(0);
    expect(cashier).toBeGreaterThan(period);
    expect(cashier).toBeLessThan(status);
    expect(accessory).toBeGreaterThan(status);
  });

  it('omits only Status when hidden and still selects a cashier', () => {
    const { onFiltersChange } = setup(figures, { hideStatus: true, statusOptions: [] });
    expect(screen.queryByTestId('sales-filter-status')).toBeNull();
    expect(screen.getByTestId('sales-filter-period')).toBeTruthy();
    expect(screen.getByTestId('sales-filter-register')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sales-filter-cashier'));
    fireEvent.click(screen.getByTestId('sales-filter-cashier-option-u1'));
    expect(onFiltersChange).toHaveBeenCalledWith({ ...filters, cashierId: 'u1' });
  });

  it('places the accessory after the cashier when Status is hidden', () => {
    setup(figures, { hideStatus: true, accessory: <Text testID="kind-chip">Kind</Text> });
    const elements = Array.from(screen.getByTestId('sales-filters').querySelectorAll('[data-testid]'));
    const period = elements.indexOf(screen.getByTestId('sales-filter-period'));
    const cashier = elements.indexOf(screen.getByTestId('sales-filter-cashier'));
    const accessory = elements.indexOf(screen.getByTestId('kind-chip'));
    expect(period).toBeGreaterThanOrEqual(0);
    expect(cashier).toBeGreaterThan(period);
    expect(accessory).toBeGreaterThan(cashier);
  });

  it('uses the host prefix for the row, filters and cashier options', () => {
    const { onFiltersChange } = setup(figures, { testIDPrefix: 'closures', actions: <Text>Export</Text> });
    expect(screen.getByTestId('closures-filters')).toBeTruthy();
    expect(screen.getByTestId('closures-filter-period')).toBeTruthy();
    expect(screen.getByTestId('closures-filter-status')).toBeTruthy();
    expect(screen.getByTestId('closures-filter-register')).toBeTruthy();
    expect(screen.getByTestId('closures-filters-actions')).toBeTruthy();
    expect(screen.queryByTestId('sales-filters')).toBeNull();
    expect(screen.queryByTestId('sales-filter-cashier')).toBeNull();
    expect(screen.queryByTestId('sales-filter-status')).toBeNull();
    expect(screen.queryByTestId('sales-filter-register')).toBeNull();
    expect(screen.queryByTestId('sales-filters-actions')).toBeNull();
    fireEvent.click(screen.getByTestId('closures-filter-cashier'));
    fireEvent.click(screen.getByTestId('closures-filter-cashier-option-u1'));
    expect(onFiltersChange).toHaveBeenCalledWith({ ...filters, cashierId: 'u1' });
  });

  it('keeps the existing filter testids and omits the actions wrapper by default', () => {
    setup(figures);
    expect(screen.queryByTestId('sales-filters-actions')).toBeNull();
    for (const id of ['sales-filters', 'sales-filter-period', 'sales-filter-status', 'sales-filter-cashier', 'sales-filter-register']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
  });
});
