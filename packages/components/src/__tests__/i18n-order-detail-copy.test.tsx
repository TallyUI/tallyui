import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { PortalHost } from '@tallyui/primitives';
import { formatMoney } from '@tallyui/core';
import type { PosOrder, PosRefund } from '@tallyui/pos';
import { OrdersList } from '../sale/orders-list';
import { I18nProvider } from '../i18n';
import { OrderDetail } from '../order/order-detail';
import { OrderDetailActions } from '../order/order-detail-actions';
import { OrderTable, type OrderTableColumn } from '../order/order-table';

const fr = { fr: {
  'orders.refund_not_confirmed_amount': 'Remboursement non confirmé {amount}',
  'order_detail.items': 'Articles',
  'order_detail.col_qty': 'Qté',
  'order_detail.col_item': 'Article',
  'order_detail.col_price': 'Prix',
  'order_detail.col_total': 'Montant',
  'order_detail.totals': 'Totaux',
  'order_detail.fees': 'Frais',
  'order_detail.exemption_reason': "Motif d'exonération",
  'order_detail.certificate': 'Certificat',
  'order_detail.not_sent': 'Conservée sur cette caisse ; non envoyée à la boutique.',
  'order_detail.released_title': 'Paiements par carte retirés',
  'order_detail.released_line': '{amount} retiré par {name} le {time} : {reason}.',
  'order_detail.released_reference': 'Référence du paiement : {reference}',
  'order_detail.released_no_reference': 'Aucune référence de paiement.',
  'order_detail_actions.delete': 'Supprimer',
  'order_detail_actions.refund': 'Rembourser',
  'order_detail_actions.sync': 'Synchroniser',
  'order_detail_actions.reopen': 'Rouvrir',
  'order_detail_actions.delete_title': 'Supprimer la commande {number}',
  'order_detail_actions.delete_description': 'Voulez-vous vraiment supprimer cette commande ?',
  'order_table.sort_by': 'Trier par {column}',
  'order_table.loading': 'Chargement',
  'order_table.open_order': 'Ouvrir la commande',
  'common.subtotal': 'Sous-total',
  'common.discount': 'Remise',
  'common.shipping': 'Livraison',
  'common.tax': 'Taxe',
  'common.total': 'Total TTC',
  'common.close': 'Fermer',
  'common.receipt': 'Reçu',
  'common.actions': 'Actions',
} };

// jsdom's window reads 0 x 0 (a phone); keep the wide layout so the Price head is drawn.
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

describe('French order copy', () => {
  it('labels the unconfirmed amount on an expanded till order', () => {
    const createdAt = '2026-09-25T10:00:00Z';
    const order: PosOrder = { id: 'local', commandId: 'sale', createdAt, updatedAt: createdAt, currency: 'EUR', syncStatus: 'applied',
      pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
      customer: null, subtotalMinor: 1000, taxMinor: 0, discountMinor: 0,
      totalMinor: 1000, serverRefs: { orderId: 'store', totalMinor: 1000 }, lines: [], payments: [] };
    const refund: PosRefund = {
      id: 'r', commandId: 'cmd', sessionId: 'session', registerId: 'till', envelope: {} as PosRefund['envelope'],
      createdAt, updatedAt: createdAt, orderId: 'store', status: 'applied', result: { totalMinor: 1000, byMethod: { card: 1000 },
        refunds: [{ id: 'r', paymentId: 'p', state: 'pending', totalMinor: 1000 }] },
    };
    render(<I18nProvider locale="fr" resources={fr}>
      <OrdersList orders={[order]} refunds={[refund]} onRetry={async () => 0} />
    </I18nProvider>);
    fireEvent.click(screen.getByTestId('order-row-local'));
    expect(screen.getByTestId('order-refund-parts-unconfirmed-local').textContent)
      .toBe(`Remboursement non confirmé ${formatMoney({ amount: 1000, currency: 'EUR' })}`);
  });

  it('labels the items, totals and tax exemption details', () => {
    render(<I18nProvider locale="fr" resources={fr}>
      <OrderDetail orderNumber="#1042" status="completed" lineItems={[{ name: 'Widget', quantity: 2, unitPrice: '10.00', total: '20.00' }]}
        subtotal="20.00" tax="2.00" total="22.00" discount="-$2.00" shipping="$5.00" fees="$1.50"
        taxExemptReason={{ text: 'Charity', certificateId: 'ST5-0042', notSent: true }} />
    </I18nProvider>);
    for (const label of ['Articles', 'Qté', 'Article', 'Prix', 'Montant', 'Totaux',
      'Sous-total', 'Remise', 'Livraison', 'Frais', 'Taxe', 'Total TTC',
      "Motif d'exonération", 'Certificat', 'Conservée sur cette caisse ; non envoyée à la boutique.']) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it('labels released payments with and without a reference', () => {
    const payment = { amount: '10 €', name: 'Léa', time: '2 décembre', reason: 'Délai dépassé' };
    render(<I18nProvider locale="fr" resources={fr}>
      <OrderDetail orderNumber="#1042" status="completed" lineItems={[]} subtotal="20.00" total="20.00"
        releasedPayments={[{ ...payment, id: 'a', reference: 'REF-7' }, { ...payment, id: 'b', amount: '5 €' }]} />
    </I18nProvider>);
    for (const label of ['Paiements par carte retirés', '10 € retiré par Léa le 2 décembre : Délai dépassé.',
      'Référence du paiement : REF-7', '5 € retiré par Léa le 2 décembre : Délai dépassé.', 'Aucune référence de paiement.']) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it('labels every action and names the order in the delete dialog', () => {
    render(<I18nProvider locale="fr" resources={fr}>
      <OrderDetailActions orderNumber="#1042" onRefund={vi.fn()} onSync={vi.fn()} onReceipt={vi.fn()}
        onClose={vi.fn()} onReopen={vi.fn()} onDelete={vi.fn()} />
      <PortalHost />
    </I18nProvider>);
    for (const name of ['Supprimer', 'Rembourser', 'Synchroniser', 'Fermer', 'Reçu', 'Rouvrir']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
    const dialog = within(screen.getByTestId('order-detail-delete-dialog'));
    expect(dialog.getByText('Supprimer la commande #1042')).toBeDefined();
    expect(dialog.getByText('Voulez-vous vraiment supprimer cette commande ?')).toBeDefined();
    expect(dialog.getByRole('button', { name: 'Supprimer' })).toBeDefined();
  });

  it('names the table controls and the loading body', () => {
    const items = [{ id: 'a', reference: '#10', status: 'completed', customer: 'Ann', placedAt: '2026-12-01T09:00:00Z', totalMinor: 1000 }];
    type Row = typeof items[number];
    const columns: OrderTableColumn<Row>[] = [
      { id: 'total', header: 'Total', align: 'right', width: 96, render: (row) => <Text>{String(row.totalMinor)}</Text>,
        sortValue: (row) => row.totalMinor },
    ];
    const props = { columns, getRowId: (row: Row) => row.id, onOpen: vi.fn() };
    const { rerender } = render(<I18nProvider locale="fr" resources={fr}>
      <OrderTable {...props} items={items} />
    </I18nProvider>);
    expect(screen.getByRole('button', { name: 'Trier par Total' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Ouvrir la commande' })).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Actions' }).getAttribute('aria-label')).toBe('Actions');
    rerender(<I18nProvider locale="fr" resources={fr}>
      <OrderTable {...props} items={[]} loading />
    </I18nProvider>);
    expect(screen.getByRole('rowgroup', { name: 'Chargement' })).toBeDefined();
  });
});
