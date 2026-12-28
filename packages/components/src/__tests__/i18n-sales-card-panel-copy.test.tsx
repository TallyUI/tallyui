import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { salesFigures, type ReportOrder, type ReportTable } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { SalesCardPanel, type SalesCardPanelProps, type SalesPanelId } from '../reports';

const fr = { fr: {
  'common.detail_separator': ' – ',
  'card_panel.title_payments': 'Ventes par mode de paiement',
  'card_panel.title_categories': 'Ventes par catégorie',
  'card_panel.title_taxes': 'Taxes perçues',
  'card_panel.title_brands': 'Ventes par marque',
  'card_panel.title_cashiers': 'Ventes par caissier',
  'card_panel.title_where_sold': 'Canaux de vente',
  'card_panel.col_order': 'Commande',
  'card_panel.col_time': 'Heure',
  'card_panel.col_cashier': 'Caissier',
  'card_panel.col_paid_by': 'Réglée par',
  'card_panel.col_counted': 'Comptée',
  'card_panel.col_orders': 'Nb de commandes',
  'card_panel.col_avg_order': 'Panier moyen',
  'card_panel.col_method': 'Mode',
  'card_panel.col_share': 'Part',
  'card_panel.col_channel': 'Canal',
  'card_panel.col_product': 'Produit',
  'card_panel.col_qty': 'Qté',
  'card_panel.col_cost': 'Coût',
  'card_panel.col_profit': 'Bénéfice',
  'card_panel.col_rate': 'Taux',
  'card_panel.col_reason': 'Motif',
  'card_panel.total_counted': 'Total compté',
  'card_panel.total_all_products': 'Tous les produits',
  'card_panel.total_refunded_on_sales': 'Remboursé sur ces ventes',
  'card_panel.yes': 'Oui',
  'card_panel.no': 'Non',
  'card_panel.loading': 'Chargement…',
  'card_panel.refunds_loading': 'Chargement des remboursements de la période',
  'card_panel.print_failed': 'Échec de l’impression. Réessayez.',
  'card_panel.export_csv': 'Exporter en CSV',
  'card_panel.print_report': 'Imprimer le rapport',
  'card_panel.counted_one': '{count} comptée sur {total}',
  'card_panel.counted_other': '{count} comptées sur {total}',
  'card_panel.numbers_follow': 'les chiffres suivent',
  'card_panel.cost_missing_one': 'coût manquant pour {missing} sur {count} article',
  'card_panel.cost_missing_other': 'coût manquant pour {missing} sur {count} articles',
  'sales_cards.card_orders': 'Commandes',
  'sales_cards.card_products': 'Meilleurs produits',
  'sales_cards.card_refunds': 'Remboursements',
  'common.total': 'Total général',
  'common.amount': 'Montant',
  'common.category': 'Catégorie',
  'common.brand': 'Marque',
  'sales_cards.net': 'Montant net',
  'sales_cards.tax': 'Taxe',
  'sales_cards.gross': 'Montant brut',
  'sales_cards.margin_pct': 'Marge en %',
  'common.cash': 'Espèces',
  'sales_cards.unknown': 'Inconnu',
  'sales_cards.unpaid': 'Impayée',
  'sales_cards.rounding': 'Arrondi',
  'sales_cards.refunded': 'Remboursé',
  'sales_cards.refunds_on_sales': 'Remboursé sur les ventes de cette période, quelle que soit la date',
  'sales_cards.no_brands': 'Aucune marque sur ces produits',
  'common.close': 'Fermer',
  'orders_checklist.left_out_one': '{count} exclue',
  'orders_checklist.left_out_other': '{count} exclues',
  'orders_checklist.more_one': 'et {count} commande de plus',
  'orders_checklist.more_other': 'et {count} commandes de plus',
  'sales_cards.orders_count_one': '{count} commande',
  'sales_cards.orders_count_other': '{count} commandes',
} };

const day = { from: '2026-11-11', to: '2026-11-11' };
const order = (id: string, totalMinor: number, overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id, at: '2026-11-11T09:00:00Z', totalMinor, taxMinor: 0, discountMinor: 0, payments: [], taxes: [], refunds: [],
  lines: [{ key: `p-${id}`, name: 'Coffee', quantity: 1, netMinor: totalMinor, taxMinor: 0 }], ...overrides,
});
const figuresOf = (orders: ReportOrder[]) => salesFigures({ orders, range: day, timezone: 'UTC' });
const orders = [order('a', 450, { reference: '42', payments: [{ method: 'cash', amountMinor: 450 }] }),
  order('b', 500, { needsPayment: true }), order('c', 750)];
const setup = (card: SalesPanelId, figures = figuresOf(orders), props: Partial<SalesCardPanelProps> = {}) => render(
  <I18nProvider locale="fr" resources={fr}>
    <SalesCardPanel card={card} figures={figures} currency="EUR" orders={orders} onClose={vi.fn()} {...props} />
    <PortalHost />
  </I18nProvider>,
);
const text = (testID: string) => screen.getByTestId(testID).textContent;

