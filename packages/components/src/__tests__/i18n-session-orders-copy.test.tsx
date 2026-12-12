import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportTable } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { SessionCard, type OpenSessionRow, type SessionCardProps } from '../reports';
import { OrdersChecklist } from '../reports/orders-checklist';

afterEach(cleanup);

const fr = { fr: {
  'session_card.expected': 'Attendu',
  'session_card.print_x_report': 'Imprimer le rapport X',
  'session_card.print_failed': "Échec de l'impression. Réessayez.",
  'session_card.since': 'depuis {time} · {cashier}',
  'session_card.since_sales': '{since} – {sales}',
  'session_card.status_register': '{register} – {status}',
  'session_card.cashier_fallback': 'Caissier',
  'session_card.sales_count_one': '{count} vente',
  'session_card.sales_count_other': '{count} ventes',
  'orders_checklist.toggle_all': 'Tout sélectionner',
  'orders_checklist.all_orders': 'Toutes les commandes',
  'orders_checklist.left_out_one': '{count} exclue',
  'orders_checklist.left_out_other': '{count} exclues',
  'orders_checklist.include_order': 'Inclure la commande {number}',
  'orders_checklist.time_cashier': '{cashier}, {time}',
  'orders_checklist.none': 'Aucune commande sur cette période',
  'orders_checklist.more_one': 'et {count} de plus',
  'orders_checklist.more_other': 'et {count} de plus',
  'register.status_open': 'Ouvert',
  'register.status_counting': 'Comptage en cours',
} };

const session: OpenSessionRow = {
  id: 'morning', registerName: 'Front', status: 'open', openedAt: '2026-12-02T08:30:00Z',
  openedBy: 'cashier-7', openedByName: 'Ana', sales: 3, expectedMinor: 12550,
};
const defaults = { session, currency: 'GBP', timezone: 'Europe/Madrid' };
const renderSession = (props: Partial<SessionCardProps>) => render(
  <I18nProvider locale="fr" resources={fr}><SessionCard {...defaults} {...props} /></I18nProvider>,
);

describe('SessionCard translations', () => {
  it('shows the expected label, unescaped opener, singular sale and print feedback in French', async () => {
    renderSession({ session: { ...session, openedByName: 'Ana & Bo', sales: 1 }, onPrintXReport: vi.fn().mockRejectedValue(new Error('offline')) });
    expect(screen.getByText('Attendu')).toBeTruthy();
    expect(screen.getByTestId('session-status').textContent).toBe('Front – Ouvert');
    expect(screen.getByText('depuis 09:30 · Ana & Bo – 1 vente')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimer le rapport X' }));
    expect((await screen.findByTestId('session-print-error')).textContent).toBe("Échec de l'impression. Réessayez.");
  });

  it('uses the French cashier fallback and plural sales', () => {
    renderSession({ session: { ...session, openedByName: undefined, sales: 2 } });
    expect(screen.getByText('depuis 09:30 · Caissier – 2 ventes')).toBeTruthy();
  });

  it('shows the French counting status and leaves out sales when unknown', () => {
    renderSession({ session: { ...session, status: 'counting', sales: undefined } });
    expect(screen.getByTestId('session-status').textContent).toBe('Front – Comptage en cours');
    expect(screen.getByText('depuis 09:30 · Ana')).toBeTruthy();
  });
});

const rows: ReportTable['rows'] = Array.from({ length: 61 }, (_, index) => {
  const key = 1001 + index;
  const cells = [`#${key}`, '09:30', 'Ana', 'Cash', '£2.00'];
  return { key, cells, raw: [key, '09:30', 'Ana', 'Cash', 2] };
});
const renderOrders = (orders: ReportTable['rows'], excluded: number) => render(
  <I18nProvider locale="fr" resources={fr}><OrdersChecklist rows={orders} excluded={excluded} /></I18nProvider>,
);

describe('OrdersChecklist translations', () => {
  it('renders French selection labels, excluded count and overflow count', () => {
    renderOrders(rows, 2);
    expect(screen.getByRole('checkbox', { name: 'Tout sélectionner' })).toBeTruthy();
    expect(screen.getByText('Toutes les commandes')).toBeTruthy();
    expect(screen.getByText('2 exclues')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Inclure la commande 1001' })).toBeTruthy();
    expect(screen.getAllByText('Ana, 09:30')).toHaveLength(60);
    expect(screen.getByText('et 1 de plus')).toBeTruthy();
  });

  it('shows the empty list message in French', () => {
    renderOrders([], 0);
    expect(screen.getByText('Aucune commande sur cette période')).toBeTruthy();
  });
});
