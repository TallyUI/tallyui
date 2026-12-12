import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { CashierSheet, type CashierSheetDrawer, type CashierSheetProps } from '../register/cashier-sheet';
import { HandoverSlip, type HandoverSlipProps } from '../register/handover-slip';

const fr = { fr: {
  'common.cash': 'Espèces',
  'common.close': 'Fermer',
  'common.detail_separator': ' – ',
  'cashier_sheet.your_sales_today': 'Vos ventes du jour',
  'cashier_sheet.sales_one': '{count} vente',
  'cashier_sheet.sales_other': '{count} ventes',
  'cashier_sheet.awaiting_store_one': 'En attente du magasin · {count} vente',
  'cashier_sheet.awaiting_store_other': 'En attente du magasin · {count} ventes',
  'cashier_sheet.sent_when_online': 'Envoi lors de votre connexion en ligne.',
  'cashier_sheet.finish_payment_first': 'Terminez d’abord le paiement',
  'cashier_sheet.store': 'Magasin',
  'cashier_sheet.register': 'Caisse',
  'cashier_sheet.switch': 'Changer',
  'cashier_sheet.sign_out': 'Se déconnecter',
  'cashier_sheet.hand_till_to': 'Passer la caisse à',
  'cashier_sheet.finish_count_first': 'Terminez ou abandonnez d’abord le comptage',
  'cashier_sheet.open_carts_one': '{count} panier ouvert',
  'cashier_sheet.open_carts_other': '{count} paniers ouverts',
  'cashier_sheet.another_account': 'Autre compte…',
  'cashier_sheet.in_the_drawer': 'Dans le tiroir',
  'cashier_sheet.register_closed': 'Caisse fermée · dernière clôture {closure}',
  'cashier_sheet.counting_since': 'Comptage depuis {time} · revenir au comptage',
  'cashier_sheet.verbs_open': 'Déposer · Retirer · Fermer la caisse',
  'cashier_sheet.verbs_closed': 'Dernière clôture · Ouvrir la caisse',
  'cashier_sheet.figures_pending': 'Les chiffres seront disponibles à la prochaine synchronisation.',
  'cashier_sheet.opened_at': 'ouverte à {time}',
  'cashier_sheet.opened_at_by': 'ouverte à {time} par',
  'cashier_sheet.register_opened': '{register} – {opened}',
  'handover_slip.title': 'Bordereau de passation',
  'handover_slip.open_since': 'ouverte depuis {time}',
  'handover_slip.handed_over_by': 'Caisse remise par {name}',
  'handover_slip.sales_one': '{count} vente effectuée',
  'handover_slip.sales_other': '{count} ventes effectuées',
  'handover_slip.expected_tender': 'Montant attendu : {amount} ({tender})',
  'switch_confirm.unsent_sales_one': '{count} vente non envoyée',
  'switch_confirm.unsent_sales_other': '{count} ventes non envoyées',
  'switch_confirm.unsent_till_updates_one': '{count} mise à jour de caisse non envoyée',
  'switch_confirm.unsent_till_updates_other': '{count} mises à jour de caisse non envoyées',
} };

afterEach(cleanup);
const text = (id: string) => screen.getByTestId(id).textContent;
const show = (props: Partial<CashierSheetProps>) => render(
  <I18nProvider locale="fr" resources={fr}>
    <CashierSheet cashier={{ name: 'Sam Lee' }} onSignOut={vi.fn()} onOpenChange={vi.fn()} {...props} />
    <PortalHost />
  </I18nProvider>,
);

