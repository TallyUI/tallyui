import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { salesFigures, type ReportOrder } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { DateRangeMenu } from '../reports/date-range-menu';
import { SalesFiltersBar, type SalesFilters } from '../reports/filters-bar';
import { SalesHero } from '../reports/hero';

let dimensions: { width: number; height: number; scale: number; fontScale: number } | undefined;

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, useWindowDimensions: () => dimensions ?? rn.useWindowDimensions() };
});

afterEach(() => {
  cleanup();
  dimensions = undefined;
});

const fr = { fr: {
  'common.done': 'Terminé',
  'date_range.custom': 'Plage personnalisée',
  'date_range.trigger': '{preset} – {range}',
  'date_range.heading': 'Période',
  'date_range.hint': 'Touchez un jour, ou deux jours pour une plage.',
  'date_range.preset_last_month': 'Mois dernier',
  'date_range.preset_last_week': 'Semaine dernière',
  'date_range.preset_this_month': 'Ce mois-ci',
  'date_range.preset_this_week': 'Cette semaine',
  'date_range.preset_today': "Aujourd'hui",
  'date_range.preset_yesterday': 'Hier',
  'filters_bar.all_registers': 'Toutes les caisses',
  'filters_bar.everyone': 'Tout le monde',
  'hero.average_order': 'Panier moyen',
  'hero.by_day': 'Par jour',
  'hero.by_hour': 'Par heure',
  'hero.chart_mode': 'Graphique',
  'hero.items': 'Articles',
  'hero.no_comparison': 'Pas de comparaison',
  'hero.orders': 'Commandes',
  'hero.running_total': 'Cumul',
  'hero.vs_last_weekday': 'vs {weekday} dernier',
  'hero.vs_month_before': 'vs le mois précédent',
  'hero.vs_week_before': 'vs la semaine précédente',
  'hero.vs_yesterday': 'vs hier',
} };

const now = () => new Date('2026-11-10T20:00:00Z');
const day = { from: '2026-11-11', to: '2026-11-11' };
const order = (id: string, at: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const orders = [order('a', '2026-11-11T09:00:00Z', 1500)];
const filters: SalesFilters = { preset: 'today', range: day, compare: 'previous', status: 'done', cashierId: null, registerId: null };
const text = (testID: string) => screen.getByTestId(testID).textContent;
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const setup = (element: ReactElement) => render(<I18nProvider locale="fr" resources={fr}>{element}<PortalHost /></I18nProvider>);

function renderHero(value: SalesFilters) {
  const figures = salesFigures({ orders, range: value.range, timezone: 'UTC' });
  setup(<SalesHero figures={figures} filters={value} onFiltersChange={vi.fn()} currency="EUR" />);
}

describe('SalesHero translations', () => {
  it('translates the companions, missing comparison label and daily compare pill with a French weekday', () => {
    renderHero(filters);
    for (const name of ['Commandes', 'Panier moyen', 'Articles']) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByTestId('hero-delta').getAttribute('aria-label')).toBe('Pas de comparaison');
    expect(text('hero-compare')).toBe('vs hier');
    expect(text('hero-chart-toggle-period')).toBe('Par jour');
    expect(text('hero-chart-toggle-running')).toBe('Cumul');
    expect(screen.getByTestId('hero-chart-toggle').getAttribute('aria-label')).toBe('Graphique');
    press('hero-compare');
    expect(screen.getByRole('radio', { name: 'vs hier' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'vs mercredi dernier' })).toBeTruthy();
  });

  it.each([
    ['thisWeek', '2026-11-09', 'vs la semaine précédente'],
    ['thisMonth', '2026-11-01', 'vs le mois précédent'],
  ] as const)('translates the %s comparison line', (preset, from, expected) => {
    renderHero({ ...filters, preset, range: { from, to: day.to } });
    expect(text('hero-compare')).toBe(expected);
  });
});

describe('SalesFiltersBar translations', () => {
  it('translates the all options in the cashier and register choices', () => {
    setup(<SalesFiltersBar filters={filters} onFiltersChange={vi.fn()} timezone="Pacific/Auckland" now={now}
      statusOptions={[]} cashierOptions={[]} registerOptions={[]} />);
    press('sales-filter-cashier');
    expect(text('sales-filter-cashier-option-all')).toBe('Tout le monde');
    press('sales-filter-register');
    expect(text('sales-filter-register-option-all')).toBe('Toutes les caisses');
  });
});

describe('DateRangeMenu translations', () => {
  it('translates the trigger, preset rows, heading, hint and apply button', () => {
    dimensions = { width: 1024, height: 768, scale: 1, fontScale: 1 };
    setup(<DateRangeMenu value={filters} onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />);
    expect(text('reports-period')).toBe("Aujourd'hui – mer. 11 nov.");
    press('reports-period');
    expect(text('reports-period-calendar-title')).toBe('novembre 2026');
    for (const [preset, expected] of Object.entries({
      today: "Aujourd'hui", yesterday: 'Hier', thisWeek: 'Cette semaine', lastWeek: 'Semaine dernière',
      thisMonth: 'Ce mois-ci', lastMonth: 'Mois dernier',
    })) expect(text(`reports-period-${preset}`)).toBe(expected);
    expect(screen.getByText('Période')).toBeTruthy();
    expect(screen.getByText('Touchez un jour, ou deux jours pour une plage.')).toBeTruthy();
    expect(text('reports-period-apply')).toBe('Terminé');
  });

  it('DP6: translates the phone preset chips', () => {
    setup(<DateRangeMenu value={filters} onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />);
    press('reports-period');
    for (const [preset, expected] of Object.entries({
      today: "Aujourd'hui", yesterday: 'Hier', thisWeek: 'Cette semaine', lastWeek: 'Semaine dernière',
      thisMonth: 'Ce mois-ci', lastMonth: 'Mois dernier',
    })) expect(text(`reports-period-${preset}`)).toBe(expected);
    expect(screen.queryByText('Période')).toBeNull();
  });

  it('translates the custom trigger and shows both dates in French', () => {
    setup(<DateRangeMenu value={{ preset: 'custom', range: { from: '2026-10-28', to: '2026-11-03' } }}
      onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />);
    expect(text('reports-period')).toBe('Plage personnalisée – 28 oct. – 3 nov.');
  });

  it('shows the full French month name for This Month', () => {
    setup(<DateRangeMenu value={{ preset: 'thisMonth', range: { from: '2026-11-01', to: '2026-11-11' } }}
      onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />);
    expect(text('reports-period')).toBe('Ce mois-ci – novembre');
  });

  it('shows the French month once for a range within a month', () => {
    setup(<DateRangeMenu value={{ preset: 'custom', range: { from: '2026-11-09', to: '2026-11-11' } }}
      onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />);
    expect(text('reports-period')).toBe('Plage personnalisée – 9–11 nov.');
  });

  it('formats Today for fr_CA and falls back to the French catalogue', () => {
    render(<I18nProvider locale="fr_CA" resources={fr}>
      <DateRangeMenu value={filters} onChange={vi.fn()} timezone="Pacific/Auckland" now={now} />
    </I18nProvider>);
    expect(text('reports-period')).toBe("Aujourd'hui – mer. 11 nov.");
  });
});
