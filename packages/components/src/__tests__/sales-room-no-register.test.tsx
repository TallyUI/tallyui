import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { SalesRoom, type SalesFilters, type SalesRoomProps } from '../reports';
import { IconButton } from '../ui/icon-button';
import { findFiber } from './fiber';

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
const fr = { fr: {
  'sales_room.no_register': 'Aucune caisse sur cet appareil',
  'sales_room.closures': 'Clôtures',
} };

function setup(props: Partial<SalesRoomProps> = {}, locale = 'en') {
  render(
    <I18nProvider locale={locale} resources={fr}>
      <SalesRoom figures={figures} filters={filters} onFiltersChange={vi.fn()} onOpenCard={vi.fn()}
        currency="EUR" timezone="Pacific/Auckland" now={() => new Date('2026-11-10T20:00:00Z')}
        statusOptions={[{ value: 'done', label: 'Completed & processing' }, { value: 'all', label: 'Every status' }]}
        cashierOptions={[{ value: 'u1', label: 'Ana' }]} registerOptions={[{ value: 'r1', label: 'Front' }]} {...props} />
      <PortalHost />
    </I18nProvider>,
  );
}

describe('SalesRoom with no register on this device', () => {
  it('shows the card before the filters with a Closures button on the same line at 1280x800', () => {
    const onPress = vi.fn();
    setup({ tillRow: { onOpenClosures: onPress } });
    expect(screen.getByTestId('sales-no-register-title').textContent).toBe('No register on this device');
    const card = screen.getByTestId('sales-no-register');
    expect(card.compareDocumentPosition(screen.getByTestId('sales-filters'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByTestId('sales-no-register-actions')).toBeNull();
    const button = screen.getByTestId('sales-no-register-closures');
    expect(button.getAttribute('aria-label')).toBe('Closures');
    const className = findFiber(button, (f) => f.type === IconButton)?.memoizedProps?.className;
    expect(String(className).split(/\s+/)).toEqual(expect.arrayContaining(['h-11', 'w-11']));
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('omits the card without tillRow', () => {
    setup();
    expect(screen.queryByTestId('sales-no-register')).toBeNull();
  });

  it('shows the title without a Closures button when onOpenClosures is omitted', () => {
    setup({ tillRow: {} });
    const card = screen.getByTestId('sales-no-register');
    expect(card.contains(screen.getByTestId('sales-no-register-title'))).toBe(true);
    expect(screen.queryByTestId('sales-no-register-closures')).toBeNull();
  });

  it('puts the Closures button in its own actions row at 360x640', () => {
    dimensions = { width: 360, height: 640, scale: 1, fontScale: 1 };
    setup({ tillRow: { onOpenClosures: vi.fn() } });
    const actions = screen.getByTestId('sales-no-register-actions');
    const button = screen.getByTestId('sales-no-register-closures');
    expect(actions.contains(button)).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Closures');
    const className = findFiber(button, (f) => f.type === IconButton)?.memoizedProps?.className;
    expect(String(className).split(/\s+/)).toEqual(expect.arrayContaining(['h-11', 'w-11']));
  });

  it('translates the title and Closures label into French', () => {
    setup({ tillRow: { onOpenClosures: vi.fn() } }, 'fr');
    expect(screen.getByTestId('sales-no-register-title').textContent).toBe('Aucune caisse sur cet appareil');
    expect(screen.getByTestId('sales-no-register-closures').getAttribute('aria-label')).toBe('Clôtures');
  });
});
