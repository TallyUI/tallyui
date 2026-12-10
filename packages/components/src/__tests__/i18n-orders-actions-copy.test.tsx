import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, type SettleOutcome } from '@tallyui/core';
import type { PosOrder } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OrdersList } from '../sale/orders-list';

afterEach(cleanup);
const TABLE: Record<string, string> = {
  'common.cash': 'Cash', 'pos_cart.card_terminal': 'Card terminal', 'orders.cancel_on_store': 'Cancel order on store',
  'orders.cancelling_on_store': 'Cancelling on store…', 'orders.finish_cancelling': 'Finish cancelling on store',
  'orders.store_unreachable': 'Could not reach the store. Try again.', 'orders.pay_rest_on_store': 'Pay the rest on store',
  'orders.recording_on_store': 'Recording on store…', 'orders.finish_recording': 'Finish recording on store',
  'orders.store_unfinished': "The store has not finished this order yet. Try again, or check it in the store's admin.",
  'orders.give_back_and_cancel': 'Give back and cancel', 'orders.cancel_dialog_title': 'Cancel order #{reference} on the store?',
  'orders.cancel_dialog_description': 'Order #{reference} is waiting on the online store with nothing paid. This cancels it there. The payments taken on this till stay as they are.',
  'orders.keep_order': 'Keep order', 'orders.pay_dialog_title': 'Record the rest of order #{reference} on the store?',
  'orders.pay_dialog_leg_taken': '{method} {amount}, already taken on this till.', 'orders.no_money_taken': 'No money is taken now.',
  'orders.keep_as_is': 'Keep as is', 'orders.record_on_store': 'Record on store', 'orders.reverse_dialog_title': 'Give the money back and cancel order #{reference}?',
  'orders.reverse_dialog_stops': 'The store stops counting the payments it recorded and cancels the order.',
  'orders.reverse_dialog_hand_back': 'Hand the money back once this till shows the order cancelled. If you already gave it back, go ahead.',
};
const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/orders-list.tsx'), 'utf8');
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quoted = (word: string) => [new RegExp(`['"\`]${esc(word)}['"\`]`), new RegExp(`>\\s*${esc(word)}\\s*<`)];
const BODY = [...['Keep order', 'Keep as is', 'Record on store', 'Give back and cancel', 'Cancel order on store', 'Pay the rest on store', 'No money is taken now.'].flatMap(quoted),
  ...['Cancelling on store', 'Finish cancelling', 'Recording on store', 'Finish recording', 'Could not reach the store', 'The store has not finished', 'on the store?',
    'is waiting on the online store', 'already taken on this till', 'The store stops counting', 'Hand the money back once'].map((text) => new RegExp(esc(text)))];
function literalsIn(source: string, patterns: RegExp[]): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return patterns.filter((pattern) => pattern.test(code)).map((pattern) => pattern.source);
}
describe('orders action copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no action literals in OrdersList or methodLabel in the module', () => {
    expect(literalsIn(SOURCE.slice(SOURCE.indexOf('export function OrdersList(')), BODY)).toEqual([]);
    expect(SOURCE).not.toContain('const methodLabel');
  });
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn("// 'Keep order'\n{/* Finish recording */}\n<Text>Keep as is</Text>", BODY)).toEqual([quoted('Keep as is')[1].source]);
  });
});

