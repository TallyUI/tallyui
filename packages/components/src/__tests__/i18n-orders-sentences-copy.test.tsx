import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { PosOrder } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OrdersList } from '../sale/orders-list';

afterEach(cleanup);
const TABLE: Record<string, string> = {
  'orders.give_back_not_recorded': "If the money was given back, do not record it; a manager must check the order in the store's admin.",
  'orders.give_back_instead': 'If the money was given back, use Give back and cancel instead.',
  'orders.closed_session_notice': "Taken in a session that has closed: a manager must settle this sale in the store's admin.",
  'orders.leg_hand_back_cash': 'Cash {amount}: hand it back from the drawer',
  'orders.leg_hand_back_card': 'Card {amount}: give it back on the card terminal',
  'orders.reopen_refused': "This sale can't be reopened here.",
  'orders.reopen_refused_not_found': 'This sale is no longer on this device.',
  'orders.reopen_refused_store_order': "The online store already has this order, so it can't be reopened here.",
  'orders.reopen_refused_not_rejected': 'The online store no longer refuses this sale, so there is nothing to reopen.',
  'orders.reopen_refused_code_not_reopenable': "Reopening can't fix what the online store refused here.",
  'orders.reopen_refused_paid_back': "Money was already paid back on this sale, so it can't be reopened. Ask a manager to settle it.",
  'orders.reopen_refused_already_replaced': 'This sale was already reopened as another sale.',
  'orders.reopen_refused_session_closed': "This sale's register session is no longer open, so a manager settles it in Needs attention.",
  'orders.reopen_refused_carried_draft_exists': "A parked sale already carries this sale's coupons. Resume it, or discard it and reopen without the coupon.",
  'orders.reopen_refused_coupon_carry_inexact': "This sale's coupons can't be carried exactly, so it can't be reopened here.",
  'orders.reopen_refused_open_in_cart': 'This sale is already open in the cart. Finish it there.',
  'orders.reopen_refused_returned_line': "This sale holds a returned item, so it can't be reopened here.",
};
const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/orders-list.tsx'), 'utf8');
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quoted = (word: string) => [new RegExp(`['"\`]${esc(word)}['"\`]`), new RegExp(`>\\s*${esc(word)}\\s*<`)];
const BODY = ['Taken in a session that has closed', 'hand it back from the drawer', 'give it back on the card terminal'].map((text) => new RegExp(esc(text)));
const MODULE = [...quoted(TABLE['orders.reopen_refused']), ...['If the money was given back', "can't be reopened", 'no longer on this device', 'nothing to reopen',
  "Reopening can't fix", 'already reopened as another sale', 'settles it in Needs attention', "already carries this sale's coupons",
  'const REOPEN_REFUSED_SENTENCE', 'REOPEN_REFUSAL_SENTENCES'].map((text) => new RegExp(esc(text)))];
function literalsIn(source: string, patterns: RegExp[]): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return patterns.filter((pattern) => pattern.test(code)).map((pattern) => pattern.source);
}
describe('orders sentence copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no sentence literals at the translated sites', () => {
    expect(literalsIn(SOURCE.slice(SOURCE.indexOf('export function OrdersList(')), BODY)).toEqual([]);
    expect(literalsIn(SOURCE, MODULE)).toEqual([]);
  });
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn("// 'Taken in a session that has closed'\n{/* hand it back from the drawer */}\n<Text>give it back on the card terminal</Text>", BODY))
      .toEqual(['give it back on the card terminal']);
  });
});

