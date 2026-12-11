import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { switchWarnings, type SwitchKind } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { RegisterCount, type RegisterCountProps } from '../register/register-count';
import { RegisterOpenClose } from '../register/register-open-close';
import { RegisterSummary } from '../register/register-summary';
import { SwitchConfirm, type SwitchConfirmProps } from '../register/switch-confirm';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const fr = { fr: {
  'common.cancel': 'Annuler',
  'common.close_register': 'Fermer la caisse',
  'register_count.back_to_selling': 'Retour à la vente',
  'register_count.title': 'Compter le tiroir-caisse',
  'register_count.title_close': 'Fermer {name}',
  'register_count.cash_counted': 'Espèces comptées, fonds de caisse inclus',
  'register_count.tap_to_edit': 'Touchez le montant pour le modifier',
  'register_count.expected': 'Montant attendu',
  'register_count.short': 'Manquant',
  'register_count.over': 'Excédent',
  'register_count.exact': 'Compte juste',
  'register_count.note': 'Remarque',
  'register_count.note_placeholder': 'Expliquez tout écart',
  'register_count.by_notes_and_coins': 'Compter par billets et pièces',
  'register_count.clear': 'Effacer',
  'register_count.other_tenders': 'Autres moyens de paiement',
  'register_count.tender_counted': 'Montant compté pour {tender} ({symbol})',
  'register_count.tender_card': 'Carte',
  'register_count.approval_required': 'Accord d’un responsable requis. Demandez son accord ou recomptez.',
  'register_count.approval_not_granted': 'Approbation refusée. Le comptage reste inchangé.',
  'register_count.closing': 'Fermeture en cours…',
  'register_count.close_and_print': 'Fermer et imprimer',
  'register_open_close.open': 'Ouvrir la caisse',
  'register_open_close.close': 'Clôturer la caisse',
  'register_open_close.expected_balance': 'Solde attendu',
  'register_summary.cash_drawer': 'Tiroir-caisse',
  'register_summary.expected': 'Montant prévu',
  'register_summary.actual': 'Montant réel',
  'register_summary.discrepancy': 'Écart',
  'register_summary.transactions': 'Opérations',
  'register_summary.transaction_count_one': '{count} opération',
  'register_summary.transaction_count_other': '{count} opérations',
  'switch_confirm.unsent_sales_one': '{count} vente non envoyée',
  'switch_confirm.unsent_sales_other': '{count} ventes non envoyées',
  'switch_confirm.unsent_till_updates_one': '{count} mise à jour de caisse non envoyée',
  'switch_confirm.unsent_till_updates_other': '{count} mises à jour de caisse non envoyées',
  'switch_confirm.parked_sales_one': '{count} vente en attente',
  'switch_confirm.parked_sales_other': '{count} ventes en attente',
  'switch_confirm.partly_paid': 'Une vente est partiellement réglée',
  'switch_confirm.handover_title': 'Passer la caisse à {name} ?',
  'switch_confirm.handover_description': 'Le tiroir de {register} reste ouvert.',
  'switch_confirm.handover_confirm': 'Passer la caisse à {name}',
  'switch_confirm.handover_confirm_anyway': 'Passer quand même la caisse à {name}',
  'switch_confirm.switch_title': 'Passer à {name} ?',
  'switch_confirm.switch_description': 'Cet appareil passe à {name}.',
  'switch_confirm.switch_description_open': 'Cet appareil passe à {name}. Le tiroir de {register} reste ouvert pour la personne sur place.',
  'switch_confirm.switch_confirm': 'Passer à {name}',
  'switch_confirm.switch_confirm_anyway': 'Passer quand même à {name}',
  'switch_confirm.open_title': '{register} est toujours ouverte. La fermer d’abord ?',
  'switch_confirm.open_title_amount': '{register} est toujours ouverte avec {amount}. La fermer d’abord ?',
  'switch_confirm.open_title_unnamed': 'La caisse est toujours ouverte. La fermer d’abord ?',
  'switch_confirm.open_title_unnamed_amount': 'La caisse est toujours ouverte avec {amount}. La fermer d’abord ?',
  'switch_confirm.open_description': 'La caisse reste ouverte pour la relève. La clôture indique qui l’a fermée.',
  'switch_confirm.sign_out_title': 'Se déconnecter ?',
  'switch_confirm.sign_out': 'Se déconnecter',
  'switch_confirm.sign_out_anyway': 'Se déconnecter quand même',
  'switch_confirm.print_handover': 'Imprimer le bordereau de passation',
} };

afterEach(cleanup);
const renderFr = (children: ReactNode) => render(<I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>);
const text = (id: string) => screen.getByTestId(id).textContent;