const fr = { fr: {
  'common.cash': 'Espèces', 'pos_cart.card_terminal': 'Terminal de paiement', 'orders.cancel_on_store': 'Annuler sur la boutique',
  'orders.cancelling_on_store': 'Annulation en cours…', 'orders.finish_cancelling': 'Terminer l’annulation',
  'orders.store_unreachable': 'Boutique inaccessible. Réessayez.', 'orders.pay_rest_on_store': 'Régler le solde sur la boutique',
  'orders.recording_on_store': 'Enregistrement en cours…', 'orders.finish_recording': 'Terminer l’enregistrement',
  'orders.store_unfinished': 'La commande n’est pas terminée. Réessayez ou consultez la boutique.', 'orders.give_back_and_cancel': 'Rendre l’argent et annuler',
  'orders.cancel_dialog_title': 'Annuler la commande nº {reference} sur la boutique ?', 'orders.cancel_dialog_description': 'La commande nº {reference} attend le paiement. Annulez-la sans modifier les encaissements.',
  'orders.keep_order': 'Garder la commande', 'orders.pay_dialog_title': 'Enregistrer le solde de la commande nº {reference} ?',
  'orders.pay_dialog_leg_taken': '{amount} déjà encaissés : {method}.', 'orders.no_money_taken': 'Aucun nouvel encaissement.',
  'orders.keep_as_is': 'Laisser en l’état', 'orders.record_on_store': 'Enregistrer sur la boutique', 'orders.reverse_dialog_title': 'Rendre l’argent et annuler la commande nº {reference} ?',
  'orders.reverse_dialog_stops': 'La boutique annule la commande et ne compte plus les paiements.', 'orders.reverse_dialog_hand_back': 'Rendez l’argent après confirmation de l’annulation.',
} };
const LOCALES = [
  { name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr as Record<string, string> },
  { name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: TABLE },
];
const at = '2026-11-25T10:00:00.000Z', data = { orderId: '115', displayId: '1001' };
const refused: PosOrder = { id: 'sale', sessionId: 'open', commandId: 'command-sale', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
  lines: [], customer: null, subtotalMinor: 1200, totalMinor: 1200, taxMinor: 0, discountMinor: 0, syncStatus: 'rejected',
  payments: [{ id: 'cash', method: 'cash', amountMinor: 1200 }], error: { code: 'invalid_payload', message: 'created, not paid', data },
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
const partPaid: PosOrder = { ...refused, totalMinor: 3000, subtotalMinor: 3000, error: { ...refused.error!, data: { ...data, recorded: 1 } },
  payments: [{ id: 'cash', method: 'cash', amountMinor: 1000 }, { id: 'card', method: 'external', amountMinor: 1500 }, { id: 'coins', method: 'cash', amountMinor: 500 }] };
const reverse: PosOrder = { ...partPaid, totalMinor: 3500, subtotalMinor: 3500, error: { ...refused.error!, data: { ...data, recorded: 2 } },
  payments: [partPaid.payments[0], { id: 'card', method: 'external', amountMinor: 500 }, { id: 'rest', method: 'external', amountMinor: 2000 }] };
const actions = [
  { kind: 'cancel', id: 'order-sale-cancel-on-store', order: refused, idle: 'cancel_on_store', busy: 'cancelling_on_store', finish: 'finish_cancelling', handler: 'onCancelOnStore' },
  { kind: 'pay', id: 'order-sale-pay-rest-on-store', order: partPaid, idle: 'pay_rest_on_store', busy: 'recording_on_store', finish: 'finish_recording', handler: 'onPayRestOnStore' },
  { kind: 'reverse', id: 'order-sale-reverse-on-store', order: reverse, idle: 'give_back_and_cancel', busy: 'cancelling_on_store', finish: 'finish_cancelling', handler: 'onReverseOnStore' },
] as const;
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const pending = () => new Promise<never>(() => undefined);
const byId = (id: string) => screen.getByTestId(id);

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const text = (key: string) => copy[`orders.${key}`];
  const referenced = (key: string) => text(key).replace('{reference}', '1001');
  const leg = (method: string, amount: number) => text('pay_dialog_leg_taken').replace('{method}', copy[method]).replace('{amount}', eur(amount)!);
  const show = (order: PosOrder, handlers: Partial<Parameters<typeof OrdersList>[0]>) => render(wrap(<>
    <OrdersList orders={[order]} openSessionId="open" onRetry={async () => 0} {...handlers} /><PortalHost /></>));
  const descriptions = {
    cancel: referenced('cancel_dialog_description'),
    pay: [leg('pos_cart.card_terminal', 1500), leg('common.cash', 500), text('no_money_taken'),
      "If the money was given back, do not record it; a manager must check the order in the store's admin."].join('\n'),
    reverse: [`Cash ${eur(1000)}: hand it back from the drawer.`, `Card ${eur(500)}: give it back on the card terminal.`,
      `Card ${eur(2000)}: give it back on the card terminal.`, text('reverse_dialog_stops'), text('reverse_dialog_hand_back')].join('\n'),
  };
  it.each(actions)('$kind: idle button, confirmation and busy button', async ({ kind, id, order, idle, busy, handler }) => {
    show(order, { [handler]: pending });
    expect(byId(id).textContent).toBe(text(idle));
    fireEvent.click(byId(id));
    const dialog = within(byId(`${id}-dialog`));
    expect(dialog.getByText(referenced(`${kind}_dialog_title`)).textContent).toBe(referenced(`${kind}_dialog_title`));
    expect(dialog.getByText((_content, node) => node?.textContent === descriptions[kind] && node.children.length === 0)).toBeTruthy();
    expect(byId(`${id}-dialog-cancel`).textContent).toBe(text(kind === 'pay' ? 'keep_as_is' : 'keep_order'));
    const confirm = byId(`${id}-dialog-confirm`);
    expect(confirm.textContent).toBe(text(kind === 'pay' ? 'record_on_store' : idle));
    await act(async () => { fireEvent.click(confirm); });
    expect(byId(id).textContent).toBe(text(busy));
  });
  it.each(actions)('$kind: finish button and failed line', async ({ kind, id, order, finish, handler }) => {
    show({ ...order, storeSettlement: { kind, state: 'sending', attemptId: 'attempt-1', at } },
      { [handler]: async (): Promise<SettleOutcome> => ({ kind: 'retry', reason: 'network' }) });
    expect(byId(id).textContent).toBe(text(finish));
    await act(async () => { fireEvent.click(byId(id)); });
    expect(byId(`${id}-error`).textContent).toBe(text('store_unreachable'));
  });
  it('pay: unfinished line', async () => {
    show(partPaid, { onPayRestOnStore: async () => ({ kind: 'retry', reason: 'not_completed' }) });
    const id = 'order-sale-pay-rest-on-store';
    fireEvent.click(byId(id));
    await act(async () => { fireEvent.click(byId(`${id}-dialog-confirm`)); });
    expect(byId(`${id}-error`).textContent).toBe(text('store_unfinished'));
  });
});
