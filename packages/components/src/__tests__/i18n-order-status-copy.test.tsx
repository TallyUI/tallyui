import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreOrder } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { OrderStatusBadge, type OrderStatus } from '../order/order-status-badge';
import { OrderTable, type OrderTableProps } from '../order/order-table';
import { useStoreOrderColumns, type StoreOrderColumnsOptions } from '../order/store-order-columns';

const fr = { fr: {
  'order_status.pending': 'En attente',
  'order_status.processing': 'En cours',
  'order_status.completed': 'Terminée',
  'order_status.refunded': 'Remboursée',
  'order_status.partially_refunded': 'Partiellement remboursée',
  'order_status.cancelled': 'Annulée',
  'order_status.on_hold': 'En pause',
  'order_status.failed': 'Échouée',
  'order_status.pos_open': 'POS ouverte',
  'order_status.pos_partial': 'POS partielle',
  'order_status.trash': 'Corbeille',
  'order_status.checkout_draft': 'Brouillon',
  'store_order_columns.status': 'Statut',
  'store_order_columns.number': 'Numéro de commande',
  'store_order_columns.customer': 'Client',
  'store_order_columns.date_paid': 'Date de paiement',
  'store_order_columns.created_via': 'Créée via',
  'store_order_columns.cashier': 'Caissier',
  'store_order_columns.register': 'Caisse',
  'store_order_columns.payment_method': 'Moyen de paiement',
  'store_order_columns.filter_by': 'Filtrer les commandes par {name}',
  'store_order_columns.customer_id': 'Identifiant : {id}',
  'common.date_created': 'Date de création',
  'common.total': 'Total TTC',
  'common.guest': 'Invité',
} };

type Fields = Pick<StoreOrder, 'id'> & Partial<StoreOrder>;
const order = (fields: Fields): StoreOrder => ({
  reference: '#' + fields.id, status: 'completed', placedAt: '2026-12-01T09:00:00Z', customer: { id: 'cus_' + fields.id, name: 'N' + fields.id },
  lines: [], fees: [], shipping: [], coupons: [], taxLines: [], refunds: [], payments: [],
  discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1000, currency: 'USD', pricesIncludeTax: false, ...fields,
});
const baseOptions: StoreOrderColumnsOptions = { formatDate: (iso) => 'D:' + iso, locale: 'en-US' };

function Table({ options, ...props }: { options?: Partial<StoreOrderColumnsOptions> } & Omit<OrderTableProps<StoreOrder>, 'columns' | 'getRowId'>) {
  const columns = useStoreOrderColumns({ ...baseOptions, ...options });
  return <OrderTable columns={columns} getRowId={(o) => o.id} {...props} />;
}

afterEach(cleanup);

describe('French order status and column copy', () => {
  it.each([
    ['completed', 'Terminée'], ['canceled', 'Annulée'], ['cancelled', 'Annulée'],
    ['partially-refunded', 'Partiellement remboursée'],
    ['on-hold', 'En pause'], ['checkout-draft', 'Brouillon'], ['wc-custom', 'wc-custom'],
  ])('shows the badge label for %s', (status, label) => {
    render(<I18nProvider locale="fr" resources={fr}><OrderStatusBadge status={status as OrderStatus} /></I18nProvider>);
    expect(screen.getByText(label)).toBeDefined();
  });

  it('translates all headers, filter button names and customer fallbacks', () => {
    const visible = ['status', 'number', 'customer', 'date_created', 'date_paid', 'created_via', 'cashier', 'register', 'payment_method', 'total'];
    render(
      <I18nProvider locale="fr" resources={fr}>
        <Table options={{ visible, onFilterStatus: vi.fn(), onFilterCustomer: vi.fn() }} items={[
          order({ id: 'named', status: 'on-hold', customer: { id: 'ann', name: 'Ann' } }),
          order({ id: 'guest', customer: null }), order({ id: 'unnamed', customer: { id: '42' } }),
        ]} />
      </I18nProvider>,
    );
    for (const header of ['Statut', 'Numéro de commande', 'Client', 'Date de création', 'Date de paiement',
      'Caissier', 'Caisse', 'Moyen de paiement', 'Total TTC']) {
      expect(screen.getByText(header)).toBeDefined();
    }
    // v2's created_via head draws no text; the translated header is its accessible name.
    expect(screen.getByRole('columnheader', { name: 'Créée via' }).textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Filtrer les commandes par En pause' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Filtrer les commandes par Ann' })).toBeDefined();
    expect(screen.getByText('Invité')).toBeDefined();
    expect(screen.getByText('Identifiant : 42')).toBeDefined();
  });
});
