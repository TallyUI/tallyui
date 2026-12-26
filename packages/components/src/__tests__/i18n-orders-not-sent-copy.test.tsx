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
import { Receipt } from '../sale/receipt';
import { sale as receiptSale, SaleHarness } from './sale-harness';

afterEach(cleanup);
const TABLE = {
  'orders.left_pending': 'Order #{reference} was left pending on the online store. Nothing was paid there.',
  'orders.left_part_paid': 'Order #{reference} was left part paid on the online store: {recorded} of {total}.',
  'orders.late_not_in_closure': "Taken after the register closed. It is not in that register's closure.",
  'orders.counted_in_closure': "Recorded after the register closed. Its payment is in that register's closure.",
  'orders.customer_field_not_sent': "The customer's {field} couldn't be sent to the store, so the order isn't linked to them.",
  'orders.payment_reference_not_kept': "The terminal's payment reference couldn't be kept; the payment is recorded without it.",
  'common.note_not_sent': "The customer note couldn't be sent to the store.",
  'orders.tax_ids_not_sent': "The customer's tax IDs couldn't be sent to the store.",
  'orders.tax_ids_removal_not_sent': "The tax IDs removed from this sale couldn't be removed at the store.",
  'orders.meta_not_sent': "The order's custom fields couldn't be sent to the store.",
  'orders.sku_not_sent_single': "The edited SKU of {names} couldn't be sent to the store.",
  'orders.sku_not_sent_several': "The edited SKUs of {names} couldn't be sent to the store.",
  'orders.virtual_not_sent': "{names} couldn't be sent to the store as virtual.",
  'orders.downloadable_not_sent': "{names} couldn't be sent to the store as downloadable.",
};
const LITERALS = ['was left pending on the online store', 'was left part paid', 'Taken after the register closed',
  'Recorded after the register closed', "couldn't be sent to the store", "payment reference couldn't be kept", 'as virtual.', 'as downloadable.', "couldn't be removed at the store"];
function literalsIn(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return LITERALS.filter((literal) => code.includes(literal));
}
describe('order not-sent copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it.each(['orders-list.tsx', 'receipt.tsx', 'order-reference.ts'])('leaves no notice literals in %s', (file) => {
    expect(literalsIn(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../sale', file), 'utf8'))).toEqual([]);
  });
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn('// was left part paid\n{/* as virtual. */}\n"as downloadable."')).toEqual(['as downloadable.']);
  });
});

