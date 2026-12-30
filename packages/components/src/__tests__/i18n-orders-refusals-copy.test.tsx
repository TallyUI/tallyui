import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { UPDATE_UNSENDABLE, type PosOrder } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OrderSyncNotices, type OrderSyncNoticesProps } from '../sale/orders-list';
import { shortTime } from '../sale/since-text';

afterEach(cleanup);
const TABLE: Record<string, string> = {
  'orders.refusal_invalid_payload': "The online store refused this sale: this till sent it in a form the store can't read. Ask the store owner to look at the till's sync log.",
  'orders.refusal_unsupported_version': "The online store refused this sale: the store's software is older than this till's. Ask the store owner to update the POS plugin.",
  'orders.refusal_idempotency_mismatch': "The online store has a different sale under this sale's number. Don't send it again; ask the store owner to compare the two.",
  'orders.refusal_store_configuration': 'The online store refused this sale: a setting on the store needs changing. Once the store owner fixes it, press Retry.',
  'orders.refusal_platform_error': "The online store refused this sale. Ask the store owner to look at the till's sync log.",
  'orders.refusal_internal_error': "The online store hit a fault in its POS plugin and refused this sale. Ask the store owner to look at the till's sync log.",
  'orders.refusal_insufficient_stock': "The online store refused this sale: it doesn't have enough stock of one of the items.",
  'orders.refusal_unsupported_tax_mode': "The online store refused this sale: its tax settings can't take a sale like this one. Ask the store owner to check them.",
  'orders.refusal_unknown_variant': 'The online store refused this sale: an item on it no longer exists in the store. Reopen it to take that item off and sell it again.',
  'orders.refusal_invalid_quantity': "The online store refused this sale: a quantity or a discount on it isn't allowed.",
  'orders.refusal_underpaid': 'The online store refused this sale: the payments add up to less than the total.',
  'orders.refusal_unsupported_currency': "The online store refused this sale: the store doesn't take this currency.",
  'orders.refusal_coupon_invalid': "The online store refused this sale: a coupon on it isn't valid now. Reopen it to sell it again.",
  'orders.refusal_total_mismatch': "The online store refused this sale: its total didn't match the store's. Reopen it to sell it again.",
  'orders.refusal_store_precision': "This sale wasn't sent to the online store. The store rounds money to fewer decimal places than this sale uses. Tell the store owner.",
  'orders.refusal_store_order_paid': 'The online store already has this sale as paid, so the customer has paid twice. Check the order in the store admin, then give one payment back.',
  'orders.refusal_store_order_changed': "This sale's order changed in the online store after it was paid here. Check the order and its payments in the store admin.",
  'orders.refusal_store_order_gone': "This sale's order isn't in the online store any more, so the payment taken here isn't recorded there. Ask the store owner to look into it.",
  'orders.refusal_store_refused': "The online store wouldn't record this sale's payment on its order. Don't take payment again; ask the store owner to check the order.",
  'orders.refusal_store_configuration_press': 'The online store refused this sale: a setting on the store needs changing. Once the store owner fixes it, press {label}.',
  'orders.refusal_store_configuration_no_button': 'The online store refused this sale: a setting on the store needs changing. Ask the store owner to fix it.',
  'orders.refusal_no_session': 'The online store refused this sale: part of it was paid while no register session was open, and the store no longer accepts that. Ask a manager. Once the store accepts it again, press Retry.',
  'orders.refusal_no_session_press': 'The online store refused this sale: part of it was paid while no register session was open, and the store no longer accepts that. Ask a manager. Once the store accepts it again, press {label}.',
  'orders.refusal_no_session_no_button': 'The online store refused this sale: part of it was paid while no register session was open, and the store no longer accepts that. Ask a manager.',
  'orders.refusal_time': 'The online store refused this sale because of its time. Set the date and time on this device, then retry. The store will record the sale at the time of the retry.',
  'orders.refusal_time_press': 'The online store refused this sale because of its time. Set the date and time on this device, then press {label}. The store will record the sale at the time of the retry.',
  'orders.refusal_time_no_button': 'The online store refused this sale because of its time. Set the date and time on this device.',
  'orders.update_unsendable_press': "The store can't accept this change yet. Ask the owner to update the POS plugin, then press {label}.",
  'orders.update_unsendable_no_button': "The store can't accept this change yet. Ask the owner to update the POS plugin.",
  'orders.reopen_again': "This order was changed in the online store after it was reopened here, so your change wasn't sent. Reopen the order and make the change again.",
  'orders.refusal_payment_unverified_amount': 'The online store refused this sale: it could not confirm the {amount} card payment with the card payment provider. Check that payment with the provider before taking payment again.',
  'orders.refusal_payment_unverified': 'The online store refused this sale: it could not confirm a card payment with the card payment provider. Check that payment with the provider before taking payment again.',
  'orders.needs_admin_session_closed': 'Not in the online store yet. A manager must finish this sale in the store admin.',
  'orders.needs_admin_sale': 'Not finished in the online store. A manager must check this sale in the store admin.',
  'orders.not_reached_since': "Hasn't reached the online store since {time}.",
  'orders.not_reached_since_about': "Hasn't reached the online store since about {time}.",
  'pos_sale.update_unsendable_message': "The store can't accept this change yet. Ask the owner to update the POS plugin, then press Retry.",
};
const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/orders-list.tsx'), 'utf8');
const LITERALS = ['refused this sale', 'Set the date and time on this device', 'hit a fault in its POS plugin', "has a different sale under this sale's number", 'Once the store owner fixes it',
  'the customer has paid twice',
  'Ask the store owner to fix it', 'Ask the owner to update the POS plugin', 'after it was reopened here', 'could not confirm', 'Not in the online store yet',
  'Not finished in the online store', "Hasn't reached the online store", "retryLabel = 'Retry'", "=== 'Retry'"];
