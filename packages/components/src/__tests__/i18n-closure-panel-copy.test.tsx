import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, type Correction, type StoreClosure } from '@tallyui/core';
import type { StoreClosureState } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { ClosurePanel, type ClosurePanelProps } from '../reports';

const closure: StoreClosure = {
  id: 'z1', number: 7, registerId: 'front', sessionId: 's1', reason: 'Day end',
  openedAt: '2026-11-30T08:00:00Z', closedAt: '2026-11-30T10:00:00Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 10000, card: 5000 }, counted: { cash: 9500, card: 5000 }, variance: { cash: -500, card: 0 },
};
const state = (value: StoreClosure | null, overrides: Partial<StoreClosureState> = {}): StoreClosureState => ({
  closure: value, loading: false, error: undefined, refetch: vi.fn(async () => {}), ...overrides,
});
const recount = (id: number, counted: Record<string, number>, approver: Correction['approver'] = null): Correction => ({
  id, type: 'recount', figures: { counted }, created_at: `2026-11-30T10:0${id}:00Z`,
  actor: { id: 'a', name: 'Ana' }, approver, reason: 'Miscount',
});
const lateSale = (id: number, cash: number): Correction => ({
  id, type: 'late_sale', figures: { expected_delta: { cash } }, created_at: `2026-11-30T10:0${id}:00Z`,
  actor: { id: 'a', name: 'Ana' }, approver: null, reason: '',
});
const money = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const text = (part: string) => screen.getByTestId(`closure-panel-${part}`).textContent;
const fr = { fr: {
  'register_count.tender_card': 'Carte',
  'register_count.exact': 'Juste',
  'register_count.variance_short': 'en moins',
  'closure_panel.approved_by': 'Approuvé par {name}',
  'closure_panel.actor_approved': '{approved} ({actor})',
  'closure_panel.correction_late_movement': 'Mouvement tardif',
  'closure_panel.correction_late_refund': 'Remboursement tardif',
  'closure_panel.correction_late_sale': 'Vente tardive',
  'closure_panel.correction_recount': 'Recomptage',
  'closure_panel.corrections': 'Rectifications',
  'closure_panel.counted': 'Compté',
  'closure_panel.counted_amount': 'Montant compté : {amount}',
  'closure_panel.empty': 'Aucune clôture à afficher',
  'closure_panel.expected': 'Attendu',
  'closure_panel.expected_amount': 'Montant attendu : {amount}',
  'closure_panel.loading': 'Chargement…',
  'closure_panel.print': 'Imprimer la clôture',
  'closure_panel.print_failed': 'Échec de l’impression. Réessayez.',
  'closure_panel.printing': 'Impression…',
  'closure_panel.recount': 'Recompter…',
  'closure_panel.recount_offline': 'Connectez-vous pour recompter',
  'closure_panel.settled_late': 'Enregistré : {recorded} · {result}. Ajusté à {settled} après une opération tardive.',
  'closure_panel.settled_recounts_one': 'Enregistré : {recorded} · {result}. Ajusté à {settled} après {count} recomptage.',
  'closure_panel.settled_recounts_other': 'Enregistré : {recorded} · {result}. Ajusté à {settled} après {count} recomptages.',
  'closure_panel.title': 'Clôture n°{number}',
  'closure_panel.title_empty': 'Clôture',
  'closure_panel.variance_eyebrow': 'Écart · {word}',
  'common.close': 'Fermer',
  'common.retry': 'Réessayer',
} };

function setup(value: StoreClosureState, props: Partial<ClosurePanelProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <ClosurePanel state={value} currency="EUR" online onClose={vi.fn()} {...props} />
    <PortalHost />
  </I18nProvider>);
}

afterEach(cleanup);

describe('ClosurePanel translations', () => {
  it('renders the title, variance eyebrow and tender labels', () => {
    setup(state({ ...closure, expected: { ...closure.expected, external: 500 } }));
    expect(text('title')).toBe('Clôture n°7');
    expect(text('variance-eyebrow')).toBe('Écart · en moins');
    expect(screen.getByText('Carte')).toBeTruthy();
    expect(text('variance-card')).toBe('Juste');
    expect(screen.getByText('Compté')).toBeTruthy();
    expect(screen.getByText('Attendu')).toBeTruthy();
    expect(text('counted-card')).toBe(`Montant compté : ${money(5000)}`);
    expect(text('expected-card')).toBe(`Montant attendu : ${money(5000)}`);
  });

  it('renders the loading, retry and empty states', () => {
    setup(state(null, { loading: true }));
    expect(text('title')).toBe('Clôture');
    expect(text('loading')).toBe('Chargement…');
    cleanup();
    setup(state(null, { error: new Error('Store down') }));
    expect(text('retry')).toBe('Réessayer');
    cleanup();
    setup(state(null));
    expect(text('empty')).toBe('Aucune clôture à afficher');
  });

  it('interpolates the recorded and settled amounts for one recount, two recounts and a late sale', () => {
    const recorded = `Enregistré : ${money(9500)} · ${money(500)} en moins.`;
    setup(state({ ...closure, corrections: [recount(1, { cash: 10000 })] }));
    expect(text('settled')).toBe(`${recorded} Ajusté à ${money(10000)} après 1 recomptage.`);
    cleanup();
    setup(state({ ...closure, corrections: [recount(1, { cash: 9800 }), recount(2, { cash: 10000 })] }));
    expect(text('settled')).toBe(`${recorded} Ajusté à ${money(10000)} après 2 recomptages.`);
    cleanup();
    setup(state({ ...closure, corrections: [lateSale(1, 200)] }));
    expect(text('settled')).toBe(`${recorded} Ajusté à ${money(9500)} après une opération tardive.`);
  });

  it('renders the correction types and the approver name', () => {
    setup(state({ ...closure, corrections: [
      recount(1, { cash: 10000 }, { id: 'm', name: 'Mo & Jo' }), lateSale(2, 200),
      { ...lateSale(3, -100), type: 'late_refund' }, { ...lateSale(4, 50), type: 'late_movement' },
    ] }));
    expect(text('corrections')).toBe('Rectifications');
    expect(text('correction-1')).toContain('Recomptage');
    expect(screen.getByText('Approuvé par Mo & Jo (Ana)')).toBeTruthy();
    expect(text('correction-2')).toContain('Vente tardive');
    expect(text('correction-3')).toContain('Remboursement tardif');
    expect(text('correction-4')).toContain('Mouvement tardif');
  });

  it('renders the offline hint, footer actions and failed print message', async () => {
    let finish: (value: boolean) => void = () => {};
    const onPrint = () => new Promise<boolean>((resolve) => { finish = resolve; });
    setup(state(closure), { online: false, onRecount: vi.fn(), onPrint });
    expect(text('recount-offline')).toBe('Connectez-vous pour recompter');
    expect(text('close')).toBe('Fermer');
    expect(text('print')).toBe('Imprimer la clôture');
    expect(text('recount')).toBe('Recompter…');
    fireEvent.click(screen.getByTestId('closure-panel-print'));
    expect(text('print')).toBe('Impression…');
    await act(async () => finish(false));
    expect(text('print-error')).toBe('Échec de l’impression. Réessayez.');
  });
});
