import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { PosOrder } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { orderReference } from '../sale/order-reference';
import { OrdersList, type OrderHistoryRow } from '../sale/orders-list';

// ADR-102 point 7, slice 5h1: the orders list's sections, rows and row buttons read their copy through `t`, in the same English as before.
afterEach(cleanup);

const TABLE: Record<string, string> = {
  'pos_cart.items_count_one': '{count} item', 'pos_cart.items_count_other': '{count} items', 'common.cash': 'Cash', 'pos_cart.card_terminal': 'Card terminal', 'parked_sales.resume': 'Resume',
  // v2's own keys and English.
  'common.open': 'Open', 'common.retry': 'Retry',
  // New keys.
  'orders.needs_attention': 'Needs attention', 'orders.recent': 'Recent', 'orders.loading': 'Loading orders…', 'orders.empty': 'No sales yet. Completed sales appear here.',
  'orders.row_title': 'Order {reference} · {items}', 'orders.open_order_label': 'Open order {reference}', 'orders.try_payment_again': 'Try the payment again',
  'orders.row_summary': '{date} · {total} · {status}',
  'orders.row_hint': 'Shows the items and payments of this sale', 'orders.synced_not_paid': 'Synced, not paid', 'orders.status_pending': 'Waiting to sync',
  'orders.status_applied': 'Synced', 'orders.status_rejected': 'Not accepted', 'orders.refund_owed_amount': 'Refund owed {amount}', 'orders.refund_due_amount': 'Refund due {amount}',
  'orders.customer_note_line': 'Customer note: {note}', 'orders.reopened_parked': 'Reopened as a parked sale.', 'orders.resume_order_label': 'Resume order {reference}',
  'orders.detail_line': '{quantity} × {name}', 'orders.payment_line': '{method} {amount}', 'orders.payment_line_reference': '{method} {amount} · {reference}',
  'orders.reopen_order_label': 'Reopen order {reference}', 'orders.reopen': 'Reopen', 'orders.reopen_without_coupon': 'Reopen without the coupon: {amount} to collect',
};

const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/orders-list.tsx'), 'utf8');
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A word in any quoting (`'W'`, `"W"`, `` `W` ``) or as JSX text, padded or not (`>W<`, `>\n  W\n<`); the rest anywhere.
const quoted = (word: string) => [new RegExp(`['"\`]${esc(word)}['"\`]`), new RegExp(`>\\s*${esc(word)}\\s*<`)];
const BODY = [...['Needs attention', 'Recent', 'Open', 'Retry', 'Try the payment again', 'Synced, not paid', 'Resume', 'Reopen', 'Reopened as a parked sale.'].flatMap(quoted),
  ...['Loading orders', 'No sales yet', '`Order ${', 'Open order ', 'Shows the items and payments', 'Refund owed', 'Refund due', 'Customer note: ', 'Resume order ',
    'Reopen order ', 'Reopen without the coupon'].map((text) => new RegExp(esc(text)))];
const WHOLE_FILE = ['Waiting to sync', 'Not accepted'].map((word) => quoted(word)[0]);

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string, patterns: RegExp[]): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return patterns.filter((pattern) => pattern.test(code)).map((pattern) => pattern.source);
}

const fr = { fr: {
  'pos_cart.items_count_one': '{count} article', 'pos_cart.items_count_other': '{count} articles', 'common.cash': 'Espèces', 'pos_cart.card_terminal': 'Terminal de paiement',
  'parked_sales.resume': 'Reprendre', 'common.open': 'Ouvrir', 'common.retry': 'Réessayer', 'orders.needs_attention': 'À traiter', 'orders.recent': 'Récentes',
  'orders.loading': 'Chargement des commandes…', 'orders.empty': 'Aucune vente pour le moment.', 'orders.row_title': 'Commande {reference} – {items}',
  'orders.row_summary': '{status} – {date} – {total}',
  'orders.open_order_label': 'Ouvrir la commande {reference}', 'orders.try_payment_again': 'Retenter le paiement', 'orders.row_hint': 'Affiche les articles et paiements',
  'orders.synced_not_paid': 'Synchronisée, non payée', 'orders.status_pending': 'En attente de synchro', 'orders.status_applied': 'Synchronisée', 'orders.status_rejected': 'Refusée',
  'orders.refund_owed_amount': 'Remboursement dû {amount}', 'orders.refund_due_amount': 'À rembourser {amount}', 'orders.customer_note_line': 'Note du client : {note}',
  'orders.detail_line': '{name} (x{quantity})', 'orders.payment_line': '{method} : {amount}', 'orders.payment_line_reference': '{method} : {amount} (réf. {reference})',
  'orders.reopened_parked': 'Rouverte en vente en attente.', 'orders.resume_order_label': 'Reprendre la commande {reference}',
  'orders.reopen_order_label': 'Rouvrir la commande {reference}', 'orders.reopen': 'Rouvrir', 'orders.reopen_without_coupon': 'Rouvrir sans le coupon : {amount} à encaisser',
} };
const LOCALES = [
  { name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr as Record<string, string> },
  { name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: TABLE },
];