afterEach(cleanup);

describe('SalesCardPanel in French', () => {
  it.each([
    ['payments', 'Ventes par mode de paiement', ['Mode', 'Nb de commandes', 'Montant', 'Part'], 'Total général'],
    ['where-sold', 'Canaux de vente', ['Canal', 'Nb de commandes', 'Montant', 'Part'], 'Total général'],
    ['cashiers', 'Ventes par caissier', ['Caissier', 'Nb de commandes', 'Panier moyen', 'Montant'], 'Total général'],
    ['taxes', 'Taxes perçues', ['Taux', 'Montant net', 'Taxe', 'Montant brut'], 'Total général'],
    ['products', 'Meilleurs produits', ['Produit', 'Qté', 'Montant', 'Coût', 'Bénéfice', 'Marge en %'], 'Tous les produits'],
    ['categories', 'Ventes par catégorie', ['Catégorie', 'Qté', 'Montant', 'Coût', 'Bénéfice', 'Marge en %', 'Part'], 'Total général'],
    ['brands', 'Ventes par marque', ['Marque', 'Qté', 'Montant', 'Coût', 'Bénéfice', 'Marge en %', 'Part'], 'Total général'],
    ['refunds', 'Remboursements', ['Commande', 'Heure', 'Motif', 'Montant'], 'Remboursé'],
  ] as const)('shows the %s title, head and total', (card, title, head, total) => {
    setup(card, card === 'refunds' ? salesFigures({ orders, range: day, timezone: 'UTC', refunds: [] }) : undefined);
    expect(screen.getByText(title)).toBeTruthy();
    expect(within(screen.getByTestId('detail-panel-table')).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(head);
    expect(screen.getByTestId('detail-panel-total').firstElementChild?.textContent).toBe(total);
  });

  it('L1 translates the total and note for refunds on sales', () => {
    setup('refunds', figuresOf([order('a', 1500, { refunds: [{ id: 'r', amountMinor: 500 }] })]));
    expect(screen.getByTestId('detail-panel-total').firstElementChild?.textContent).toBe('Remboursé sur ces ventes');
    expect(text('refunds-panel-basis')).toBe('Remboursé sur les ventes de cette période, quelle que soit la date');
  });

  it('uses the same French orders table for the checklist, print and CSV', async () => {
    const onPrint = vi.fn<(table: ReportTable) => boolean>().mockReturnValue(false);
    const onExportCsv = vi.fn();
    setup('orders', figuresOf([orders[0], orders[2]]), { leftOut: new Set(['b']), orderTime: () => '14:05', onExportCsv, onPrint });
    expect(screen.getByText('Commandes')).toBeTruthy();
    const paid = within(screen.getByTestId('orders-panel-row-a'));
    expect(paid.getByText('14:05 · Inconnu')).toBeTruthy();
    expect(paid.getByText('Espèces')).toBeTruthy();
    expect(within(screen.getByTestId('orders-panel-row-b')).getByText('Impayée')).toBeTruthy();
    expect(screen.getByText('1 exclue')).toBeTruthy();
    expect(text('detail-panel-status')).toBe('2 comptées sur 3 – les chiffres suivent');

    expect(screen.getByRole('button', { name: 'Fermer' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Exporter en CSV' }));
    const [csv, filename] = onExportCsv.mock.calls[0];
    expect(csv.split('\r\n')[0]).toBe('"Commande","Heure","Caissier","Réglée par","Total général","Comptée"');
    expect(filename).toBe('sales-orders-2026-11-11-2026-11-11.csv');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Imprimer le rapport' })); });
    const [table] = onPrint.mock.calls[0];
    expect(table.head).toEqual(['Commande', 'Heure', 'Caissier', 'Réglée par', 'Total général', 'Comptée']);
    expect(table.rows.map(({ cells }) => cells[5])).toEqual(['Oui', 'Non', 'Oui']);
    expect(table.rows.map(({ raw }) => raw[5])).toEqual(['yes', 'no', 'yes']);
    expect(table.total[0]).toBe('Total compté');
    expect(text('detail-panel-error')).toBe('Échec de l’impression. Réessayez.');
  });

  it('uses the singular counted form when one order is counted', () => {
    setup('orders', figuresOf([orders[0]]), { orders: [orders[0]] });
    expect(text('detail-panel-status')).toBe('1 comptée sur 1');
  });

  it('uses French fallbacks for the order reference, time, cashier and paid-by cells', () => {
    setup('orders');
    const row = within(screen.getByTestId('orders-panel-row-c'));
    expect(row.getByText('Inconnu · Inconnu')).toBeTruthy();
    expect(row.getAllByText('Inconnu')).toHaveLength(2);
  });

  it('uses plural exclusions and singular overflow for 61 orders', () => {
    const many = Array.from({ length: 61 }, (_, index) => order(String(index + 1), 100, { reference: String(index + 1) }));
    setup('orders', figuresOf(many.slice(2)), { orders: many, leftOut: new Set(['1', '2']) });
    expect(screen.getByText('2 exclues')).toBeTruthy();
    expect(text('orders-panel-more')).toBe('et 1 commande de plus');
  });

  it('uses plural overflow for 62 orders', () => {
    const many = Array.from({ length: 62 }, (_, index) => order(String(index + 1), 100, { reference: String(index + 1) }));
    setup('orders', figuresOf(many.slice(2)), { orders: many, leftOut: new Set(['1', '2']) });
    expect(text('orders-panel-more')).toBe('et 2 commandes de plus');
  });

  it('labels an unnamed cashier in French', () => {
    setup('cashiers', figuresOf([order('a', 450, { cashierId: 'u1' })]));
    expect(screen.getByTestId('detail-panel-row-0').firstElementChild?.textContent).toBe('Inconnu');
  });

  it('labels a missing refund time in French', () => {
    const figures = salesFigures({ orders, range: day, timezone: 'UTC', refunds: [
      { id: 'r1', orderId: 'a', at: '2026-11-11T10:00:00Z', amountMinor: 450 },
    ] });
    setup('refunds', figures);
    expect(screen.getByTestId('detail-panel-row-0').children[1].textContent).toBe('Inconnu');
  });

  it('labels the rounding row', () => {
    setup('taxes', figuresOf([order('r', 1000, { taxMinor: 91, roundingMinor: -2,
      lines: [{ key: 'p-r', name: 'Coffee', quantity: 1, netMinor: 911, taxMinor: 91 }],
      taxes: [{ ratePpm: 100_000, label: 'GST', taxMinor: 91, netMinor: 911 }] })]));
    expect(within(screen.getByTestId('detail-panel-row-1')).getByText('Arrondi')).toBeTruthy();
  });

  it('includes missing and total quantities in the product cost note', () => {
    setup('products', figuresOf([order('a', 2500, { lines: [
      { key: 'coffee', name: 'Coffee', quantity: 1, netMinor: 1500, taxMinor: 0, costMinor: 500 },
      { key: 'scone', name: 'Scone', quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: null },
    ] })]));
    expect(text('detail-panel-status')).toContain(' – coût manquant pour 1 sur 2 articles');
    expect(text('detail-panel-status')).not.toContain(' · ');
  });

  it('pins the whole French status of a non-orders card, both separators included', () => {
    setup('payments', figuresOf([orders[0]!, orders[2]!]));
    expect(text('detail-panel-status')).toBe(`2 commandes – ${formatMoney({ amount: 1200, currency: 'EUR' })}`);
  });

  it('pins the whole French categories status with its cost note', () => {
    const category = { id: 'c1', name: 'Drinks' };
    setup('categories', figuresOf([order('a', 2500, { lines: [
      { key: 'coffee', name: 'Coffee', category, quantity: 1, netMinor: 1500, taxMinor: 0, costMinor: 500 },
      { key: 'scone', name: 'Scone', category, quantity: 1, netMinor: 1000, taxMinor: 0, costMinor: null },
    ] })]));
    expect(text('detail-panel-status')).toBe(`1 commande – ${formatMoney({ amount: 2500, currency: 'EUR' })} – coût manquant pour 1 sur 2 articles`);
  });

  it('includes missing and total quantities in the plural brand cost note', () => {
    const brand = { id: 'b1', name: 'Acme' };
    setup('brands', figuresOf([order('a', 2500, { lines: [
      { key: 'coffee', name: 'Coffee', brand, quantity: 1, netMinor: 1500, taxMinor: 0, costMinor: 500 },
      { key: 'scone', name: 'Scone', brand, quantity: 2, netMinor: 1000, taxMinor: 0, costMinor: null },
    ] })]));
    expect(text('detail-panel-status')).toContain(' – coût manquant pour 2 sur 3 articles');
  });

  it('uses the singular brand cost note for one item', () => {
    setup('brands', figuresOf([order('a', 2500, { lines: [
      { key: 'coffee', name: 'Coffee', brand: { id: 'b1', name: 'Acme' }, quantity: 1, netMinor: 2500, taxMinor: 0, costMinor: null },
    ] })]));
    const status = text('detail-panel-status');
    expect(status).toContain(' – coût manquant pour 1 sur 1 article');
    expect(status).not.toContain('articles');
  });

  it('shows the loading messages and the brands empty state', () => {
    setup('orders', figuresOf([]), { loading: true });
    expect(text('orders-panel-loading')).toBe('Chargement…');
    cleanup();
    setup('refunds', figuresOf([]), { refundsLoading: true });
    expect(text('refunds-panel-loading')).toBe('Chargement des remboursements de la période');
    cleanup();
    setup('brands', figuresOf([]));
    expect(text('detail-panel-empty')).toBe('Aucune marque sur ces produits');
  });
});