const fr = { fr: {
  'orders.give_back_not_recorded': 'Si l’argent a été rendu, ne l’enregistrez pas. Un responsable doit vérifier la commande.',
  'orders.give_back_instead': 'Si l’argent a été rendu, choisissez plutôt Rendre et annuler.',
  'orders.closed_session_notice': 'La session est close : un responsable doit régler cette vente dans la boutique.',
  'orders.leg_hand_back_cash': 'Rendez {amount} en espèces depuis le tiroir',
  'orders.leg_hand_back_card': 'Remboursez {amount} sur le terminal de paiement',
  'orders.reopen_refused': 'Cette vente ne peut pas être rouverte ici.',
  'orders.reopen_refused_not_found': 'Cette vente n’est plus sur cet appareil.',
  'orders.reopen_refused_store_order': 'La boutique a déjà cette commande.',
  'orders.reopen_refused_not_rejected': 'La boutique ne refuse plus cette vente.',
  'orders.reopen_refused_code_not_reopenable': 'Rouvrir la vente ne corrige pas ce refus.',
  'orders.reopen_refused_paid_back': 'Cette vente a déjà été remboursée.',
  'orders.reopen_refused_already_replaced': 'Cette vente a déjà été rouverte.',
  'orders.reopen_refused_session_closed': 'La session de cette vente est close.',
  'orders.reopen_refused_carried_draft_exists': 'Une vente en attente porte déjà ces coupons.',
  'orders.reopen_refused_coupon_carry_inexact': 'Impossible de reprendre exactement ces coupons.',
  'orders.reopen_refused_open_in_cart': 'Cette vente est déjà ouverte dans le panier.',
  'orders.reopen_refused_returned_line': 'Cette vente contient un article rendu.',
  'orders.reverse_dialog_stops': 'La boutique annule la commande et ne compte plus les paiements.',
  'orders.reverse_dialog_hand_back': 'Rendez l’argent après confirmation de l’annulation.',
} };
const english: Record<string, string> = { ...TABLE,
  'orders.reverse_dialog_stops': 'The store stops counting the payments it recorded and cancels the order.',
  'orders.reverse_dialog_hand_back': 'Hand the money back once this till shows the order cancelled. If you already gave it back, go ahead.',
};
const LOCALES = [
  { name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr as Record<string, string> },
  { name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: english },
];
const at = '2026-11-25T10:00:00.000Z', data = { orderId: '115', displayId: '1001' };
const refused: PosOrder = { id: 'sale', sessionId: 'open', commandId: 'command-sale', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
  lines: [], customer: null, subtotalMinor: 1200, totalMinor: 1200, taxMinor: 0, discountMinor: 0, syncStatus: 'rejected',
  payments: [{ id: 'cash', method: 'cash', amountMinor: 1200 }], error: { code: 'invalid_payload', message: 'created, not paid', data },
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
const partPaid: PosOrder = { ...refused, totalMinor: 2500, subtotalMinor: 2500, error: { ...refused.error!, data: { ...data, recorded: 1 } },
  payments: [{ id: 'cash', method: 'cash', amountMinor: 1000 }, { id: 'card', method: 'external', amountMinor: 1500 }] };
const pending = () => new Promise<never>(() => undefined);
const byId = (id: string) => screen.getByTestId(id);
const press = (id: string) => act(async () => { fireEvent.click(byId(id)); });

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const text = (key: string) => copy[`orders.${key}`];
  const show = (order: PosOrder, handlers: Partial<Parameters<typeof OrdersList>[0]>) => render(wrap(<>
    <OrdersList orders={[order]} openSessionId="open" onRetry={async () => 0} {...handlers} /><PortalHost /></>));
  it('shows the closed-session notice', () => {
    show({ ...refused, sessionId: 'closed' }, { onCancelOnStore: pending });
    expect(screen.getByText(text('closed_session_notice')).textContent).toBe(text('closed_session_notice'));
  });
  it.each([
    ['give_back_instead', pending], ['give_back_not_recorded', undefined],
  ] as const)('ends the pay description with %s', async (key, onReverseOnStore) => {
    show(partPaid, { onPayRestOnStore: pending, onReverseOnStore });
    const id = 'order-sale-pay-rest-on-store';
    await press(id);
    expect(within(byId(`${id}-dialog`)).getByText((_content, node) => node?.textContent?.split('\n').at(-1) === text(key) && node.children.length === 0)).toBeTruthy();
  });
  it('joins both reverse leg sentences and both instructions exactly', async () => {
    show(partPaid, { onReverseOnStore: pending });
    const id = 'order-sale-reverse-on-store';
    await press(id);
    const leg = (key: string, amount: number) => `${text(key).replace('{amount}', formatMoney({ amount, currency: 'EUR' })!)}.`;
    const description = [leg('leg_hand_back_cash', 1000), leg('leg_hand_back_card', 1500), text('reverse_dialog_stops'), text('reverse_dialog_hand_back')].join('\n');
    expect(within(byId(`${id}-dialog`)).getByText((_content, node) => node?.textContent === description && node.children.length === 0)).toBeTruthy();
  });
  it.each(['not_found', 'store_order', 'not_rejected', 'code_not_reopenable', 'paid_back', 'already_replaced', 'session_closed',
    'carried_draft_exists', 'coupon_carry_inexact', 'open_in_cart', 'returned_line', 'mystery_code', 'toString'])('shows the reopen refusal for %s', async (reason) => {
    show({ ...refused, error: { code: 'coupon_invalid', message: 'x' } }, { onReopen: async () => { throw Object.assign(new Error('x'), { reason }); } });
    await press('order-sale-reopen');
    expect(byId('order-sale-reopen-error').textContent).toBe(text(reason === 'mystery_code' || reason === 'toString' ? 'reopen_refused' : `reopen_refused_${reason}`));
  });
});
