import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { TILL_SESSION_CLOSED, type PosOrder } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OrderSyncNotices } from '../sale/orders-list';

afterEach(cleanup);
const TABLE = {
  'orders.settlement_paid': 'Order #{reference} is paid on the store.',
  'orders.settlement_pay_gone': 'Order #{reference} is not on the store any more; {recorded} was recorded on it.',
  'orders.settlement_already_paid': 'Order #{reference} is already paid on the store.',
  'orders.settlement_changed': 'Order #{reference} changed on the store.',
  'orders.settlement_changed_paid': 'Order #{reference} changed on the store: {paid} is paid there.',
  'orders.recorded_from_till': '{amount} was recorded from this till.',
  'orders.nothing_recorded_from_till': 'Nothing was recorded from this till.',
  'orders.check_store_admin': "Check it in the store's admin.",
  'orders.settlement_cancelled': 'Order #{reference} was cancelled on the store.',
  'orders.till_took': 'The till took: {legs}.',
  'orders.give_back_any': 'Give back any of this you have not already given back.',
  'orders.settlement_removed': 'Order #{reference} was removed on the store.',
  'orders.nothing_cancelled_check': "Nothing was cancelled from this till. Check it in the store's admin.",
  'orders.rest_not_recorded': "The store did not record the rest of order #{reference}: {recorded} of {total} is recorded there. Check it in the store's admin.",
  'orders.not_cancelled_check': "The store did not cancel order #{reference}. Check it in the store's admin.",
  'orders.recording_rest_unfinished': 'Recording the rest of order #{reference} on the store is not finished.',
  'orders.cancelling_unfinished': 'Cancelling order #{reference} on the store is not finished.',
  'orders.settlement_gone': 'Order #{reference} is not on the store any more.',
  'orders.had_taken_off': 'The store had taken off: {legs}.',
  'orders.has_taken_off': 'The store has taken off: {legs}.',
  'orders.not_confirmed_taken_off': 'Not confirmed taken off yet: {legs}. Keep that until this till shows the order cancelled.',
  'orders.settlement_not_cancelled': 'Order #{reference} was not cancelled on the store.',
  'orders.still_paid_there': "Still paid there: {legs}. Keep that; a manager must check it in the store's admin.",
  'orders.nothing_taken_off_check': "Nothing was taken off it or cancelled from this till. Check it in the store's admin.",
  'orders.leg_cash_amount': 'Cash {amount}',
  'orders.leg_card_amount': 'Card {amount}',
};
const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/orders-list.tsx'), 'utf8');
const LITERALS = ['is paid on the store', 'is not on the store any more', 'already paid on the store', 'changed on the store',
  'was recorded from this till', 'Nothing was recorded', 'was cancelled on the store', 'The till took', 'Give back any of this',
  'was removed on the store', 'Nothing was cancelled', 'did not record the rest', 'did not cancel order', 'on the store is not finished',
  'taken off:', 'Not confirmed taken off', 'Still paid there', 'Nothing was taken off', 'hand it back from the drawer',
  'Taken in a session that has closed', `"Check it in the store's admin."`, "`Check it in the store's admin.`", "'Check it in the store\\'s admin.'"];
function literalsIn(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return LITERALS.filter((literal) => code.includes(literal));
}
describe('order settlement copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no settlement literals in orders-list', () => expect(literalsIn(SOURCE)).toEqual([]));
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn('// The till took\n{/* was recorded from this till */}\n"Still paid there"')).toEqual(['Still paid there']);
  });
});