describe('RegisterCount in French', () => {
  let db: RegisterDb;
  beforeEach(async () => { db = await createRegisterDb(); });
  afterEach(async () => { cleanup(); await db.remove(); });

  async function renderCounting(extra: Partial<RegisterCountProps>) {
    const session = await seedSession(db, 10000);
    const row = await db.register_sessions.findOne(session.id).exec();
    await row?.incrementalPatch({ status: 'counting' });
    renderFr(
      <RegisterHarness db={db} overrides={{ varianceThreshold: 500 }}>
        {(register) => <RegisterCount register={register} currency="EUR" {...extra} />}
      </RegisterHarness>,
    );
    await screen.findByTestId('register-count');
    return session;
  }

  it('labels the count, short result, note, denominations and refusal', async () => {
    const approve = vi.fn(async () => null);
    await renderCounting({ approve, onCancel: vi.fn() });
    expect(screen.getByRole('button', { name: 'Retour à la vente' })).toBe(screen.getByTestId('count-back'));
    expect(text('count-title')).toBe('Compter le tiroir-caisse');
    expect(text('count-amount-label')).toBe('Espèces comptées, fonds de caisse inclus');
    const field = screen.getByRole('textbox', { name: 'Espèces comptées, fonds de caisse inclus' });
    expect(field.getAttribute('aria-label')).toBe('Espèces comptées, fonds de caisse inclus');
    fireEvent.change(field, { target: { value: '63.30' } });
    expect(screen.getByText('Montant attendu')).toBeTruthy();
    expect(text('count-result-word')).toBe('Manquant');
    fireEvent.blur(field, { relatedTarget: screen.getByTestId('count-close') });
    expect(text('count-tap-to-change')).toBe('Touchez le montant pour le modifier');
    expect(text('count-note-label')).toBe('Remarque');
    expect(screen.getByPlaceholderText('Expliquez tout écart')).toBe(screen.getByTestId('count-note'));
    fireEvent.click(screen.getByRole('button', { name: 'Compter par billets et pièces' }));
    expect(text('count-clear')).toBe('Effacer');
    expect(text('count-cancel')).toBe('Annuler');
    expect(text('count-close')).toBe('Fermer la caisse');
    fireEvent.click(screen.getByTestId('count-close'));
    expect((await screen.findByTestId('count-manager-line')).textContent).toBe('Approbation refusée. Le comptage reste inchangé.');
    expect(approve).toHaveBeenCalledOnce();
  });

  it('names the register and the tender and offers to print', async () => {
    const session = await renderCounting({ registerName: 'Caisse A', onPrint: vi.fn() });
    expect(text('count-title')).toBe('Fermer Caisse A');
    expect(text('count-close')).toBe('Fermer et imprimer');
    await db.pos_orders.insert({
      id: 'order-1', commandId: 'command-order-1', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
      currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 2200, discountMinor: 0, taxMinor: 0,
      totalMinor: 2200, customer: null, syncStatus: 'pending', sessionId: session.id, cashierRef: '7',
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      payments: [{ id: 'order-1-payment-0', method: 'external', amountMinor: 2200 }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Autres moyens de paiement' }));
    expect(text('count-tender-external-label')).toBe('Montant compté pour Carte (€)');
  });

  it('explains a count over the threshold when no approver is provided', async () => {
    await renderCounting({});
    const field = screen.getByRole('textbox', { name: 'Espèces comptées, fonds de caisse inclus' });
    fireEvent.change(field, { target: { value: '1.00' } });
    fireEvent.click(screen.getByTestId('count-close'));
    expect(text('count-manager-line')).toBe('Accord d’un responsable requis. Demandez son accord ou recomptez.');
  });

  it('labels exact and excess counts, and a pending close', async () => {
    let release!: (value: null) => void;
    const approve = () => new Promise<null>((resolve) => { release = resolve; });
    await renderCounting({ approve });
    const field = screen.getByRole('textbox', { name: 'Espèces comptées, fonds de caisse inclus' });
    fireEvent.change(field, { target: { value: '100.00' } });
    expect(text('count-result-word')).toBe('Compte juste');
    fireEvent.change(field, { target: { value: '110.00' } });
    expect(text('count-result-word')).toBe('Excédent');
    fireEvent.click(screen.getByTestId('count-close'));
    expect(text('count-close')).toBe('Fermeture en cours…');
    release(null);
    await screen.findByText('Approbation refusée. Le comptage reste inchangé.');
  });
});

const counts = (pending: number) => ({ pending, rejected: 0, stuck: 0 });
const warn = (kind: SwitchKind, sales = 0, extra: { tillUpdates?: number; parkedSales?: number; paidMinor?: number; open?: boolean } = {}) =>
  switchWarnings({
    kind, outbox: { sales: counts(sales), tillUpdates: counts(extra.tillUpdates ?? 0) },
    parkedSales: extra.parkedSales ?? 0, paidMinor: extra.paidMinor ?? 0, sessionStatus: extra.open ? 'open' : null,
  });
const show = (props: Partial<SwitchConfirmProps> & Pick<SwitchConfirmProps, 'kind' | 'warnings'>) =>
  renderFr(<><SwitchConfirm targetName="Sam" registerName="Caisse A" onConfirm={vi.fn()} onCancel={vi.fn()} {...props} /><PortalHost /></>);

it.each([
  [0, 'Passer la caisse à Sam'], [1, 'Passer quand même la caisse à Sam'],
] as const)('names the handover and its actions with %i unsent sales', (sales, confirm) => {
  show({ kind: 'cashier', warnings: warn('cashier', sales), onPrintHandover: vi.fn() });
  expect(text('switch-confirm-title')).toBe('Passer la caisse à Sam ?');
  expect(text('switch-confirm-description')).toBe('Le tiroir de Caisse A reste ouvert.');
  expect(text('switch-confirm-confirm')).toBe(confirm);
  expect(text('switch-confirm-handover')).toBe('Imprimer le bordereau de passation');
  expect(text('switch-confirm-cancel')).toBe('Annuler');
  if (sales) expect(text('switch-warning-unsentSales')).toBe('1 vente non envoyée');
});

it.each([
  [false, 0, 'Cet appareil passe à Caisse B.', 'Passer à Caisse B'],
  [true, 2, 'Cet appareil passe à Caisse B. Le tiroir de Caisse A reste ouvert pour la personne sur place.', 'Passer quand même à Caisse B'],
] as const)('describes the register switch when open is %s', (open, sales, description, confirm) => {
  show({ kind: 'register', targetName: 'Caisse B', warnings: warn('register', sales, { open }) });
  expect(text('switch-confirm-title')).toBe('Passer à Caisse B ?');
  expect(text('switch-confirm-description')).toBe(description);
  expect(text('switch-confirm-confirm')).toBe(confirm);
});

it.each([
  ['Caisse A', '100 €', 'Caisse A est toujours ouverte avec 100 €. La fermer d’abord ?'],
  ['Caisse A', undefined, 'Caisse A est toujours ouverte. La fermer d’abord ?'],
  [undefined, '100 €', 'La caisse est toujours ouverte avec 100 €. La fermer d’abord ?'],
  [undefined, undefined, 'La caisse est toujours ouverte. La fermer d’abord ?'],
])('offers to close before sign-out with register %s and amount %s', (registerName, amount, title) => {
  show({ kind: 'signOut', registerName, amount, warnings: warn('signOut', 0, { open: true }), onCloseRegister: vi.fn() });
  expect(text('switch-confirm-title')).toBe(title);
  expect(text('switch-confirm-description')).toBe('La caisse reste ouverte pour la relève. La clôture indique qui l’a fermée.');
  expect(text('switch-confirm-confirm')).toBe('Se déconnecter quand même');
  expect(text('switch-confirm-close-register')).toBe('Fermer la caisse');
});

it('offers plain sign-out without warnings', () => {
  show({ kind: 'signOut', warnings: warn('signOut') });
  expect(text('switch-confirm-title')).toBe('Se déconnecter ?');
  expect(text('switch-confirm-confirm')).toBe('Se déconnecter');
});

it('lists the counted and partly paid warnings in French', () => {
  show({ kind: 'signOut', warnings: warn('signOut', 2, { tillUpdates: 3, parkedSales: 1, paidMinor: 200 }) });
  expect(text('switch-warning-unsentSales')).toBe('2 ventes non envoyées');
  expect(text('switch-warning-unsentTillUpdates')).toBe('3 mises à jour de caisse non envoyées');
  expect(text('switch-warning-parkedSales')).toBe('1 vente en attente');
  expect(text('switch-warning-partlyPaidSale')).toBe('Une vente est partiellement réglée');
  expect(text('switch-confirm-confirm')).toBe('Se déconnecter quand même');
});

it('labels one unsent till update and two parked sales', () => {
  show({ kind: 'signOut', warnings: warn('signOut', 0, { tillUpdates: 1, parkedSales: 2 }) });
  expect(text('switch-warning-unsentTillUpdates')).toBe('1 mise à jour de caisse non envoyée');
  expect(text('switch-warning-parkedSales')).toBe('2 ventes en attente');
});

it.each([[false, 'Ouvrir la caisse'], [true, 'Clôturer la caisse']] as const)(
  'labels the title and action when isOpen is %s', (isOpen, label) => {
    renderFr(<RegisterOpenClose isOpen={isOpen} expectedBalance={500} />);
    expect(screen.getAllByText(label)).toHaveLength(2);
    if (isOpen) expect(screen.getByText('Solde attendu')).toBeTruthy();
  },
);

const transactions = [{ method: 'Cash', count: 1, total: 250 }, { method: 'Card', count: 2, total: 150 }];

it('translates summary labels and both transaction plurals', () => {
  renderFr(<RegisterSummary expectedCash={500} actualCash={495} transactions={transactions} />);
  for (const label of ['Tiroir-caisse', 'Montant prévu', 'Montant réel', 'Écart', 'Opérations', '1 opération', '2 opérations']) {
    expect(screen.getByText(label)).toBeTruthy();
  }
});

it('uses the singular English transaction label without a provider', () => {
  render(<RegisterSummary expectedCash={500} actualCash={500} transactions={transactions} />);
  expect(screen.getByText('1 transaction')).toBeTruthy();
});
