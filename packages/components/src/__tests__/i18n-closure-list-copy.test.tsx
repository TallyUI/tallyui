import * as React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, type StoreClosure } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { ClosureList, type ClosureListProps, type ClosureRow } from '../reports';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View),
    Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});
afterEach(() => { cleanup(); dimensions = tablet; });

const today = '2026-12-03', yesterday = '2026-12-02';
const defaults = { now: () => new Date('2026-12-02T11:30:00Z'), timezone: 'Pacific/Auckland', currency: 'NZD' };
const row = (id: string, day = today, closure: Partial<StoreClosure> = {}): ClosureRow => ({ day, closure: {
  id, number: 7, registerId: 'register-front', sessionId: `s-${id}`, reason: 'Day end',
  openedAt: '2026-12-02T11:00:00Z', closedAt: '2026-12-02T11:25:00Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 1000 }, counted: { cash: 975 }, ...closure,
} });
const fr = { fr: {
  'register_count.variance_short': 'en moins',
  'register_count.variance_over': 'en trop',
  'closures.badge_carried': 'Reportée',
  'closures.badge_corrected': 'Corrigée',
  'closures.badge_unsynced': 'Non synchronisée',
  'closures.col_closure': 'Clôture',
  'closures.col_counted': 'Compté',
  'closures.col_difference': 'Écart',
  'closures.col_expected': 'Attendu',
  'closures.col_result': 'Résultat',
  'closures.day_counted': 'Montant compté : {amount}',
  'closures.empty': 'Aucune clôture sur cette période',
  'closures.filter_all': 'Toutes',
  'closures.filter_closed': 'Fermées',
  'closures.filter_open': 'Ouvertes',
  'closures.none_today': 'Aucune clôture aujourd’hui',
  'closures.row_figures': 'Attendu {expected} · Compté {counted} · Écart',
  'closures.row_times': 'De {opened} à {closed} · {closer}',
  'closures.row_title': 'Clôture n°{number} · {register}',
  'closures.sessions_count_one': '{count} session de caisse',
  'closures.sessions_count_other': '{count} sessions de caisse',
  'closures.status_unavailable': 'Indisponible hors ligne',
  'closures.today': 'Aujourd’hui',
  'closures.unknown_cashier': 'Caissier inconnu',
  'closures.word_exact': 'Exact',
  'closures.word_over': 'Excédent',
  'closures.word_short': 'Manquant',
  'closures.yesterday': 'Hier',
  'common.detail_separator': ' – ',
} };
const setup = (rows: readonly ClosureRow[], props: Partial<ClosureListProps> = {}) => render(
  <I18nProvider locale="fr" resources={fr}><ClosureList {...defaults} rows={rows} {...props} /></I18nProvider>,
);
const money = (amount: number) => formatMoney({ amount, currency: defaults.currency });
const get = (id: string) => screen.getByTestId(id);
const text = (id: string) => get(id).textContent;

describe('ClosureList translations', () => {
  it('renders the French day headings, filters, count and columns on a wide window', () => {
    setup([row('short'), row('over', yesterday, { counted: { cash: 1025 } })]);
    expect(within(get(`closure-day-${today}`)).getByText('Aujourd’hui')).toBeTruthy();
    expect(within(get(`closure-day-${yesterday}`)).getByText('Hier')).toBeTruthy();
    expect(text(`closure-day-${today}`)).toContain(`Montant compté : ${money(975)} – `);
    expect(text(`closure-day-${today}`)).toContain(`${money(25)} en moins`);
    expect(text('closures-filter-all')).toBe('Toutes');
    expect(text('closures-filter-open')).toBe('Ouvertes');
    expect(text('closures-filter-closed')).toBe('Fermées');
    expect(screen.getByText('2 sessions de caisse')).toBeTruthy();
    for (const label of ['Clôture', 'Attendu', 'Compté', 'Écart', 'Résultat']) {
      expect(within(get('closures-head')).getByText(label)).toBeTruthy();
    }
    expect(text('closure-result-short')).toBe('Manquant');
    expect(text('closure-result-over')).toBe('Excédent');
  });

  it('renders the French figures, row details and status on a narrow window', () => {
    dimensions = { ...tablet, width: 390 };
    setup([{ ...row('short'), registerName: 'A & B', unsynced: true, unavailable: true }]);
    expect(screen.getByText('1 session de caisse')).toBeTruthy();
    expect(text('closure-figures-short')).toBe(`Attendu ${money(1000)} · Compté ${money(975)} · Écart −${money(25)}`);
    const details = within(get('closure-row-short'));
    expect(details.getByText('Clôture n°7 · A & B')).toBeTruthy();
    expect(details.getByText('De 00:00 à 00:25 · Caissier inconnu')).toBeTruthy();
    expect(text('closure-badge-short')).toBe('Non synchronisée');
    expect(text('closure-unavailable-short')).toBe('Indisponible hors ligne');
  });

  it('renders the French empty period message', () => {
    setup([], { showEmpty: true });
    expect(text('closures-empty')).toBe('Aucune clôture sur cette période');
  });

  it('renders the French empty day message when a session is still open', () => {
    setup([], { scopeDay: today, openSessions: 1 });
    expect(screen.getByText('Aucune clôture aujourd’hui')).toBeTruthy();
  });
});
