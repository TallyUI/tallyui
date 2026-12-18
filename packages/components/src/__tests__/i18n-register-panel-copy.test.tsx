import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeSession, type ApprovalNeeded, type DrawerTerms, type RegisterSession } from '@tallyui/pos';
import { I18nProvider, useT } from '../i18n';
import { RegisterBar } from '../register/register-bar';
import { RegisterColumn } from '../register/register-column';
import { RegisterPanel } from '../register/register-panel';
import { describeSession, RegisterSideLedger } from '../register/register-side-sheet';
import { backdateSession, createRegisterDb, RegisterHarness, seedMovement, seedSession } from './register-harness';

const fr = { fr: {
  'common.cash': 'Espèces',
  'common.detail_separator': ' – ',
  'register_count.tender_card': 'Carte',
  'register.paid_in': 'Entrée d’espèces',
  'register.paid_out': 'Sortie d’espèces',
  'register.no_sale': 'Sans vente',
  'register.label_count': '{label} ({number})',
  'register_panel.register': 'Caisse',
  'register_panel.close_panel': 'Fermer le panneau',
  'register_panel.sales_this_session_one': '{count} vente cette session',
  'register_panel.sales_this_session_other': '{count} ventes cette session',
  'register_panel.approval_needed': 'Approbation requise',
  'register_panel.approval_refused': 'Le magasin a refusé la validation de cette clôture. Un responsable doit la valider à nouveau.',
  'register_panel.approve': 'Approuver',
  'register_panel.expected_in_drawer': 'Montant attendu dans le tiroir',
  'register_panel.other_tenders': 'Autres moyens de paiement',
  'register_panel.cards_to_check': 'Paiements par carte à vérifier',
  'register_panel.refunds_owed': 'Remboursements dus',
  'register_panel.paid_in_out': 'Entrées / sorties',
  'register_panel.movement_line': '{type} : {amount} ({reason})',
  'register_panel.undo': 'Annuler',
  'register_side.closed_at': 'fermée à {time}',
  'register_side.open_since': 'ouverte depuis {time}',
  'register_side.age_hours': '{hours} h {minutes} min',
  'register_side.age_minutes': '{minutes} min',
  'register_side.cashier_fallback': 'Caissier',
  'register_side.opened_by': 'ouverte à {time} par',
  'register_side.print_failed': 'Échec de l’impression. Réessayez.',
  'register_side.print_x_report': 'Imprimer le rapport X',
  'register_side.in_the_drawer': 'dans le tiroir',
  'register_side.session_sales': 'Ventes de la session',
  'register_side.sales_count_one': '{count} vente',
  'register_side.sales_count_other': '{count} ventes',
  'register_side.float': 'Fonds de caisse',
  'register_side.cash_sales': 'Ventes en espèces',
  'register_side.cash_refunds': 'Remboursements en espèces',
  'register_side.late_refunds': 'Remboursements tardifs',
  'register_column.overdue': 'Cette caisse aurait déjà dû être fermée.',
  'register_column.unfinished_close': 'La dernière clôture ne s’est pas terminée.',
  'register_column.finish_closing': 'Terminer la clôture',
  'register_bar.open_menu': 'Ouvrir le menu',
  'register_bar.open_panel': 'Ouvrir le panneau de caisse',
  'register_bar.register_link': 'Caisse ›',
  'register_bar.cashier': 'Caissier : {name}',
  'common.close_register': 'Fermer la caisse',
} };

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;
const button = (name: string) => screen.getByRole('button', { name });
const term = (count: number) => ({ amountMinor: 100 * count, count });
const terms: DrawerTerms = {
  floatMinor: 10000, cashSales: term(1), cashRefunds: term(2), lateCashRefunds: term(3), paidIn: term(4),
  paidOut: term(5), noSales: 6, otherTenders: { external: term(1) }, cardsToCheck: term(7),
  terminalRefundsOwed: term(8), sessionSalesMinor: 1000, expected: { cash: 10000 },
};

afterEach(cleanup);

