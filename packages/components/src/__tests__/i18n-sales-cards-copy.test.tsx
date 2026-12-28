import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { salesFigures, type ReportOrder, type SalesFigures } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { SalesCardPanel, SalesCards } from '../reports';

const fr = { fr: {
  'sales_cards.average_order': 'Panier moyen',
  'sales_cards.card_brands': 'Marques',
  'sales_cards.card_cashiers': 'Caissiers',
  'sales_cards.card_categories': 'Catégories',
  'sales_cards.card_orders': 'Commandes',
  'sales_cards.card_payments': 'Paiements',
  'sales_cards.card_products': 'Meilleurs produits',
  'sales_cards.card_refunds': 'Remboursements',
  'sales_cards.card_taxes': 'Montants de taxe',
  'sales_cards.card_where_sold': 'Canaux de vente',
  'sales_cards.channels_count_one': '{count} canal',
  'sales_cards.channels_count_other': '{count} canaux',
  'sales_cards.cost_missing_one': 'Coût manquant pour {missing} article sur {count}',
  'sales_cards.cost_missing_other': 'Coût manquant pour {missing} articles sur {count}',
  'sales_cards.discounts': 'Remises',
  'sales_cards.every_order_left_out': 'Toutes les commandes sont exclues',
  'sales_cards.gross': 'Montant brut',
  'sales_cards.in_store': 'En magasin',
  'sales_cards.items_per_order': 'Articles par commande',
  'sales_cards.items_sold': 'Articles vendus',
  'sales_cards.kept': 'Conservé',
  'sales_cards.largest': 'Maximum',
  'sales_cards.margin_pct': 'Marge en %',
  'sales_cards.median': 'Médiane',
  'sales_cards.net': 'Montant net',
  'sales_cards.no_brands': 'Aucune marque sur ces produits',
  'sales_cards.no_orders': 'Aucune commande sur la période',
  'sales_cards.no_payments': 'Aucun paiement sur la période',
  'sales_cards.no_refunds_on_sales': 'Aucun remboursement sur les ventes de cette période',
  'sales_cards.no_sales': 'Aucune vente sur la période',
  'sales_cards.none_in_period': 'Aucun sur la période',
  'sales_cards.on_net': 'sur {amount}',
  'sales_cards.online': 'En ligne',
  'sales_cards.orders_count_one': '{count} commande',
  'sales_cards.orders_count_other': '{count} commandes',
  'sales_cards.other': 'Autres',
  'sales_cards.refund_orders': '{orders} sur {total}',
  'sales_cards.refunded': 'Remboursé',
  'sales_cards.refunds_on_sales': 'Remboursé sur les ventes de cette période, quelle que soit la date',
  'sales_cards.rounding': 'Arrondi',
  'sales_cards.sold_one': '{count} vendu',
  'sales_cards.sold_other': '{count} vendus',
  'sales_cards.share_sold': '{sold} ({share})',
  'sales_cards.tax': 'Taxe',
  'sales_cards.tax_fallback': 'Taxe sans nom',
  'sales_cards.uncategorised': 'Sans catégorie',
  'sales_cards.unknown': 'Inconnu',
  'sales_cards.unpaid': 'Impayé',
} };

const range = { from: '2026-11-11', to: '2026-11-11' };
const at = '2026-11-11T09:00:00Z';
const order = (id: string, at: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at, totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const figuresOf = (orders: ReportOrder[]) => salesFigures({ orders, range, timezone: 'UTC' });
const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="fr" resources={fr}>{children}<PortalHost /></I18nProvider>;
const renderCards = (figures: SalesFigures, allLeftOut = false) => render(
  <SalesCards figures={figures} currency="EUR" onOpenCard={vi.fn()} allLeftOut={allLeftOut} />, { wrapper },
);
const card = (id: string) => within(screen.getByTestId(`card-${id}`));
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });

afterEach(cleanup);