// orders-list.test.tsx's order() and historyRow(), with the line's quantity as a parameter and the cancel tests' open session.
function order(id: string, overrides: Partial<PosOrder> = {}, quantity = 2): PosOrder {
  const createdAt = '2026-09-25T10:00:00.000Z';
  return { id, commandId: `command-${id}`, createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false, sessionId: 'open',
    lines: [{ id: `line-${id}`, productId: 'shirt', variantId: 'blue', name: 'Blue shirt', sku: 'BLUE', quantity, unitPriceMinor: 600, discountMinor: 0, netMinor: 600 * quantity, taxLines: [] }],
    payments: [{ id: `payment-${id}`, method: 'cash', amountMinor: 1200 }], customer: null, subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, totalMinor: 1200,
    syncStatus: 'pending', taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...overrides };
}
const historyRow = (id: string): OrderHistoryRow => ({ id, reference: `R-${id}`, placedAt: '2026-09-25T09:00:00.000Z', totalMinor: 1500, currency: 'EUR', itemCount: 3, stateLabel: 'Delivered' });
const rejected = (id: string, code: string, extra: Partial<PosOrder> = {}) => order(id, { syncStatus: 'rejected', error: { code, message: 'x' }, ...extra });
const formatDate = (iso: string) => `date:${iso.slice(0, 10)}`;
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const section = (name: string) => within(screen.getByRole('heading', { name }).parentElement!);
const STORE_CONFIGURATION = 'The online store refused this sale: a setting on the store needs changing. Once the store owner fixes it, press Retry.';

