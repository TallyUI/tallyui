import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { ClosuresRoom, type ClosureRow, type ClosuresRoomProps, type OpenSessionRow } from '../reports';

afterEach(cleanup);

const row: ClosureRow = { day: '2026-12-01', closure: {
  id: 'one', number: 7, registerId: 'reg', sessionId: 'morning', reason: 'Day end', printCount: 0, unsyncedCount: 0,
  openedAt: '2026-12-01T08:00:00Z', closedAt: '2026-12-01T12:00:00Z', expected: { cash: 1000 }, counted: { cash: 975 },
} };
const session: OpenSessionRow = { id: 'afternoon', registerName: 'Front', openedAt: '2026-12-01T13:00:00Z',
  status: 'open', openedBy: 'ana' };
const defaults: ClosuresRoomProps = { rows: [row], currency: 'GBP', timezone: 'UTC', status: 'ready',
  now: () => new Date('2026-12-01T14:00:00Z'), scopeFrom: row.day, scopeTo: '2026-12-02' };

const fr = { fr: {
  'closures.counts_one': '{count} comptage',
  'closures.counts_other': '{count} comptages',
  'closures.export_csv': 'Exporter en CSV',
  'closures.export_failed': 'Échec de l’exportation. Réessayez.',
  'closures.load_more': 'Charger la suite',
  'closures.note_cash_activity': 'ventes − remboursements ± mouvements',
  'closures.note_floats': 'fonds de caisse',
  'closures.nothing_closed': 'aucune clôture pour le moment',
  'closures.result_exact_one': '{count} exact',
  'closures.result_exact_other': '{count} exacts',
  'closures.result_over_one': '{count} excédentaire',
  'closures.result_over_other': '{count} excédentaires',
  'closures.result_short_one': '{count} manquant',
  'closures.result_short_other': '{count} manquants',
  'closures.sessions_open_closed': '{open} en cours · {closed} en clôture',
  'closures.sessions_partial': '{loaded} chargées · chargement incomplet',
  'closures.stat_cash_activity': 'Mouvements de caisse',
  'closures.stat_cash_at_close': 'Caisse à la clôture',
  'closures.stat_cash_at_open': 'Caisse à l’ouverture',
  'closures.stat_discrepancy': 'Écart',
  'closures.stat_sessions': 'Sessions de caisse',
  'closures.status_denied': 'Accès au rapport refusé',
  'closures.status_error': 'Impossible de charger les clôtures',
  'closures.status_loading': 'Chargement…',
  'closures.status_unavailable': 'Indisponible hors ligne',
  'common.retry': 'Réessayer',
} };

const setup = (props: Partial<ClosuresRoomProps>) => render(
  <I18nProvider locale="fr" resources={fr}><ClosuresRoom {...defaults} {...props} /></I18nProvider>,
);

describe('ClosuresRoom translations', () => {
  it('renders the French stat labels and notes for one short closure', () => {
    setup({ sessions: [session] });
    for (const label of ['Écart', 'Sessions de caisse', 'Caisse à l’ouverture', 'Mouvements de caisse', 'Caisse à la clôture']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText('1 en cours · 1 en clôture')).toBeTruthy();
    expect(screen.getByText('1 manquant')).toBeTruthy();
    expect(screen.getByText('1 comptage')).toBeTruthy();
  });

  it('uses the French plural notes for two short closures', () => {
    setup({ rows: [row, { ...row, closure: { ...row.closure, id: 'two', number: 8 } }] });
    expect(screen.getByText('2 manquants')).toBeTruthy();
    expect(screen.getByText('2 comptages')).toBeTruthy();
  });

  it('renders the French actions and reports a failed export in French', async () => {
    setup({ hasMore: true, onLoadMore: vi.fn(), onExportCsv: vi.fn().mockRejectedValueOnce(new Error('Export rejected')) });
    const exportButton = screen.getByTestId('closures-export');
    expect(exportButton.textContent).toBe('Exporter en CSV');
    expect(screen.getByTestId('closures-load-more').textContent).toBe('Charger la suite');
    fireEvent.click(exportButton);
    expect((await screen.findByTestId('closures-export-error')).textContent).toBe('Échec de l’exportation. Réessayez.');
  });

  it('renders the load error and retry action in French', () => {
    setup({ status: 'error', onRetry: vi.fn() });
    expect(screen.getByTestId('closures-error').textContent).toBe('Impossible de charger les clôtures');
    expect(screen.getByTestId('closures-retry').textContent).toBe('Réessayer');
  });

  it('keeps the English action labels without a provider', () => {
    render(<ClosuresRoom {...defaults} hasMore onLoadMore={vi.fn()} onExportCsv={vi.fn()} />);
    expect(screen.getByTestId('closures-export').textContent).toBe('Export CSV');
    expect(screen.getByTestId('closures-load-more').textContent).toBe('Load more');
  });

  it.each(['exact', 'over', 'short'] as const)('provides both English plural forms for %s', (result) => {
    expect(catalogue[`closures.result_${result}_one`]).toBe(`{count} ${result}`);
    expect(catalogue[`closures.result_${result}_other`]).toBe(`{count} ${result}`);
  });
});