describe('Sales cards with a French catalogue', () => {
  it('uses the catalogue for card buttons, stats, legends and notes', () => {
    const orders = [order('store', at, 1000, {
      needsPayment: true, inStore: true, roundingMinor: 1, taxMinor: 99,
      payments: [{ method: 'cash', amountMinor: 400 }],
      taxes: [{ ratePpm: 110000, label: '', taxMinor: 99, netMinor: 900 }],
      lines: [{ key: 'tea', name: '', quantity: 2, netMinor: 900, taxMinor: 99, brand: { id: 'brand', name: '' } }],
    }), order('online', at, 1000, {
      payments: [{ method: 'cash', amountMinor: 1000 }],
      lines: [{ key: 'coffee', name: 'Café', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: 500 }],
    })];
    renderCards(salesFigures({ orders, range, timezone: 'UTC', refunds: [{ id: 'refund', orderId: 'online', at, amountMinor: 200 }] }));

    for (const [id, name] of Object.entries({ orders: 'Commandes', payments: 'Paiements', 'where-sold': 'Canaux de vente', products: 'Meilleurs produits',
      categories: 'Catégories', brands: 'Marques', cashiers: 'Caissiers', taxes: 'Montants de taxe', refunds: 'Remboursements' })) {
      const button = card(id).getByRole('button', { name });
      expect(within(button).getByText(name)).toBeTruthy();
    }
    for (const label of ['Panier moyen', 'Médiane', 'Maximum', 'Articles vendus', 'Articles par commande', 'Remises', 'Marge en %']) {
      expect(card('orders').getByText(label)).toBeTruthy();
    }
    expect(card('orders').getByText('Coût manquant pour 2 articles sur 3')).toBeTruthy();
    const single = within(screen.getByTestId('card-payments-legend-1'));
    expect(single.getByText('Impayé')).toBeTruthy();
    expect(single.getByText('1 commande')).toBeTruthy();
    expect(within(screen.getByTestId('card-payments-legend-0')).getByText('2 commandes')).toBeTruthy();
    expect(card('where-sold').getByText('En magasin')).toBeTruthy();
    expect(card('where-sold').getByText('En ligne')).toBeTruthy();
    expect(card('where-sold').getByText('2 canaux')).toBeTruthy();
    expect(card('categories').getByText('Sans catégorie')).toBeTruthy();
    expect(card('categories').getByText('3 vendus')).toBeTruthy();
    expect(card('products').getByText('1 vendu (52.6%)')).toBeTruthy();
    expect(card('products').getByText('2 vendus (47.4%)')).toBeTruthy();
    expect(card('brands').getByText('2 vendus')).toBeTruthy();
    for (const id of ['brands', 'products', 'cashiers']) expect(card(id).getByText('Inconnu')).toBeTruthy();
    for (const text of ['Taxe sans nom', `sur ${money(900)}`, 'Montant net', 'Taxe', 'Arrondi', 'Montant brut']) {
      expect(card('taxes').getByText(text)).toBeTruthy();
    }
    for (const text of ['Remboursé', 'Commandes', '1 sur 2', 'Conservé', '90.0%']) expect(card('refunds').getByText(text)).toBeTruthy();
  });

  it('groups further payment methods under Autres', () => {
    const payments = Array.from({ length: 6 }, (_, index) => ({ method: `m${index}`, amountMinor: 100 }));
    renderCards(figuresOf([order('many', at, 600, { payments })]));
    expect(card('payments').getByText('Autres')).toBeTruthy();
  });

  it('R1 translates the basis of refunds on sales', () => {
    renderCards(figuresOf([order('a', at, 1500, { refunds: [{ id: 'r', amountMinor: 500 }] })]));
    expect(card('refunds').getByTestId('card-refunds-basis').textContent)
      .toBe('Remboursé sur les ventes de cette période, quelle que soit la date');
  });

  it('R3 translates the empty line for refunds on sales', () => {
    renderCards(figuresOf([order('a', at, 1500)]));
    expect(card('refunds').getByTestId('card-refunds-none').textContent).toBe('Aucun remboursement sur les ventes de cette période');
  });

  it('translates each empty line and distinguishes orders left out', () => {
    const empty = salesFigures({ orders: [], range, timezone: 'UTC', refunds: [] });
    const { rerender } = renderCards(empty);
    expect(card('orders').getByText('Aucune commande sur la période')).toBeTruthy();
    expect(card('payments').getByText('Aucun paiement sur la période')).toBeTruthy();
    for (const id of ['where-sold', 'products', 'categories', 'cashiers']) expect(card(id).getByText('Aucune vente sur la période')).toBeTruthy();
    for (const id of ['taxes', 'refunds']) expect(card(id).getByText('Aucun sur la période')).toBeTruthy();
    rerender(<SalesCards figures={empty} currency="EUR" onOpenCard={vi.fn()} allLeftOut />);
    expect(card('orders').getByText('Toutes les commandes sont exclues')).toBeTruthy();
  });

  it('translates the empty brands card when a costed product has no brand', () => {
    renderCards(figuresOf([order('plain', at, 500, { lines: [{ key: 'tea', name: 'Thé', quantity: 1, netMinor: 500, taxMinor: 0, costMinor: 100 }] })]));
    expect(card('brands').getByText('Aucune marque sur ces produits')).toBeTruthy();
  });

  it('passes the catalogue to the payment panel row', () => {
    const figures = figuresOf([order('owing', at, 500, { needsPayment: true })]);
    render(<SalesCardPanel card="payments" figures={figures} currency="EUR" onClose={vi.fn()} />, { wrapper });
    expect(within(screen.getByTestId('detail-panel-row-0')).getByText('Impayé')).toBeTruthy();
  });
});
