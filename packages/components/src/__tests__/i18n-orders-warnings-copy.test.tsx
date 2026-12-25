import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { PosOrder } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OrderSyncNotices } from '../sale/orders-list';

afterEach(cleanup);
const TABLE = {
  'common.tax': 'Tax',
  'orders.warning_sold_without_stock': '{quantity} sold without stock: {name}',
  'orders.warning_tax_rate_mismatch': 'Tax at {rate}%: store {store} vs POS {pos}',
  'orders.warning_customer_ignored': "The online store didn't recognise the customer on this sale, so it was saved as a guest sale. Customer id: {customerId}.",
  'orders.warning_figures_mismatch': 'The online store worked out different figures for this sale.',
  'orders.warning_figure_till_store': '{label}: till {till}, store {store}.',
  'orders.warning_line_figures_single': 'The online store worked out different figures for one line of this sale.',
  'orders.warning_line_figures_several': 'The online store worked out different figures for {n} lines of this sale.',
  'orders.capture_decided_confirmed_amount': 'Card payment of {amount} confirmed by the store',
  'orders.capture_decided_confirmed': 'A card payment was confirmed by the store',
  'orders.capture_decided_released_amount': 'Card payment of {amount} was not taken',
  'orders.capture_decided_released': 'A card payment was not taken',
  'orders.capture_decided_hold_amount': 'Card payment of {amount} was not taken, hold still open',
  'orders.capture_decided_hold': 'A card payment was not taken, hold still open',
  'orders.capture_uncertain_amount': 'The {amount} card payment may or may not have gone through. Check it with the card payment provider before taking payment again; the store has not recorded this sale as paid.',
  'orders.capture_uncertain': 'A card payment may or may not have gone through. Check it with the card payment provider before taking payment again; the store has not recorded this sale as paid.',
  'orders.capture_failed_released_amount': 'The {amount} card payment did not go through. The customer was not charged. This sale is not paid.',
  'orders.capture_failed_released': 'A card payment did not go through. The customer was not charged. This sale is not paid.',
  'orders.capture_failed_hold_amount': 'The {amount} card payment did not go through. The customer was not charged, but a hold may show on their card for a few days. This sale is not paid.',
  'orders.capture_failed_hold': 'A card payment did not go through. The customer was not charged, but a hold may show on their card for a few days. This sale is not paid.',
  'orders.warning_rounding_bridge': 'Store calculated {store}; a rounding line of {bridge} brought it to {pos}',
  'orders.warning_total_mismatch': 'Store total {store} vs POS {pos}',
};
const LITERALS = ['sold without stock', 'Tax at ', "didn't recognise the customer", 'worked out different figures',
  'card payment', 'did not go through', 'Store calculated', 'Store total', "'Subtotal'", "'Discount'"];
function literalsIn(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return LITERALS.filter((literal) => code.includes(literal));
}
describe('order warning copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no warning literals in orders-list.tsx', () => {
    expect(literalsIn(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../sale/orders-list.tsx'), 'utf8'))).toEqual([]);
  });
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn('// sold without stock\n{/* card payment */}\n"Store total"')).toEqual(['Store total']);
  });
});