describe('register views in French', () => {
  let db: Awaited<ReturnType<typeof createRegisterDb>>;
  let session: RegisterSession;
  beforeEach(async () => {
    db = await createRegisterDb();
    session = await seedSession(db);
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  function seedSale(id: string) {
    return db.pos_orders.insert({
      id, commandId: `command-${id}`, createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
      currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 1000, discountMinor: 0, taxMinor: 0,
      totalMinor: 1000, customer: null, syncStatus: 'pending', sessionId: session.id, cashierRef: '7',
      taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      payments: [{ id: `${id}-payment-0`, method: 'external', amountMinor: 1000 }],
    });
  }

  it('labels the dialog, movement rows, reapproval and both sales plurals', async () => {
    await seedSale('sale-1');
    const movement = await seedMovement(db, session.id, 'paid_out', 700, 'Milk');
    const approvalNeeded: ApprovalNeeded = {
      closureId: 'closure-1', sessionId: session.id, variance: { cash: -700 },
      code: 'register_approval_invalid', reason: 'expired', liveAtStore: true,
    };
    render(<RegisterHarness db={db}>{(register) => (
      <RegisterPanel register={{ ...register, terms, approvalNeeded }} currency="EUR" open
        onOpenChange={vi.fn()} reapprove={async () => ({ approvedBy: 'mgr-2', approval: 'proof-2' })} />
    )}</RegisterHarness>, { wrapper });
    expect(await screen.findByText('1 vente cette session')).toBe(screen.getByTestId('register-panel-sales-count'));
    expect(screen.getByTestId('register-panel-amount').textContent).toBe('Caisse');
    expect(button('Fermer le panneau')).toBe(screen.getByTestId('register-panel-dismiss'));
    expect(screen.getByText('Espèces')).toBeTruthy();
    for (const name of ['Entrée d’espèces', 'Sortie d’espèces', 'Sans vente', 'Fermer la caisse', 'Approuver']) {
      expect(button(name)).toBeTruthy();
    }
    for (const label of ['Montant attendu dans le tiroir', 'Autres moyens de paiement', 'Paiements par carte à vérifier (7)',
      'Remboursements dus (8)', 'Approbation requise', 'Le magasin a refusé la validation de cette clôture. Un responsable doit la valider à nouveau.']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    fireEvent.click(button('Entrées / sorties'));
    expect(screen.getByTestId(`movement-row-${movement.id}`).textContent).toBe('Sortie d’espèces : €7.00 (Milk)');
    expect(button('Annuler')).toBe(screen.getByTestId(`movement-void-${movement.id}`));
    await seedSale('sale-2');
    expect(await screen.findByText('2 ventes cette session')).toBe(screen.getByTestId('register-panel-sales-count'));
  });

  it('labels the side header, opener, hero, footer and print failure', async () => {
    await seedSale('sale-1');
    const opened = new Date(session.opened_at_gmt);
    const time = `${String(opened.getHours()).padStart(2, '0')}:${String(opened.getMinutes()).padStart(2, '0')}`;
    const now = () => new Date(opened.getTime() + 15 * 60_000);
    const onPrintXReport = vi.fn().mockRejectedValue(new Error('Printer'));
    const side = (openedBy?: { name: string }) => <RegisterHarness db={db}>{(register) => (
      <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} presentation="side"
        now={now} openedBy={openedBy} onPrintXReport={onPrintXReport} />
    )}</RegisterHarness>;
    const view = render(side(), { wrapper });
    expect((await screen.findByTestId('register-panel-description')).textContent).toBe(`ouverte depuis ${time} – 15 min – Caissier`);
    await waitFor(() => expect(screen.getByTestId('register-panel-session-sales').textContent).toBe('Ventes de la session €10.00 – 1 vente'));
    expect(screen.getByTestId('register-panel-amount').textContent).toBe('Caisse');
    expect(screen.getByText('dans le tiroir')).toBeTruthy();
    expect(button('Fermer la caisse')).toBe(screen.getByTestId('register-panel-close'));
    fireEvent.click(button('Imprimer le rapport X'));
    expect((await screen.findByTestId('register-panel-print-error')).textContent).toBe('Échec de l’impression. Réessayez.');
    view.rerender(side({ name: 'Ada Lovelace' }));
    expect(screen.getByTestId('register-panel-opened-by').textContent).toBe(`ouverte à ${time} parAL`);
    await seedSale('sale-2');
    await waitFor(() => expect(screen.getByTestId('register-panel-session-sales').textContent).toBe('Ventes de la session €20.00 – 2 ventes'));
  });

  it.each([false, true])('labels the close action when interrupted is %s', async (interrupted) => {
    await backdateSession(db, session.id);
    if (interrupted) await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    render(<RegisterHarness db={db} overrides={{ expectedCloseTime: '00:00' }}>{(register) => (
      <RegisterColumn register={register} registerId="register" registers={[{ id: 'register', name: 'Front' }]}
        onPick={vi.fn()} currency="EUR" cartEmpty><div>Cart</div></RegisterColumn>
    )}</RegisterHarness>, { wrapper });
    expect(await screen.findByText(interrupted ? 'La dernière clôture ne s’est pas terminée.' : 'Cette caisse aurait déjà dû être fermée.')).toBeTruthy();
    expect(button(interrupted ? 'Terminer la clôture' : 'Fermer la caisse')).toBeTruthy();
  });

  it('labels the register bar controls', async () => {
    render(<RegisterHarness db={db}>{(register) => (
      <RegisterBar register={register} registerId="register" online multiRegister={false} onOpenPanel={vi.fn()}
        onOpenMenu={vi.fn()} cashier={{ name: 'Ada Lovelace', onPress: vi.fn() }} />
    )}</RegisterHarness>, { wrapper });
    expect((await screen.findByRole('button', { name: 'Ouvrir le panneau de caisse' })).textContent).toBe('Caisse ›');
    expect(button('Ouvrir le menu')).toBe(screen.getByTestId('register-bar-menu'));
    expect(button('Caissier : Ada Lovelace')).toBe(screen.getByTestId('register-bar-cashier'));
  });
});

it('describes a closed session with its age and named opener', () => {
  const at = (hours: number, minutes: number) => new Date(2026, 9, 20, hours, minutes);
  const closed = { status: 'closed', opened_at_gmt: at(9, 0).toISOString(), closed_at_gmt: at(10, 30).toISOString() } as RegisterSession;
  const { result } = renderHook(() => useT(), { wrapper });
  expect(describeSession(result.current, closed, undefined, at(15, 0), 'Ada')).toBe('fermée à 10:30 – 1 h 30 min – Ada');
});

it('labels every visible ledger row, with counts on the drawer lines', () => {
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />, { wrapper });
  fireEvent.click(screen.getByTestId('register-panel-other-tenders-toggle'));
  expect(screen.getByText('Carte')).toBeTruthy();
  fireEvent.click(screen.getByTestId('register-panel-expected'));
  for (const label of ['Fonds de caisse', 'Ventes en espèces (1)', 'Remboursements en espèces (2)', 'Remboursements tardifs (3)',
    'Entrée d’espèces (4)', 'Sortie d’espèces (5)', 'Sans vente (6)', 'Montant attendu dans le tiroir', 'Autres moyens de paiement',
    'Paiements par carte à vérifier (7)', 'Remboursements dus (8)']) {
    expect(screen.getByText(label)).toBeTruthy();
  }
});