function literalsIn(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return LITERALS.filter((literal) => code.includes(literal));
}
describe('order refusal copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no refusal literals in orders-list', () => expect(literalsIn(SOURCE)).toEqual([]));
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn("// refused this sale\n{/* after it was reopened here */}\n<Text>could not confirm</Text>")).toEqual(['could not confirm']);
  });
});

const fr = { fr: {
  'orders.refusal_invalid_payload': 'La boutique ne peut pas lire cette vente.',
  'orders.refusal_unsupported_version': 'Le logiciel de la boutique est trop ancien.',
  'orders.refusal_idempotency_mismatch': 'Une autre vente porte déjà ce numéro.',
  'orders.refusal_store_configuration': 'Après correction du réglage, appuyez sur Réessayer.',
  'orders.refusal_platform_error': 'La boutique a refusé la vente. Consultez le journal.',
  'orders.refusal_internal_error': 'Une erreur est survenue dans le module de caisse.',
  'orders.refusal_insufficient_stock': 'Le stock est insuffisant pour cette vente.',
  'orders.refusal_unsupported_tax_mode': 'Les réglages de taxe ne permettent pas cette vente.',
  'orders.refusal_unknown_variant': 'Un article de cette vente n’existe plus.',
  'orders.refusal_invalid_quantity': 'Une quantité ou une remise est incorrecte.',
  'orders.refusal_underpaid': 'La somme des paiements est inférieure au total.',
  'orders.refusal_unsupported_currency': 'La boutique n’accepte pas cette devise.',
  'orders.refusal_coupon_invalid': 'Un coupon de cette vente n’est plus valide.',
  'orders.refusal_total_mismatch': 'Le total ne correspond pas à celui de la boutique.',
  'orders.refusal_store_precision': 'Ce terminal n’a pas envoyé cette vente.',
  'orders.refusal_store_order_paid': 'Le client a payé deux fois. Vérifiez la commande dans la boutique et remboursez un paiement.',
  'orders.refusal_store_order_changed': 'La commande a changé dans la boutique après le paiement en caisse. Vérifiez la commande et ses paiements.',
  'orders.refusal_store_order_gone': 'La commande a disparu de la boutique. Le paiement en caisse n’y figure pas. Prévenez le propriétaire.',
  'orders.refusal_store_refused': 'La boutique a refusé le paiement de cette vente. Ne faites pas payer le client à nouveau. Demandez au propriétaire de vérifier la commande.',
  'orders.refusal_store_configuration_press': 'Appuyez sur {label} après correction du réglage.',
  'orders.refusal_store_configuration_no_button': 'Demandez au propriétaire de corriger le réglage.',
  'orders.refusal_no_session': 'Payée en partie sans session de caisse. Prévenez un responsable, puis appuyez sur Réessayer.',
  'orders.refusal_no_session_press': 'Payée en partie sans session de caisse. Prévenez un responsable, puis appuyez sur {label}.',
  'orders.refusal_no_session_no_button': 'Payée en partie sans session de caisse. Prévenez un responsable.',
  'orders.refusal_time': 'Refusée à cause de son heure. Réglez l’heure de cet appareil, puis réessayez.',
  'orders.refusal_time_press': 'Refusée à cause de son heure. Réglez l’heure de cet appareil, puis appuyez sur {label}.',
  'orders.refusal_time_no_button': 'Refusée à cause de son heure. Réglez l’heure de cet appareil.',
  'orders.update_unsendable_press': 'Après la mise à jour, appuyez sur {label}.',
  'orders.update_unsendable_no_button': 'Demandez au propriétaire de mettre à jour le module.',
  'orders.reopen_again': 'Rouvrez la commande et refaites la modification.',
  'orders.refusal_payment_unverified_amount': 'Le paiement de {amount} par carte n’a pas été confirmé.',
  'orders.refusal_payment_unverified': 'Un paiement par carte n’a pas été confirmé.',
  'orders.needs_admin_session_closed': 'Un responsable doit terminer cette vente dans la boutique.',
  'orders.needs_admin_sale': 'Un responsable doit vérifier cette vente dans la boutique.',
  'orders.not_reached_since': 'La vente n’a pas atteint la boutique depuis {time}.',
  'orders.not_reached_since_about': 'La vente n’a pas atteint la boutique depuis environ {time}.',
  'pos_sale.update_unsendable_message': 'Mettez à jour le module, puis appuyez sur Réessayer.',
} };
const LOCALES = [
  { name: 'French reaches each site', locale: 'fr', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr as Record<string, string> },
  { name: 'English is unchanged without a provider', locale: 'en', wrap: (children: ReactNode) => <>{children}</>, copy: TABLE },
];
function order(id: string, overrides: Partial<PosOrder> = {}): PosOrder {
  const createdAt = '2026-09-25T10:00:00.000Z';
  return {
    id, commandId: `command-${id}`, createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: `line-${id}`, productId: 'shirt', variantId: 'blue', name: 'Blue shirt', sku: 'BLUE', quantity: 2,
      unitPriceMinor: 600, discountMinor: 0, netMinor: 1200, taxLines: [] }],
    payments: [{ id: `payment-${id}`, method: 'cash', amountMinor: 1200 }], customer: null,
    subtotalMinor: 1200, discountMinor: 0, taxMinor: 0, totalMinor: 1200, syncStatus: 'pending',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...overrides,
  };
}

