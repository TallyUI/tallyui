import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { SalesFiltersBar, SalesRoom, type SalesFilters, type SalesRoomProps } from '../reports';

const desktop = { width: 1280, height: 800, scale: 1, fontScale: 1 };
let dimensions = desktop;

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => {
  cleanup();
  dimensions = desktop;
});

const day = { from: '2026-11-11', to: '2026-11-11' };
const figures = salesFigures({ orders: [], range: day, timezone: 'UTC' });
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
const bar = {
  filters, timezone: 'Pacific/Auckland', now: () => new Date('2026-11-10T20:00:00Z'),
  statusOptions: [{ value: 'done', label: 'Completed & processing' }, { value: 'all', label: 'Every status' }],
  cashierOptions: [{ value: 'u1', label: 'Ana' }], registerOptions: [{ value: 'r1', label: 'Front' }],
};
const scope = { storeName: 'US Store' };
const fr = { fr: {
  'sales_room.scope': '{register} — {store}',
  'filters_bar.all_registers': 'Toutes les caisses',
} };

function setup(props: Partial<SalesRoomProps> = {}, locale = 'en') {
  return render(
    <SalesRoom {...bar} figures={figures} currency="EUR" onFiltersChange={vi.fn()} {...props} />,
    { wrapper: ({ children }) => (
      <I18nProvider locale={locale} resources={fr}>{children}<PortalHost /></I18nProvider>
    ) },
  );
}

describe('SalesRoom scope', () => {
  it('shows the register title before the device card and filters at 1280x800', () => {
    setup({ scope, tillRow: {} });
    const title = screen.getByTestId('sales-scope');
    expect(title.textContent).toBe('US Store · All registers');
    expect(screen.getByTestId('sales-scope-chevron')).toBeTruthy();
    expect(screen.queryByTestId('sales-filter-register')).toBeNull();
    expect(screen.getByTestId('sales-filter-cashier')).toBeTruthy();
    expect(screen.getByTestId('sales-filter-status')).toBeTruthy();
    expect(title.compareDocumentPosition(screen.getByTestId('sales-no-register'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(title.compareDocumentPosition(screen.getByTestId('sales-filters'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('selects a register and clears the choice with All registers', () => {
    const onFiltersChange = vi.fn();
    const { rerender } = setup({ scope, onFiltersChange });
    fireEvent.click(screen.getByTestId('sales-scope'));
    fireEvent.click(screen.getByTestId('sales-scope-option-r1'));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ ...filters, registerId: 'r1' });

    rerender(<SalesRoom {...bar} figures={figures} currency="EUR" scope={scope}
      filters={{ ...filters, registerId: 'r1' }} onFiltersChange={onFiltersChange} />);
    expect(screen.getByTestId('sales-scope').textContent).toBe('US Store · Front');
    fireEvent.click(screen.getByTestId('sales-scope'));
    fireEvent.click(screen.getByTestId('sales-scope-option-all'));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ ...filters, registerId: null });
  });

  it('shows just the register label without a store name', () => {
    setup({ scope: {} });
    expect(screen.getByTestId('sales-scope').textContent).toBe('All registers');
  });

  it('builds the scope ids from testIDPrefix', () => {
    setup({ scope, testIDPrefix: 'till' });
    expect(screen.getByTestId('till-scope').textContent).toBe('US Store · All registers');
    expect(screen.getByTestId('till-scope-chevron')).toBeTruthy();
    expect(screen.queryByTestId('sales-scope')).toBeNull();
    fireEvent.click(screen.getByTestId('till-scope'));
    expect(screen.getByTestId('till-scope-menu')).toBeTruthy();
    expect(screen.getByTestId('till-scope-option-r1')).toBeTruthy();
  });

  it('keeps the register chip in the bar without scope', () => {
    setup();
    expect(screen.queryByTestId('sales-scope')).toBeNull();
    expect(screen.getByTestId('sales-filter-register')).toBeTruthy();
  });

  it('shows the title and omits the register chip at 360x640', () => {
    dimensions = { width: 360, height: 640, scale: 1, fontScale: 1 };
    setup({ scope });
    expect(screen.getByTestId('sales-scope')).toBeTruthy();
    expect(screen.queryByTestId('sales-filter-register')).toBeNull();
  });

  it('uses the French register label and title order', () => {
    setup({ scope }, 'fr');
    expect(screen.getByTestId('sales-scope').textContent).toBe('Toutes les caisses — US Store');
  });

  it('lets SalesFiltersBar hide the register chip alone', () => {
    render(<SalesFiltersBar {...bar} onFiltersChange={vi.fn()} hideRegister />);
    expect(screen.queryByTestId('sales-filter-register')).toBeNull();
    expect(screen.getByTestId('sales-filter-cashier')).toBeTruthy();
    expect(screen.getByTestId('sales-filter-status')).toBeTruthy();
  });
});