describe('CashierSheet in French', () => {
  it('labels the close controls, places, switch actions and sign out', () => {
    show({ showHeaderClose: true, showClose: true, store: { name: 'Main St', onSwitch: vi.fn() }, register: { name: 'Till 2', onSwitch: vi.fn() } });
    expect(screen.getAllByRole('button', { name: 'Fermer' })).toContain(screen.getByTestId('cashier-sheet-x'));
    expect(text('cashier-sheet-close')).toBe('Fermer');
    expect(within(screen.getByTestId('cashier-sheet-store')).getByText('Magasin')).toBeTruthy();
    expect(within(screen.getByTestId('cashier-sheet-register')).getByText('Caisse')).toBeTruthy();
    expect(text('cashier-sheet-store-switch')).toBe('Changer');
    expect(text('cashier-sheet-register-switch')).toBe('Changer');
    expect(text('cashier-sheet-sign-out')).toBe('Se déconnecter');
  });

  it.each([
    [1, 1, '1 vente', 'En attente du magasin · 1 vente'],
    [2, 3, '2 ventes', 'En attente du magasin · 3 ventes'],
  ] as const)('shows today’s sales (%i) and sales awaiting the store (%i)', (salesCount, awaitingStore, sales, awaiting) => {
    show({ salesToday: { amountMinor: 1200, currency: 'EUR', salesCount }, awaitingStore, paying: true });
    expect(screen.getByText('Vos ventes du jour')).toBeTruthy();
    expect(text('cashier-sheet-sales-count')).toBe(sales);
    expect(screen.getByText(awaiting)).toBeTruthy();
    expect(screen.getByText('Envoi lors de votre connexion en ligne.')).toBeTruthy();
    expect(text('cashier-sheet-hold')).toBe('Terminez d’abord le paiement');
  });

  it('labels the handover choices, open carts and count hold', () => {
    show({ handTo: {
      cashiers: [{ id: 'ben', name: 'Ben', openCarts: 2 }, { id: 'cy', name: 'Cy', openCarts: 1 }],
      onHandTo: vi.fn(), onAnotherAccount: vi.fn(), counting: true,
    } });
    expect(screen.getByText('Passer la caisse à')).toBeTruthy();
    expect(text('cashier-sheet-count-hold')).toBe('Terminez ou abandonnez d’abord le comptage');
    expect(text('cashier-sheet-open-carts-ben')).toBe('2 paniers ouverts');
    expect(text('cashier-sheet-open-carts-cy')).toBe('1 panier ouvert');
    expect(screen.getByText('Autre compte…')).toBeTruthy();
  });

  const drawer: Extract<CashierSheetDrawer, { state: 'open' | 'counting' }> = {
    state: 'open', figure: { kind: 'cash', amountMinor: 12345, currency: 'USD' },
    openedAt: '09:05', registerName: 'Front', onOpen: vi.fn(),
  };

  it.each([
    [{ name: 'Ada' }, 'Front – ouverte à 09:05 par'],
    [undefined, 'Front – ouverte à 09:05'],
  ] as const)('labels an open cash drawer with opener %j', (opener, line) => {
    show({ drawer: { ...drawer, opener } });
    expect(screen.getByText('Dans le tiroir')).toBeTruthy();
    expect(text('cashier-sheet-drawer-opener')).toBe(line);
    expect(text('cashier-sheet-drawer-verbs')).toBe('Déposer · Retirer · Fermer la caisse');
  });

  it.each([
    [{ name: 'Ada' }, 'ouverte à 09:05 par'],
    [undefined, 'ouverte à 09:05'],
  ] as const)('labels an open drawer with no register name, opener %j, with no separator', (opener, line) => {
    show({ drawer: { ...drawer, registerName: undefined, opener } });
    expect(text('cashier-sheet-drawer-opener')).toBe(line);
  });

  it('explains pending figures', () => {
    show({ drawer: { ...drawer, figure: { kind: 'pending' } } });
    expect(text('cashier-sheet-drawer-opener')).toBe('Les chiffres seront disponibles à la prochaine synchronisation.');
  });

  it('shows sales for a blind drawer', () => {
    show({ drawer: { ...drawer, figure: { kind: 'blind', salesCount: 2 } } });
    expect(text('cashier-sheet-drawer-figure')).toBe('2 ventes');
  });

  it('shows the way back to a count', () => {
    show({ drawer: { ...drawer, state: 'counting', countingSince: '10:30' } });
    expect(text('cashier-sheet-drawer-verbs')).toBe('Comptage depuis 10:30 · revenir au comptage');
  });

  it('labels the last closure and closed drawer actions', () => {
    show({ drawer: { state: 'closed', lastClosure: 42, onOpen: vi.fn() } });
    expect(text('cashier-sheet-drawer-figure')).toBe('Caisse fermée · dernière clôture 42');
    expect(text('cashier-sheet-drawer-verbs')).toBe('Dernière clôture · Ouvrir la caisse');
  });
});

describe('HandoverSlip in French', () => {
  it.each([
    [1, '1 vente effectuée', '1 vente non envoyée', '1 mise à jour de caisse non envoyée'],
    [2, '2 ventes effectuées', '2 ventes non envoyées', '2 mises à jour de caisse non envoyées'],
  ] as const)('labels the slip, expected cash and counts of %i', (count, sales, unsentSales, unsentUpdates) => {
    const slip: HandoverSlipProps['slip'] = {
      registerName: 'Till 1', cashierName: 'Sam', openedByName: 'Alex', openedAtTime: '08:00',
      expected: { cash: 15000 }, salesCount: count, unsentSales: count, unsentTillUpdates: count,
    };
    render(<I18nProvider locale="fr" resources={fr}><HandoverSlip slip={slip} currency="USD" /></I18nProvider>);
    expect(text('handover-slip-title')).toBe('Bordereau de passation');
    expect(text('handover-slip-register')).toBe('Till 1 – ouverte depuis 08:00 – Alex');
    expect(text('handover-slip-cashier')).toBe('Caisse remise par Sam');
    expect(text('handover-slip-sales')).toBe(sales);
    expect(text('handover-slip-expected-cash')).toBe(`Montant attendu : ${formatMoney({ amount: 15000, currency: 'USD' })} (Espèces)`);
    expect(text('handover-slip-unsent-sales')).toBe(unsentSales);
    expect(text('handover-slip-unsent-till-updates')).toBe(unsentUpdates);
  });

  it('joins a hand-over slip with an empty register name', () => {
    const slip: HandoverSlipProps['slip'] = {
      registerName: '', cashierName: 'Sam', openedByName: 'Alex', openedAtTime: '08:00',
      expected: { cash: 15000 }, salesCount: 1, unsentSales: 1, unsentTillUpdates: 1,
    };
    render(<I18nProvider locale="fr" resources={fr}><HandoverSlip slip={slip} currency="USD" /></I18nProvider>);
    expect(text('handover-slip-register')).toBe('ouverte depuis 08:00 – Alex');
  });
});