const fr = { fr: {
  'orders.left_pending': 'La commande n°{reference} est restée en attente dans la boutique en ligne. Aucun paiement n’y a été enregistré.',
  'orders.left_part_paid': 'La commande n°{reference} reste partiellement payée dans la boutique en ligne : {recorded} sur {total}.',
  'orders.late_not_in_closure': 'Vente effectuée après la fermeture de la caisse. Elle ne figure pas dans sa clôture.',
  'orders.counted_in_closure': 'Vente enregistrée après la fermeture de la caisse. Son paiement figure dans sa clôture.',
  'orders.customer_field_not_sent': 'Le champ {field} du client n’a pas pu être envoyé à la boutique. La commande n’est donc pas liée au client.',
  'orders.payment_reference_not_kept': 'La référence du terminal n’a pas pu être conservée ; le paiement est enregistré sans elle.',
  'common.note_not_sent': 'La note du client n’a pas pu être envoyée à la boutique.',
  'orders.tax_ids_not_sent': 'Les identifiants fiscaux du client n’ont pas pu être envoyés à la boutique.',
  'orders.tax_ids_removal_not_sent': 'Les identifiants fiscaux retirés de cette vente n’ont pas pu être supprimés dans la boutique.',
  'orders.meta_not_sent': 'Les champs personnalisés de la commande n’ont pas pu être envoyés à la boutique.',
  'orders.sku_not_sent_single': 'Le SKU modifié de {names} n’a pas pu être envoyé à la boutique.',
  'orders.sku_not_sent_several': 'Les SKU modifiés de {names} n’ont pas pu être envoyés à la boutique.',
  'orders.virtual_not_sent': 'La boutique n’a pas pu recevoir ces articles comme articles virtuels : {names}.',
  'orders.downloadable_not_sent': 'La boutique n’a pas pu recevoir ces articles comme articles téléchargeables : {names}.',
  'orders.refusal_platform_error': 'La boutique a refusé la vente. Consultez le journal.',
  'orders.settlement_gone': 'La commande n°{reference} n’est plus en boutique.',
  'orders.had_taken_off': 'La boutique avait déduit : {legs}.',
  'orders.give_back_any': 'Rendez les sommes que vous n’avez pas encore rendues.',
  'orders.check_store_admin': 'Vérifiez dans l’administration de la boutique.',
  'orders.cancelling_unfinished': 'L’annulation de la commande n°{reference} en boutique n’est pas terminée.',
  'orders.not_confirmed_taken_off': 'Déduction non confirmée : {legs}. Conservez cette somme jusqu’à l’annulation en caisse.',
  'orders.leg_cash_amount': '{amount} en espèces',
  'orders.leg_card_amount': '{amount} par carte',
  'orders.leg_hand_back_cash': '{amount} en espèces : rendez-les depuis le tiroir',
  'orders.leg_hand_back_card': '{amount} par carte : remboursez-les sur le terminal',
} };
const LOCALES = [
  { name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr },
  { name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: catalogue },
];
type Settlement = NonNullable<PosOrder['storeSettlement']>;
const at = '2026-11-25T10:00:00.000Z';
const cash = { id: 'cash', method: 'cash', amountMinor: 1000 } as const;
const card = { id: 'card', method: 'external', amountMinor: 500 } as const;
const legs = [{ paymentId: cash.id, commandId: 'first' }, { paymentId: card.id, commandId: 'second' }];
function sale(kind: Settlement['kind'], state: Settlement['state'], fields: Partial<Settlement> = {}): PosOrder {
  return { id: 'sale', sessionId: 'open', commandId: 'command', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
    lines: [], customer: null, totalMinor: 1500, subtotalMinor: 1500, taxMinor: 0, discountMinor: 0, syncStatus: 'rejected',
    error: { code: 'invalid_payload', message: 'No.', data: { orderId: '115', displayId: '1001', recorded: kind === 'pay' ? 1 : kind === 'reverse' ? 2 : 0 } },
    payments: [cash, card], taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    storeSettlement: { kind, state, at, attemptId: 'attempt', payments: kind === 'pay' ? [card] : undefined, legs: kind === 'reverse' ? legs : undefined, ...fields } };
}
const applied: PosOrder = { ...sale('cancel', 'done'), syncStatus: 'applied', error: undefined, storeSettlement: undefined };
const edited = (id: string, name: string) => ({ id, productId: 'shirt', variantId: id, name, sku: `${id}-NEW`, catalogueSku: id,
  quantity: 1, unitPriceMinor: 600, discountMinor: 0, netMinor: 600, taxLines: [] });