describe('orders-list copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('OrdersList keeps no hard-coded literal, and the file keeps no status label', () => {
    expect(literalsIn(SOURCE.slice(SOURCE.indexOf('export function OrdersList(')), BODY)).toEqual([]);
    expect(literalsIn(SOURCE, WHOLE_FILE)).toEqual([]);
  });

  it('the guard skips comments and catches a live literal and padded JSX text', () => {
    expect(literalsIn("// <Text>{'Reopen'}</Text>\n{/* Retry */}", BODY)).toEqual([]);
    expect(literalsIn("<Text>{'Reopen'}</Text>", BODY)).toEqual([quoted('Reopen')[0].source]);
    expect(literalsIn('<Text>\n  Retry\n</Text>', BODY)).toEqual([quoted('Retry')[1].source]);
  });
});

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const fill = (key: string, values: Record<string, string | number | undefined>) => copy[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
  const title = (reference: string, count: number) => fill('orders.row_title', { reference, items: fill(`pos_cart.items_count_${count === 1 ? 'one' : 'other'}`, { count }) });
  const show = (props: Partial<Parameters<typeof OrdersList>[0]>) => render(wrap(<OrdersList orders={[]} onRetry={async () => 0} formatDate={formatDate} {...props} />));
  const pair = (element: HTMLElement) => [element.textContent, element.getAttribute('aria-label')];

  it('the empty text and the loading label', () => {
    show({});
    expect(screen.getByTestId('orders-empty').textContent).toBe(copy['orders.empty']);
    cleanup();
    show({ historyLoading: true });
    expect(screen.getByTestId('orders-loading').getAttribute('aria-label')).toBe(copy['orders.loading']);
  });

  it('a history row and the outbox rows: titles, Open, the hint and each status', () => {
    const capture = { code: 'payment_capture_failed' as const, clientPaymentId: 'leg-card', paymentIntentId: 'pi-1', holdReleased: true };
    const orders = [order('p', {}, 1), order('a', { syncStatus: 'applied' }), rejected('r', 'platform_error'),
      order('w', { syncStatus: 'applied', payments: [{ id: 'leg-card', method: 'external', amountMinor: 1200 }], warnings: [capture] })];
    show({ orders, history: [historyRow('h1')], onOpen: vi.fn() });
    expect(screen.getByText(title('R-h1', 3))).toBeTruthy();
    expect(screen.getByText(fill('orders.row_summary', { date: formatDate('2026-09-25T09:00:00.000Z'), total: eur(1500), status: 'Delivered' }))).toBeTruthy();
    expect(pair(screen.getByTestId('history-open-h1'))).toEqual([copy['common.open'], fill('orders.open_order_label', { reference: 'R-h1' })]);
    for (const [id, status, count] of [['p', 'orders.status_pending', 1], ['a', 'orders.status_applied', 2], ['r', 'orders.status_rejected', 2], ['w', 'orders.synced_not_paid', 2]] as const) {
      const row = screen.getAllByTestId(`order-row-${id}`)[0], reference = orderReference(orders.find((sale) => sale.id === id)!);
      expect(row.textContent).toBe(`${title(reference, count)}${fill('orders.row_summary', { date: formatDate(orders[0].createdAt), total: eur(1200), status: copy[status] })}`);
      expect(document.getElementById(row.getAttribute('aria-describedby')!)!.textContent).toBe(copy['orders.row_hint']);
      expect(pair(screen.getAllByTestId(`order-open-${id}`)[0])).toEqual([copy['common.open'], fill('orders.open_order_label', { reference })]);
    }
  });

  it('an expanded row: each method, both refund amounts and the customer note', () => {
    const owed = order('o', { payments: [{ id: 'card', method: 'external', amountMinor: 1200, paidBackMinor: 400, paidBackKind: 'terminal_refund_owed' }], refundDueMinor: 400 });
    show({ orders: [order('d', { refundDueMinor: 800, note: 'Ring the bell' }), owed] });
    for (const id of ['d', 'o']) fireEvent.click(screen.getByTestId(`order-row-${id}`));
    expect(screen.getByText(fill('orders.payment_line', { method: copy['common.cash'], amount: eur(1200) }))).toBeTruthy();
    expect(screen.getByText(fill('orders.payment_line', { method: copy['pos_cart.card_terminal'], amount: eur(1200) }))).toBeTruthy();
    expect(screen.getAllByText(fill('orders.detail_line', { quantity: 2, name: 'Blue shirt' })).length).toBeGreaterThan(0);
    expect(screen.getByTestId('order-refund-due-d').textContent).toBe(fill('orders.refund_due_amount', { amount: eur(800) }));
    expect(screen.getByTestId('order-refund-owed-o').textContent).toBe(fill('orders.refund_owed_amount', { amount: eur(400) }));
    expect(screen.getByTestId('order-note-d').textContent).toBe(fill('orders.customer_note_line', { note: 'Ring the bell' }));
  });

  it('an expanded row: a payment reference', () => {
    show({ orders: [order('f', { payments: [{ id: 'ref', method: 'external', amountMinor: 1200, reference: 'TX-9' }] })] });
    fireEvent.click(screen.getByTestId('order-row-f'));
    expect(screen.getByText(fill('orders.payment_line_reference', { method: copy['pos_cart.card_terminal'], amount: eur(1200), reference: 'TX-9' }))).toBeTruthy();
  });

  it('D4: Needs attention, by id, carries Retry, Try the payment again and the default store_configuration sentence', () => {
    const stock = rejected('s', 'insufficient_stock', { error: { code: 'insufficient_stock', message: 'x', data: { orderId: '115', recorded: 0 } } });
    show({ orders: [rejected('c', 'store_configuration'), stock], openSessionId: 'open', onCancelOnStore: async () => ({ kind: 'done', status: 'cancelled' }) });
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([copy['orders.needs_attention'], copy['orders.recent']]);
    const attention = section(copy['orders.needs_attention']);
    expect(within(attention.getByTestId('order-row-c').parentElement!).getByRole('button', { name: copy['common.retry'] })).toBeTruthy();
    expect(attention.getByText(STORE_CONFIGURATION)).toBeTruthy();
    expect(within(attention.getByTestId('order-row-s').parentElement!).getByRole('button', { name: copy['orders.try_payment_again'] })).toBeTruthy();
    expect(section(copy['orders.recent']).queryAllByRole('button', { name: copy['common.retry'] })).toEqual([]);
  });

  it('Reopen, Reopen without the coupon, Reopened and Resume', async () => {
    const reopenable = rejected('c', 'coupon_invalid'), reopened = rejected('d', 'coupon_invalid', { reopenedAt: '2026-09-25T11:00:00.000Z' });
    show({ orders: [reopenable, reopened], onReopen: vi.fn(async () => { throw { reason: 'coupon_carry_inexact', toCollectMinor: 500 }; }), onResume: vi.fn() });
    const reopen = section(copy['orders.needs_attention']).getByTestId('order-c-reopen');
    expect(pair(reopen)).toEqual([copy['orders.reopen'], fill('orders.reopen_order_label', { reference: orderReference(reopenable) })]);
    await act(async () => { fireEvent.click(reopen); });
    expect(screen.getByTestId('order-c-reopen-without-coupon').textContent).toBe(fill('orders.reopen_without_coupon', { amount: eur(500) }));
    expect(screen.getByTestId('order-d-reopened').textContent).toBe(copy['orders.reopened_parked']);
    expect(pair(screen.getByTestId('order-d-resume'))).toEqual([copy['parked_sales.resume'], fill('orders.resume_order_label', { reference: orderReference(reopened) })]);
  });
});