const fr = { fr: {
  'orders.settlement_paid': 'La commande n°{reference} est payée en boutique.',
  'orders.settlement_pay_gone': 'La commande n°{reference} n’est plus en boutique ; un montant de {recorded} y avait été enregistré.',
  'orders.settlement_already_paid': 'La commande n°{reference} est déjà payée en boutique.',
  'orders.settlement_changed': 'La commande n°{reference} a changé en boutique.',
  'orders.settlement_changed_paid': 'La commande n°{reference} a changé en boutique : un montant de {paid} y est payé.',
  'orders.recorded_from_till': 'Cette caisse a enregistré {amount}.',
  'orders.nothing_recorded_from_till': 'Cette caisse n’a rien enregistré.',
  'orders.check_store_admin': 'Vérifiez dans l’administration de la boutique.',
  'orders.settlement_cancelled': 'La commande n°{reference} a été annulée en boutique.',
  'orders.till_took': 'La caisse a encaissé : {legs}.',
  'orders.give_back_any': 'Rendez les sommes que vous n’avez pas encore rendues.',
  'orders.settlement_removed': 'La commande n°{reference} a été supprimée en boutique.',
  'orders.nothing_cancelled_check': 'Cette caisse n’a rien annulé. Vérifiez dans l’administration de la boutique.',
  'orders.rest_not_recorded': 'La boutique n’a pas enregistré le solde de la commande n°{reference} : {recorded} sur {total} y sont enregistrés. Vérifiez dans l’administration.',
  'orders.not_cancelled_check': 'La boutique n’a pas annulé la commande n°{reference}. Vérifiez dans l’administration.',
  'orders.recording_rest_unfinished': 'L’enregistrement du solde de la commande n°{reference} en boutique n’est pas terminé.',
  'orders.cancelling_unfinished': 'L’annulation de la commande n°{reference} en boutique n’est pas terminée.',
  'orders.settlement_gone': 'La commande n°{reference} n’est plus en boutique.',
  'orders.had_taken_off': 'La boutique avait déduit : {legs}.',
  'orders.has_taken_off': 'La boutique a déduit : {legs}.',
  'orders.not_confirmed_taken_off': 'Déduction non confirmée : {legs}. Conservez cette somme jusqu’à l’annulation en caisse.',
  'orders.settlement_not_cancelled': 'La commande n°{reference} n’a pas été annulée en boutique.',
  'orders.still_paid_there': 'Somme toujours payée en boutique : {legs}. Conservez-la pour vérification par un responsable.',
  'orders.nothing_taken_off_check': 'Cette caisse n’a rien déduit ni annulé. Vérifiez dans l’administration de la boutique.',
  'orders.leg_cash_amount': '{amount} en espèces',
  'orders.leg_card_amount': '{amount} par carte',
  'orders.leg_hand_back_cash': '{amount} en espèces : rendez-les depuis le tiroir',
  'orders.leg_hand_back_card': '{amount} par carte : remboursez-les sur le terminal',
  'orders.closed_session_notice': 'Encaissement en session clôturée : un responsable doit régler la vente en boutique.',
  'orders.refusal_platform_error': 'La boutique a refusé la vente. Consultez le journal.',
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

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const phrase = (key: keyof typeof fr.fr, values: Record<string, string> = {}) =>
    copy[key].replace('{reference}', '1001').replace(/\{(\w+)\}/g, (_match, name: string) => values[name]);
  const money = (amount: number) => formatMoney({ amount, currency: 'EUR' })!;
  const refusal = phrase('orders.refusal_platform_error');
  const pending = refusal + 'Order #1001 was left pending on the online store. Nothing was paid there.';
  const partPaid = (amount: number) => refusal + `Order #1001 was left part paid on the online store: ${money(amount)} of ${money(1500)}.`;
  const cashBack = phrase('orders.leg_hand_back_cash', { amount: money(1000) }), cardBack = phrase('orders.leg_hand_back_card', { amount: money(500) });
  const give = phrase('orders.give_back_any'), check = phrase('orders.check_store_admin');
  const changed = phrase('orders.settlement_changed'), captured = phrase('orders.settlement_changed_paid', { paid: money(750) });
  const nothing = phrase('orders.nothing_recorded_from_till'), recorded = phrase('orders.recorded_from_till', { amount: money(500) });
  const already = phrase('orders.settlement_already_paid'), cancelled = phrase('orders.settlement_cancelled');
  const cancelling = phrase('orders.cancelling_unfinished'), notCancelled = phrase('orders.not_cancelled_check');
  const donePayment = { payments: [{ ...card, done: true }] };
  const cashTaken = { legs: [{ ...legs[0], done: true }, legs[1]] }, cardTaken = { legs: [legs[0], { ...legs[1], done: true }] };
  it.each([
    ['pay done', sale('pay', 'done'), '', [phrase('orders.settlement_paid')]],
    ['pay gone', sale('pay', 'gone', donePayment), refusal, [phrase('orders.settlement_pay_gone', { recorded: money(1500) })]],
    ['pay completed with recorded leg', sale('pay', 'changed', { storeStatus: 'completed', ...donePayment }), refusal, [already, recorded]],
    ['pay completed without recorded leg', sale('pay', 'changed', { storeStatus: 'completed' }), refusal, [already, nothing]],
    ['pay changed with capture', sale('pay', 'changed', { capturedMinor: 750, ...donePayment }), refusal, [captured, recorded, check]],
    ['pay changed without capture', sale('pay', 'changed'), refusal, [changed, nothing, check]],
    ['cancel done', sale('cancel', 'done'), '', [cancelled, phrase('orders.till_took', { legs: [cashBack, cardBack].join('; ') }), give]],
    ['cancel done without payments', { ...sale('cancel', 'done'), payments: [] }, '', [cancelled]],
    ['reverse done without payments', { ...sale('reverse', 'done'), payments: [] }, '', [cancelled, phrase('orders.till_took', { legs: '' }), give]],
    ['cancel gone', sale('cancel', 'gone'), '', [phrase('orders.settlement_removed')]],
    ['cancel changed with capture', sale('cancel', 'changed', { capturedMinor: 750 }), refusal, [captured, phrase('orders.nothing_cancelled_check')]],
    ['cancel changed without capture', sale('cancel', 'changed'), refusal, [changed, phrase('orders.nothing_cancelled_check')]],
    ['refused pay', sale('pay', 'refused'), partPaid(1000), [phrase('orders.rest_not_recorded', { recorded: money(1000), total: money(1500) })]],
    ['refused cancel', sale('cancel', 'refused'), pending, [notCancelled]],
    ['sending pay', sale('pay', 'sending'), partPaid(1000), [phrase('orders.recording_rest_unfinished')]],
    ['sending cancel', sale('cancel', 'sending'), pending, [cancelling]],
    ['reverse gone with taken leg', sale('reverse', 'gone', cashTaken), refusal, [phrase('orders.settlement_gone'), phrase('orders.had_taken_off', { legs: cashBack }), give, check]],
    ['reverse gone without taken leg', sale('reverse', 'gone'), refusal, [phrase('orders.settlement_gone'), check]],
    ['reverse sending', sale('reverse', 'sending', cashTaken), partPaid(1500), [cancelling, phrase('orders.has_taken_off', { legs: cashBack }), give,
      phrase('orders.not_confirmed_taken_off', { legs: phrase('orders.leg_card_amount', { amount: money(500) }) })]],
    ['reverse partially done', sale('reverse', 'refused', cardTaken), partPaid(1500), [phrase('orders.settlement_not_cancelled'), phrase('orders.has_taken_off', { legs: cardBack }), give,
      phrase('orders.still_paid_there', { legs: phrase('orders.leg_cash_amount', { amount: money(1000) }) })]],
    ['reverse refused', sale('reverse', 'refused'), partPaid(1500), [notCancelled]],
    ['reverse changed', sale('reverse', 'changed'), refusal, [changed, phrase('orders.nothing_taken_off_check')]],
    ['closed session', sale('cancel', 'refused', { code: TILL_SESSION_CLOSED }), pending, [phrase('orders.closed_session_notice')]],
  ] satisfies [string, PosOrder, string, string[]][])('%s', (_name, order, prefix, parts) => {
    expect(render(wrap(<OrderSyncNotices order={order} />)).container.textContent).toBe(prefix + parts.join(' '));
  });
});