describe.each(LOCALES)('$name', ({ locale, wrap, copy }) => {
  const show = (props: OrderSyncNoticesProps) => render(wrap(<OrderSyncNotices {...props} />)).container.textContent;
  const rejected = (code: string) => order('r', { syncStatus: 'rejected', error: { code, message: 'store message' } });
  it.each(['invalid_payload', 'unsupported_version', 'idempotency_mismatch', 'store_configuration', 'platform_error', 'internal_error', 'insufficient_stock',
    'unsupported_tax_mode', 'unknown_variant', 'invalid_quantity', 'underpaid', 'unsupported_currency', 'coupon_invalid', 'total_mismatch', 'store_precision',
    'store_order_paid', 'store_order_changed', 'store_order_gone', 'store_refused'])('shows the %s refusal', (code) => {
    expect(show({ order: rejected(code) })).toBe(copy[`orders.refusal_${code}`]);
  });
  it.each([undefined, 'toString'])('falls back for %s', (code) => {
    expect(show({ order: code === undefined ? order('r', { syncStatus: 'rejected' }) : rejected(code) })).toBe(copy['orders.refusal_platform_error']);
  });
  it('uses the generic refusal if invalid_payload left a store order', () => {
    show({ order: order('x', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'created, not paid', data: { orderId: '115', displayId: '1001' } } }) });
    expect(screen.getByText(copy['orders.refusal_platform_error']).textContent).toBe(copy['orders.refusal_platform_error']);
  });
  it('asks the cashier to reopen the changed order again', () => {
    expect(show({ order: { ...rejected('reopen_required'), storeOrderId: 's1' } })).toBe(copy['orders.reopen_again']);
  });
  it.each(['leg-card', 'gone'])('shows the unconfirmed card sentence for leg %s', (clientPaymentId) => {
    const leg = { id: 'leg-card', method: 'external' as const, amountMinor: 1200 };
    const sale = order('r', { syncStatus: 'rejected', error: { code: 'payment_unverified', message: 'x', data: { clientPaymentId } }, payments: [leg] });
    expect(show({ order: sale })).toBe(clientPaymentId === leg.id
      ? copy['orders.refusal_payment_unverified_amount'].replace('{amount}', formatMoney({ amount: leg.amountMinor, currency: sale.currency })!) : copy['orders.refusal_payment_unverified']);
  });
  it.each([
    [undefined, 'orders.refusal_store_configuration', 'pos_sale.update_unsendable_message'],
    ['Sync', 'orders.refusal_store_configuration_press', 'orders.update_unsendable_press'],
    [null, 'orders.refusal_store_configuration_no_button', 'orders.update_unsendable_no_button'],
  ] as const)('names the right resend button for %s', (retryLabel, configuration, unsendable) => {
    expect(show({ order: rejected('store_configuration'), retryLabel })).toBe(copy[configuration].replace('{label}', retryLabel ?? ''));
    expect(show({ order: order('s', { error: { code: UPDATE_UNSENDABLE, message: 'x' } }), retryLabel })).toBe(copy[unsendable].replace('{label}', retryLabel ?? ''));
  });
  it.each([[undefined, ''], ['Sync', '_press'], [null, '_no_button']] as const)('names the payment taken with no session open for %s', (retryLabel, form) => {
    const sale = order('n', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'x', data: { paymentWithoutSession: 1 } } });
    expect(show({ order: sale, retryLabel })).toBe(copy[`orders.refusal_no_session${form}`].replace('{label}', retryLabel ?? ''));
  });
  const TIME = 'createdAt must be a time from 2020-01-01T00:00:00Z to 2026-12-31T10:00:00Z', TIMES = `${TIME}; payload.${TIME}`;
  it.each([[undefined, ''], ['Sync', '_press'], [null, '_no_button']] as const)('names the sale refused for its time for %s, before and after a Retry', (retryLabel, form) => {
    const sentence = copy[`orders.refusal_time${form}`].replace('{label}', retryLabel ?? '');
    const sale = order('t', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: TIMES } });
    expect(show({ order: sale, retryLabel })).toBe(sentence);
    cleanup();
    expect(show({ order: { ...sale, sendAt: '2026-12-30T10:01:00.000Z' }, retryLabel })).toBe(sentence);
  });
  it('names the time also when the refused sale left a store order', () => {
    show({ order: order('t', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: TIMES, data: { orderId: '115', displayId: '1001' } } }) });
    expect(screen.getByText(copy['orders.refusal_time'])).toBeTruthy();
    expect(screen.queryByText(copy['orders.refusal_platform_error'])).toBeNull();
  });
  it('keeps the general words when the time is not the only fault', () => {
    expect(show({ order: order('t', { syncStatus: 'rejected', error: { code: 'invalid_payload', message: `${TIMES}; payload.currency must be a string` } }) }))
      .toBe(copy['orders.refusal_invalid_payload']);
  });
  const since = new Date(2026, 8, 29, 14, 2).getTime(), failed = new Date(2026, 8, 29, 14, 17).getTime();
  it.each([
    ['needs_admin:session_closed', undefined, 'orders.needs_admin_session_closed'],
    ['needs_admin:compensation_failed', undefined, 'orders.needs_admin_sale'],
    ['status_503', failed, 'orders.not_reached_since'],
    ['status_503', undefined, 'orders.not_reached_since_about'],
  ] as const)('shows the stuck line for %s with firstFailedAt %s', (reason, firstFailedAt, key) => {
    const sale = order('parked');
    const stuck = { commandIds: [sale.commandId], since, reason, orders: [{ commandId: sale.commandId, since, firstFailedAt, reason }] };
    expect(show({ order: sale, stuck })).toBe(copy[key].replace('{time}', shortTime(firstFailedAt ?? since, locale)));
  });
});
