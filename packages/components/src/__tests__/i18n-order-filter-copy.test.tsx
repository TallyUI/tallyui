import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderFilterField } from '@tallyui/core';
import { presetRange } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { OrderFilterBar, type OrderFilterBarProps } from '../order/order-filter-bar';

afterEach(cleanup);

const ALL: OrderFilterField[] = ['status', 'customerId', 'cashierId', 'registerId', 'paymentMethod', 'storeId', 'createdVia', 'dateRange'];
const OPTIONS: NonNullable<OrderFilterBarProps['options']> = {
  status: [{ value: 'completed', label: 'Completed' }, { value: 'refunded', label: 'Refunded' }],
  paymentMethod: [
    { value: 'stripe', label: 'Stripe', kind: 'card' },
    { value: 'pos_cash', label: 'Cash', kind: 'cash' },
    { value: 'cheque', label: 'Cheque' },
    { value: 'square', label: 'Square', kind: 'card' },
  ],
  customer: [{ value: '0', label: 'Guest' }, { value: '12', label: 'Jane Smith' }, { value: '13', label: 'Bob Jones' }],
  cashier: [{ value: '1', label: 'Ada' }],
  register: [{ value: 'reg-1', label: 'Front till' }],
  store: [{ value: '2', label: 'Downtown' }],
  createdVia: [{ value: 'woocommerce-pos', label: 'POS' }, { value: 'checkout', label: 'Online Store' }],
};
const now = () => new Date('2026-11-11T01:00:00Z');
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const fr = { fr: {
  'order_filter_bar.date_range': 'Plage de dates',
  'order_filter_bar.today': "Aujourd'hui",
  'order_filter_bar.yesterday': 'Hier',
  'date_range.preset_this_week': 'Cette semaine',
  'order_filter_bar.status': 'Statut',
  'order_filter_bar.payment_method': 'Moyen de paiement',
  'order_filter_bar.no_payment_methods': 'Aucun moyen de paiement',
  'order_filter_bar.select_customer': 'Choisir un client',
  'order_filter_bar.select_cashier': 'Choisir un caissier',
  'order_filter_bar.search_cashiers': 'Rechercher des caissiers',
  'order_filter_bar.created_via': 'Créé via',
  'order_filter_bar.store': 'Boutique',
  'order_filter_bar.select_register': 'Choisir une caisse',
  'order_filter_bar.clear_all': 'Tout effacer',
  'calendar.previous_month': 'Mois précédent',
  'calendar.next_month': 'Mois suivant',
  'common.done': 'Terminé',
  'common.search_customers': 'Rechercher des clients',
} };

function setup(props: Partial<OrderFilterBarProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <OrderFilterBar value={{}} onChange={vi.fn()} fields={ALL} options={OPTIONS} timezone="Australia/Sydney" now={now} {...props} />
    <PortalHost />
  </I18nProvider>);
}

describe('OrderFilterBar with a French catalogue', () => {
  it('renders the seven translated chips in order', () => {
    setup();
    const chips = screen.getAllByTestId(/^order-filter-(?!bar\b)[a-z-]+$/);
    expect(chips.map((chip) => chip.textContent)).toEqual(['Statut', 'Moyen de paiement', 'Choisir un client',
      'Choisir un caissier', 'Créé via', 'Choisir une caisse', 'Plage de dates']);
  });

  it.each([['today', "Aujourd'hui"], ['yesterday', 'Hier']] as const)('labels the %s date preset', (preset, label) => {
    setup({ value: { dateRange: presetRange(preset, now(), 'Australia/Sydney') } });
    expect(screen.getByTestId('order-filter-date').textContent).toBe(label);
  });

  it('shows a custom date range in French', () => {
    setup({ value: { dateRange: { from: '2026-10-28', to: '2026-11-03' } } });
    expect(screen.getByTestId('order-filter-date').textContent).toBe('28 oct. – 3 nov.');
  });

  it('translates the empty payment menu', () => {
    setup({ options: { ...OPTIONS, paymentMethod: [] } });
    press('order-filter-payment-method');
    expect(within(screen.getByTestId('order-filter-payment-method-menu')).getByText('Aucun moyen de paiement')).toBeTruthy();
  });

  it.each([['customer', 'Rechercher des clients'], ['cashier', 'Rechercher des caissiers']])('translates the %s search placeholder', (pill, placeholder) => {
    setup();
    press(`order-filter-${pill}`);
    expect(screen.getByTestId(`order-filter-${pill}-search`).getAttribute('placeholder')).toBe(placeholder);
  });

  it('translates both store menu group labels', () => {
    setup();
    press('order-filter-store');
    expect(within(screen.getByTestId('order-filter-store-created-via')).getByText('Créé via')).toBeTruthy();
    expect(within(screen.getByTestId('order-filter-store-stores')).getByText('Boutique')).toBeTruthy();
  });

  it('translates the clear action when two pills differ from initial', () => {
    setup({ initial: { cashierId: '1' }, value: { cashierId: '1', status: 'completed', paymentMethod: 'stripe' } });
    expect(screen.getByTestId('orders-filter-clear-all').textContent).toBe('Tout effacer');
  });

  it('translates the date popover action and calendar arrow names', () => {
    setup();
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-done').textContent).toBe('Terminé');
    expect(screen.getByTestId('order-filter-date-thisWeek').textContent).toBe('Cette semaine');
    expect(screen.getByTestId('order-filter-date-calendar-prev').getAttribute('aria-label')).toBe('Mois précédent');
    expect(screen.getByTestId('order-filter-date-calendar-next').getAttribute('aria-label')).toBe('Mois suivant');
    expect(screen.getByTestId('order-filter-date-calendar-title').textContent).toBe('novembre 2026');
  });

  it('falls back to English dates when Intl rejects the language tag', () => {
    render(<I18nProvider locale="sr@latin" resources={fr}>
      <OrderFilterBar value={{ dateRange: { from: '2026-10-28', to: '2026-11-03' } }} onChange={vi.fn()}
        fields={ALL} options={OPTIONS} timezone="Australia/Sydney" now={now} />
      <PortalHost />
    </I18nProvider>);
    expect(screen.getByTestId('order-filter-date').textContent).toBe('28 Oct – 3 Nov');
    press('order-filter-date');
    expect(screen.getByTestId('order-filter-date-calendar-title').textContent).toBe('October 2026');
  });
});