const gift: PosOrder['lines'][number] = { id: 'line-g', productId: 'custom:gift', name: 'E-gift design', sku: '', quantity: 1, unitPriceMinor: 500, discountMinor: 0,
  netMinor: 500, taxLines: [], custom: { name: 'E-gift design', taxStatus: 'taxable', virtual: true, downloadable: true } };

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const phrase = (key: keyof typeof fr.fr, values: Record<string, string> = {}) =>
    copy[key].replace('{reference}', '1001').replace(/\{(\w+)\}/g, (_match, name: string) => values[name]);
  const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
  const notices = (order: PosOrder) => render(wrap(<OrderSyncNotices order={order} />));

  it.each([
    ['pending', sale('cancel', 'refused'), phrase('orders.left_pending')],
    ['part paid', sale('pay', 'refused'), phrase('orders.left_part_paid', { recorded: money(1000), total: money(1500) })],
  ] as const)('left %s on the store', (_name, order, expected) => {
    expect(notices(order).getByTestId('order-left-on-store-sale').textContent).toBe(expected);
  });
  it.each([
    ['late', { lateSessionId: 'closed' }, phrase('orders.late_not_in_closure')],
    ['counted', { countedInClosureOf: 'closed' }, phrase('orders.counted_in_closure')],
    ['omitted field', { localWarnings: [{ code: 'customer_omitted', field: 'email' }] }, phrase('orders.customer_field_not_sent', { field: 'email' })],
    ['dropped reference', { localWarnings: [{ code: 'payment_reference_dropped', paymentId: 'card' }] }, phrase('orders.payment_reference_not_kept')],
    ['note', { note: 'Deliver after 5', sentVersion: 6 }, phrase('common.note_not_sent')],
    ['tax IDs', { customer: { taxIds: [{ type: 'eu_vat', value: 'DE123456789' }] }, sentVersion: 11 }, phrase('orders.tax_ids_not_sent')],
    ['removed tax IDs', { customer: { id: '9', taxIdSource: 'sale' }, sentVersion: 11 }, phrase('orders.tax_ids_removal_not_sent')],
    ['meta', { meta: [{ key: 'gift', value: 'yes' }], sentVersion: 11 }, phrase('orders.meta_not_sent')],
    ['one SKU', { lines: [edited('l1', 'Blue shirt')], sentVersion: 11 }, phrase('orders.sku_not_sent_single', { names: 'Blue shirt' })],
    ['two SKUs', { lines: [edited('l1', 'Blue shirt'), edited('l2', 'Red hat')], sentVersion: 11 }, phrase('orders.sku_not_sent_several', { names: 'Blue shirt, Red hat' })],
  ] satisfies [string, Partial<PosOrder>, string][])('%s', (_name, fields, expected) => {
    expect(notices({ ...applied, ...fields }).container.textContent).toBe(expected);
  });
  it('names two virtual lines and one downloadable line', () => {
    const view = notices({ ...applied, sentVersion: 13, lines: [gift, { ...gift, id: 'line-v', name: 'Consultation',
      custom: { name: 'Consultation', taxStatus: 'taxable', virtual: true } }] });
    expect(view.getByTestId('order-virtual-not-sent-sale').textContent).toBe(phrase('orders.virtual_not_sent', { names: 'E-gift design, Consultation' }));
    expect(view.getByTestId('order-downloadable-not-sent-sale').textContent).toBe(phrase('orders.downloadable_not_sent', { names: 'E-gift design' }));
  });
  it('uses the shared note notice on the receipt', () => {
    render(<SaleHarness>{() => null}</SaleHarness>);
    const note = 'Deliver after 5';
    const posOrder = { id: '0192aaaa-bbbb-7ccc-8ddd-eeee12345678', createdAt: '2026-10-06T12:12:46.000Z', note, sentVersion: 6 } as PosOrder;
    const view = render(wrap(<Receipt order={{ ...receiptSale.order, note }} posOrder={posOrder} store={{ name: 'Shop' }} cashier="Alex" registerId="register-1" newSale={() => {}} />));
    expect(view.getByTestId('receipt-note-not-sent').textContent).toBe(phrase('common.note_not_sent'));
  });
  it('joins both taken legs on a gone reverse', () => {
    const order = sale('reverse', 'gone', { legs: legs.map((leg) => ({ ...leg, done: true })) });
    const taken = [phrase('orders.leg_hand_back_cash', { amount: money(1000) }), phrase('orders.leg_hand_back_card', { amount: money(500) })].join('; ');
    expect(notices(order).container.textContent).toBe(phrase('orders.refusal_platform_error') + [phrase('orders.settlement_gone'),
      phrase('orders.had_taken_off', { legs: taken }), phrase('orders.give_back_any'), phrase('orders.check_store_admin')].join(' '));
  });
  it('joins both outstanding legs on a sending reverse', () => {
    const still = [phrase('orders.leg_cash_amount', { amount: money(1000) }), phrase('orders.leg_card_amount', { amount: money(500) })].join('; ');
    expect(notices(sale('reverse', 'sending')).container.textContent).toBe(phrase('orders.refusal_platform_error')
      + phrase('orders.left_part_paid', { recorded: money(1500), total: money(1500) })
      + [phrase('orders.cancelling_unfinished'), phrase('orders.not_confirmed_taken_off', { legs: still })].join(' '));
  });
});