const fr = { fr: {
  'common.tax': 'Taxe',
  'common.subtotal': 'Sous-total',
  'common.discount': 'Remise',
  'orders.warning_sold_without_stock': '{name} : quantité vendue sans stock : {quantity}',
  'orders.warning_tax_rate_mismatch': 'Taxe à {rate} % : {store} en boutique, {pos} en caisse',
  'orders.warning_customer_ignored': 'La boutique n’a pas reconnu le client {customerId}. La vente a été enregistrée comme vente à un invité.',
  'orders.warning_figures_mismatch': 'La boutique a calculé des montants différents pour cette vente.',
  'orders.warning_figure_till_store': '{label} : {store} en boutique, {till} en caisse.',
  'orders.warning_line_figures_single': 'La boutique a calculé des montants différents pour une ligne de cette vente.',
  'orders.warning_line_figures_several': 'La boutique a calculé des montants différents pour {n} lignes de cette vente.',
  'orders.capture_decided_confirmed_amount': 'Paiement par carte de {amount} confirmé par la boutique',
  'orders.capture_decided_confirmed': 'Un paiement par carte a été confirmé par la boutique',
  'orders.capture_decided_released_amount': 'Le paiement par carte de {amount} n’a pas été encaissé',
  'orders.capture_decided_released': 'Un paiement par carte n’a pas été encaissé',
  'orders.capture_decided_hold_amount': 'Le paiement par carte de {amount} n’a pas été encaissé, le montant reste bloqué',
  'orders.capture_decided_hold': 'Un paiement par carte n’a pas été encaissé, le montant reste bloqué',
  'orders.capture_uncertain_amount': 'Le paiement par carte de {amount} n’est pas confirmé. Vérifiez auprès du prestataire avant de réessayer ; la vente n’est pas marquée comme payée.',
  'orders.capture_uncertain': 'Un paiement par carte n’est pas confirmé. Vérifiez auprès du prestataire avant de réessayer ; la vente n’est pas marquée comme payée.',
  'orders.capture_failed_released_amount': 'Le paiement par carte de {amount} a échoué. Le client n’a pas été débité. La vente reste impayée.',
  'orders.capture_failed_released': 'Un paiement par carte a échoué. Le client n’a pas été débité. La vente reste impayée.',
  'orders.capture_failed_hold_amount': 'Le paiement par carte de {amount} a échoué. Le client n’a pas été débité mais le montant peut rester bloqué quelques jours. La vente reste impayée.',
  'orders.capture_failed_hold': 'Un paiement par carte a échoué. Le client n’a pas été débité mais le montant peut rester bloqué quelques jours. La vente reste impayée.',
  'orders.warning_rounding_bridge': 'La boutique a calculé {store} ; une ligne d’arrondi de {bridge} porte le total à {pos}',
  'orders.warning_total_mismatch': 'Total en boutique : {store}, en caisse : {pos}',
} };
const LOCALES = [
  { name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr },
  { name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: catalogue },
];
const createdAt = '2026-09-25T10:00:00.000Z';
const order: PosOrder = {
  id: 'w', commandId: 'command-w', createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
  lines: [{ id: 'line-w', productId: 'shirt', variantId: 'blue', name: 'Blue shirt', sku: 'BLUE', quantity: 2,
    unitPriceMinor: 600, discountMinor: 0, netMinor: 1200, taxLines: [] }],
  payments: [{ id: 'leg-card', method: 'external', amountMinor: 1200 }], customer: null,
  subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, totalMinor: 1200, syncStatus: 'applied',
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
};
const capture = { clientPaymentId: 'leg-card', paymentIntentId: 'pi-1' };
const stock = { code: 'insufficient_stock', variantId: 'blue', quantity: 1 } as const;
const total = { code: 'total_mismatch', serverMinor: 1000, expectedMinor: 1200 } as const;
const lineTax = { lineId: 'l1', field: 'taxMinor', tillMinor: 100, serverMinor: 90 };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const phrase = (key: keyof typeof fr.fr, values: Record<string, string> = {}) =>
    copy[key].replace(/\{(\w+)\}/g, (_match, name: string) => values[name]);
  const figure = (label: string, till: number, store: number) => phrase('orders.warning_figure_till_store', { label, till: money(till), store: money(store) });
  const stockText = phrase('orders.warning_sold_without_stock', { quantity: '1', name: 'Blue shirt' });
  const totalText = phrase('orders.warning_total_mismatch', { store: money(1000), pos: money(1200) });

  it.each([
    [{ state: 'captured' }, 'orders.capture_decided_confirmed_amount', 'orders.capture_decided_confirmed'],
    [{ state: 'failed', holdReleased: true }, 'orders.capture_decided_released_amount', 'orders.capture_decided_released'],
    [{ state: 'failed', holdReleased: false }, 'orders.capture_decided_hold_amount', 'orders.capture_decided_hold'],
  ] as const)('renders the later answer %j with and without a payment', (answer, withAmount, withoutAmount) => {
    const decided: PosOrder = { ...order, warnings: [{ ...capture, code: 'payment_capture_uncertain' }],
      paymentOutcomes: [{ ...answer, paymentId: capture.clientPaymentId, at: order.createdAt }] };
    const { container, rerender } = render(wrap(<OrderSyncNotices order={decided} />));
    expect(container.textContent).toBe(phrase(withAmount, { amount: money(1200) }));
    rerender(wrap(<OrderSyncNotices order={{ ...decided, payments: [] }} />));
    expect(container.textContent).toBe(phrase(withoutAmount));
  });

  it.each<[string, NonNullable<PosOrder['warnings']>, string]>([
    ['stock', [stock], stockText],
    ['fractional tax rate', [{ code: 'tax_rate_mismatch', ratePpm: 82500, expectedMinor: 120, serverMinor: 100 }],
      phrase('orders.warning_tax_rate_mismatch', { rate: (8.25).toLocaleString(), store: money(100), pos: money(120) })],
    ['guest sale', [{ code: 'customer_ignored', customerId: 'cus_1' }], phrase('orders.warning_customer_ignored', { customerId: 'cus_1' })],
    ['subtotal and tax', [{ code: 'figures_mismatch', fields: [{ field: 'subtotalMinor', tillMinor: 1050, serverMinor: 1000 },
      { field: 'taxMinor', tillMinor: 210, serverMinor: 200 }] }],
      [phrase('orders.warning_figures_mismatch'), figure(copy['common.subtotal'], 1050, 1000), figure(copy['common.tax'], 210, 200)].join(' ')],
    ['discount', [{ code: 'figures_mismatch', fields: [{ field: 'discountMinor', tillMinor: 100, serverMinor: 200 }] }],
      [phrase('orders.warning_figures_mismatch'), figure(copy['common.discount'], 100, 200)].join(' ')],
    ['raw field id', [{ code: 'figures_mismatch', fields: [{ field: 'grandTotalMinor', tillMinor: 100, serverMinor: 200 }] }],
      [phrase('orders.warning_figures_mismatch'), figure('grandTotalMinor', 100, 200)].join(' ')],
    ['one line', [{ code: 'line_figures_mismatch', lines: [lineTax] }], phrase('orders.warning_line_figures_single')],
    ['two distinct lines', [{ code: 'line_figures_mismatch', lines: [lineTax, { ...lineTax, lineId: 'l2' },
      { ...lineTax, lineId: 'l2', field: 'totalMinor' }] }], phrase('orders.warning_line_figures_several', { n: '2' })],
    ['uncertain', [{ ...capture, code: 'payment_capture_uncertain' }], phrase('orders.capture_uncertain_amount', { amount: money(1200) })],
    ['uncertain, missing leg', [{ ...capture, clientPaymentId: 'gone', code: 'payment_capture_uncertain' }], phrase('orders.capture_uncertain')],
    ['released', [{ ...capture, code: 'payment_capture_failed', holdReleased: true }], phrase('orders.capture_failed_released_amount', { amount: money(1200) })],
    ['released, missing leg', [{ ...capture, clientPaymentId: 'gone', code: 'payment_capture_failed', holdReleased: true }], phrase('orders.capture_failed_released')],
    ['hold', [{ ...capture, code: 'payment_capture_failed', holdReleased: false }], phrase('orders.capture_failed_hold_amount', { amount: money(1200) })],
    ['hold, missing leg', [{ ...capture, clientPaymentId: 'gone', code: 'payment_capture_failed', holdReleased: false }], phrase('orders.capture_failed_hold')],
    ['positive bridge', [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: 5 }],
      phrase('orders.warning_rounding_bridge', { store: money(1195), bridge: '+' + money(5), pos: money(1200) })],
    ['negative bridge', [{ code: 'total_mismatch', expectedMinor: 1195, serverMinor: 1200, bridgeMinor: -5 }],
      phrase('orders.warning_rounding_bridge', { store: money(1200), bridge: money(-5), pos: money(1195) })],
    ['total', [total], totalText],
    ['two warnings in order', [stock, total], stockText + totalText],
  ])('renders %s', (_name, warnings, expected) => {
    const { container } = render(wrap(<OrderSyncNotices order={{ ...order, warnings }} />));
    expect(container.textContent).toBe(expected);
  });
});
