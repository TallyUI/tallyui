import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncNotice } from '@tallyui/core';
import type { OutboxState } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { shortTime } from '../sale/since-text';
import { SyncStatus } from '../sale/sync-status';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const TABLE: Record<string, string> = {
  'sync_status.pull_unauthorized_line': "Products aren't updating: this till needs to sign in to the online store again.",
  'sync_status.pull_unauthorized_detail': 'You can keep selling. Products, prices and stock stay as they were until someone signs in again.',
  'sync_status.pull_forbidden_line': "Products aren't updating: your account isn't allowed to do this on this store.",
  'sync_status.pull_forbidden_detail': 'You can keep selling. Ask the store owner.',
  'sync_status.pull_till_update_required_line': "Products aren't updating: this till needs updating.",
  'sync_status.pull_till_update_required_detail': 'You can keep selling. Products, prices and stock stay as they were until this till is updated.',
  'sync_status.pull_unsupported_store_line': "Products aren't updating: the online store needs a software update.",
  'sync_status.pull_unsupported_store_detail': "You can keep selling. Ask the store owner to update the store's software.",
  'sync_status.pull_unsupported_store_detail_version': 'You can keep selling. Ask the store owner to update {software} to version {minVersion} or later.',
  'sync_status.pull_missing_plugin_line': "Products aren't updating: the online store is missing {pluginName}.",
  'sync_status.pull_missing_plugin_detail': "You can keep selling. This till couldn't find {pluginName} on the online store. Ask the store owner to check that it is installed and switched on, and that the store address in this till's settings is right.",
  'sync_status.pull_store_misconfigured_line': "Products aren't updating: a setting on the online store needs changing.",
  'sync_status.pull_store_misconfigured_detail': "You can keep selling. Ask the store owner to check the store's settings.",
  'sync_status.pull_store_misconfigured_detail_fix': 'You can keep selling. Ask the store owner to {fix}.',
  'sync_status.pull_fallback_line': "Products aren't updating.",
  'sync_status.pull_fallback_detail': 'You can keep selling. Products, prices and stock stay as they were. Restart the app; if it keeps happening, tell the store owner.',
  'sync_status.default_plugin_name': 'the POS plugin',
  'sync_status.backend_missing': "Sales aren't reaching the online store. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.backend_missing_since': "Sales haven't reached the online store since {time}. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.backend_missing_since_about': "Sales haven't reached the online store since about {time}. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.pushed_one': "{count} sale is on the online store, but its payment isn't recorded there yet. Keep selling: it's saved on this till.",
  'sync_status.pushed_other': "{count} sales are on the online store, but their payments aren't recorded there yet. Keep selling: they're saved on this till.",
  'sync_status.till_updates_missing': "Till updates aren't reaching the online store. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.till_updates_missing_since': "Till updates haven't reached the online store since {time}. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.till_updates_missing_since_about': "Till updates haven't reached the online store since about {time}. Keep selling: they're saved on this till and will send by themselves.",
  'sync_status.needs_admin_one': '{count} sale needs a manager in the store admin. Keep selling: new sales are saved on this till.',
  'sync_status.needs_admin_other': '{count} sales need a manager in the store admin. Keep selling: new sales are saved on this till.',
  'sync_status.backend_missing_detail': "This till couldn't find {pluginName} on the online store. Ask the store owner to check that it is installed and switched on, and that the store address in this till's settings is right.",
  'sync_status.backend_missing_detail_last_checked': "This till couldn't find {pluginName} on the online store the last time it checked. Ask the store owner to check that it is installed and switched on, and that the store address in this till's settings is right.",
  'sync_status.refused_one': "{count} sale needs attention · The online store refused it. Ask the store owner to look at the till's sync log.",
  'sync_status.refused_other': "{count} sales need attention · The online store refused them. Ask the store owner to look at the till's sync log.",
  'sync_status.refused_waiting_one': "{count} sale needs attention, {waiting} · The online store refused it. Ask the store owner to look at the till's sync log.",
  'sync_status.refused_waiting_other': "{count} sales need attention, {waiting} · The online store refused them. Ask the store owner to look at the till's sync log.",
  'sync_status.refused_detail': 'Refused sales stay on this till under Needs attention, each with what to do next.',
  'sync_status.sales_refused': 'The online store refused the last send. This till will try again with the next sale, or when the app is reopened.',
  'sync_status.till_updates_refused': 'The online store refused the last send. This till will try again with the next till update, or when the app is reopened.',
  'sync_status.store_version_unknown': "The online store didn't say which version of {pluginName} it runs. Ask the store owner to check {pluginName} is up to date.",
  'sync_status.sales_count_one': '{count} sale',
  'sync_status.sales_count_other': '{count} sales',
  'sync_status.till_updates_count_one': '{count} till update',
  'sync_status.till_updates_count_other': '{count} till updates',
  'sync_status.waiting': '{what} waiting to sync',
  'sync_status.waiting_both': '{sales} and {updates} waiting to sync',
  'sync_status.count_waiting': '{n} waiting to sync',
  'sync_status.line_with_sentence': '{label} · {sentence}',
  'sync_status.up_to_date': 'Sales are up to date.',
  'sync_status.sending': 'Sending…',
  'sync_status.retrying_in': 'Retrying in {seconds} s.',
};
const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/sync-status.tsx'), 'utf8');
const LITERALS = ["aren't updating", 'You can keep selling', 'reaching the online store', 'reached the online store since',
  'a manager in the store admin', "couldn't find", 'need attention', 'needs attention', 'refused the last send', 'Refused sales stay',
  "didn't say which version", 'waiting to sync', 'Sales are up to date', 'Sending…', 'Retrying in', 'the POS plugin', 'about '];
function literalsIn(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return LITERALS.filter((literal) => code.includes(literal));
}
describe('sync status copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => expect((catalogue as Record<string, string>)[key]).toBe(english));
  it('leaves no status literals in sync-status', () => expect(literalsIn(SOURCE)).toEqual([]));
  it('ignores commented literals and reports live ones', () => {
    expect(literalsIn('// Sending…\n{/* Sales are up to date */}\n<Text>Retrying in</Text>')).toEqual(['Retrying in']);
  });
});

const fr = { fr: {
  'sync_status.pull_unauthorized_line': 'Reconnectez cette caisse à la boutique pour actualiser les produits.',
  'sync_status.pull_unauthorized_detail': 'Continuez à vendre. Les produits, prix et stocks restent inchangés jusqu’à la reconnexion.',
  'sync_status.pull_forbidden_line': 'Votre compte ne peut pas actualiser les produits de cette boutique.',
  'sync_status.pull_forbidden_detail': 'Continuez à vendre. Contactez le propriétaire.',
  'sync_status.pull_till_update_required_line': 'Mettez cette caisse à jour pour actualiser les produits.',
  'sync_status.pull_till_update_required_detail': 'Continuez à vendre. Les produits, prix et stocks restent inchangés jusqu’à la mise à jour de la caisse.',
  'sync_status.pull_unsupported_store_line': 'Les produits ne sont pas actualisés : la boutique doit être mise à jour.',
  'sync_status.pull_unsupported_store_detail': 'Continuez à vendre. Demandez au propriétaire de mettre à jour le logiciel de la boutique.',
  'sync_status.pull_unsupported_store_detail_version': 'Continuez à vendre. Passez à la version {minVersion} ou ultérieure de {software}.',
  'sync_status.pull_missing_plugin_line': 'Les produits ne sont pas actualisés : il manque {pluginName}.',
  'sync_status.pull_missing_plugin_detail': 'Continuez à vendre. Vérifiez que {pluginName} est installé et activé et que l’adresse de la boutique est correcte.',
  'sync_status.pull_store_misconfigured_line': 'Un réglage de la boutique empêche la mise à jour des produits.',
  'sync_status.pull_store_misconfigured_detail': 'Continuez à vendre. Faites vérifier les réglages de la boutique.',
  'sync_status.pull_store_misconfigured_detail_fix': 'Continuez à vendre. Demandez au propriétaire de {fix}.',
  'sync_status.pull_fallback_line': 'Les produits ne sont pas actualisés.',
  'sync_status.pull_fallback_detail': 'Continuez à vendre. Redémarrez l’application et contactez le propriétaire si le problème persiste.',
  'sync_status.default_plugin_name': 'le module de caisse',
  'sync_status.backend_missing': 'Les ventes ne parviennent pas à la boutique. Elles sont conservées sur cette caisse.',
  'sync_status.backend_missing_since': 'Les ventes ne parviennent plus à la boutique depuis {time}. Continuez à vendre.',
  'sync_status.backend_missing_since_about': 'Les ventes ne parviennent plus à la boutique depuis environ {time}. Continuez à vendre.',
  'sync_status.pushed_one': '{count} vente figure dans la boutique en ligne, mais son paiement n’y est pas encore enregistré. Continuez à vendre, la vente est sauvegardée sur cette caisse.',
  'sync_status.pushed_other': '{count} ventes figurent dans la boutique en ligne, mais leurs paiements n’y sont pas encore enregistrés. Continuez à vendre, les ventes sont sauvegardées sur cette caisse.',
  'sync_status.till_updates_missing': 'La boutique ne reçoit pas les mises à jour de caisse. Continuez à vendre.',
  'sync_status.till_updates_missing_since': 'La boutique ne reçoit plus les mises à jour de caisse depuis {time}.',
  'sync_status.till_updates_missing_since_about': 'La boutique ne reçoit plus les mises à jour de caisse depuis environ {time}.',
  'sync_status.needs_admin_one': '{count} vente doit être vérifiée par un responsable. Continuez à vendre.',
  'sync_status.needs_admin_other': '{count} ventes doivent être vérifiées par un responsable. Continuez à vendre.',
  'sync_status.backend_missing_detail': 'La caisse ne trouve pas {pluginName} dans la boutique. Vérifiez son installation.',
  'sync_status.backend_missing_detail_last_checked': 'Lors de sa dernière vérification, la caisse n’a pas trouvé {pluginName}.',
  'sync_status.refused_one': '{count} vente à vérifier : la boutique l’a refusée. Consultez le journal.',
  'sync_status.refused_other': '{count} ventes à vérifier : la boutique les a refusées. Consultez le journal.',
  'sync_status.refused_waiting_one': '{waiting}. La boutique a refusé {count} vente. Consultez le journal.',
  'sync_status.refused_waiting_other': '{waiting}. La boutique a refusé {count} ventes. Consultez le journal.',
  'sync_status.refused_detail': 'Les ventes refusées restent sur la caisse avec les instructions à suivre.',
  'sync_status.sales_refused': 'Dernier envoi refusé. Nouvel essai à la prochaine vente ou à la réouverture.',
  'sync_status.till_updates_refused': 'Dernier envoi refusé. Nouvel essai à la prochaine mise à jour de caisse ou à la réouverture.',
  'sync_status.store_version_unknown': 'La version de {pluginName} est inconnue. Vérifiez que {pluginName} est à jour.',
  'sync_status.sales_count_one': '{count} vente',
  'sync_status.sales_count_other': '{count} ventes',
  'sync_status.till_updates_count_one': '{count} mise à jour de caisse',
  'sync_status.till_updates_count_other': '{count} mises à jour de caisse',
  'sync_status.waiting': 'En attente de synchronisation : {what}',
  'sync_status.waiting_both': 'En attente de synchronisation : {updates} et {sales}',
  'sync_status.count_waiting': '{n} en attente de synchronisation',
  'sync_status.line_with_sentence': '{sentence} — {label}',
  'sync_status.up_to_date': 'Les ventes sont à jour.',
  'sync_status.sending': 'Envoi en cours…',
  'sync_status.retrying_in': 'Nouvel essai dans {seconds} s.',
} };
const LOCALES = [
  { name: 'French reaches each site', locale: 'fr', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>, copy: fr.fr as Record<string, string> },
  { name: 'English is unchanged without a provider', locale: 'en', wrap: (children: ReactNode) => <>{children}</>, copy: TABLE },
];
const idle: OutboxState = { pending: 0, sending: false };
const notice = (code: string, extra: Partial<SyncNotice> = {}): SyncNotice =>
  ({ code, since: Date.now(), fixedBy: code === 'unauthorized' ? 'till' : 'store', ...extra });

describe.each(LOCALES)('$name', ({ locale, wrap, copy }) => {
  function text(key: string, values: Record<string, string | number> = {}) {
    return copy[`sync_status.${key}`].replace(/\{(\w+)\}/g, (_, field: string) => String(values[field]));
  }
  function check(props: ComponentProps<typeof SyncStatus>, status: string, below: string[] = [], above: string[] = []) {
    const { container } = render(wrap(<SyncStatus {...props} />));
    const live = container.querySelector('[aria-label]');
    expect(live?.getAttribute('aria-label')).toBe(status);
    expect(live?.textContent).toBe(status);
    expect(Array.from(live!.parentElement!.children, (element) => element.textContent)).toEqual([...above, status, ...below]);
  }
  const sales = (count: number) => text(count === 1 ? 'sales_count_one' : 'sales_count_other', { count });
  const tills = (count: number) => text(count === 1 ? 'till_updates_count_one' : 'till_updates_count_other', { count });
  const waiting = (what: string) => text('waiting', { what });
  const joined = (label: string, sentence: string) => text('line_with_sentence', { label, sentence });

  it.each(['unauthorized', 'forbidden', 'till_update_required', 'unsupported_store', 'missing_plugin', 'store_misconfigured', 'toString'])(
    'shows the %s notice', (code) => {
      const key = code === 'toString' ? 'fallback' : code;
      const values = { pluginName: text('default_plugin_name') };
      check({ state: idle, pullNotice: notice(code) }, text('up_to_date'), [],
        [text(`pull_${key}_line`, values), text(`pull_${key}_detail`, values)]);
    });
  it('names the supplied plugin on both notice lines', () => {
    const pluginName = 'Medusa POS';
    check({ state: idle, pullNotice: notice('missing_plugin'), pluginName }, text('up_to_date'), [],
      [text('pull_missing_plugin_line', { pluginName }), text('pull_missing_plugin_detail', { pluginName })]);
  });
  it('names the supplied store software and version', () => {
    const values = { software: 'ShopSoft', minVersion: '9.1' };
    check({ state: idle, pullNotice: notice('unsupported_store', values) }, text('up_to_date'), [],
      [text('pull_unsupported_store_line'), text('pull_unsupported_store_detail_version', values)]);
  });
  it('shows the supplied store fix', () => {
    const fix = 'enable HTTPS';
    check({ state: idle, pullNotice: notice('store_misconfigured', { fix }) }, text('up_to_date'), [],
      [text('pull_store_misconfigured_line'), text('pull_store_misconfigured_detail_fix', { fix })]);
  });
  it.each([1, 3])('counts %i waiting sales', (pending) => check({ state: { ...idle, pending } }, waiting(sales(pending))));
  it('counts waiting till updates alone', () => check({ state: idle, registerState: { ...idle, pending: 2 } }, waiting(tills(2))));
  it('counts both waiting outboxes', () => check({ state: { ...idle, pending: 1 }, registerState: { ...idle, pending: 2 } },
    text('waiting_both', { sales: sales(1), updates: tills(2) })));
  it('shows up to date', () => check({ state: idle }, text('up_to_date')));
  const backendMissing = { since: 1 }, pluginName = 'Medusa POS';
  it('shows when the idle till last checked', () => check({ state: { ...idle, backendMissing } }, text('up_to_date'),
    [text('backend_missing_detail_last_checked', { pluginName: text('default_plugin_name') })]));
  it.each(['sales', 'till updates'])('shows a missing backend for %s when nothing is stuck', (kind) => {
    const busy = { ...idle, pending: 1, backendMissing };
    check({ state: kind === 'sales' ? busy : idle, registerState: kind === 'sales' ? undefined : busy, pluginName },
      kind === 'sales' ? joined(waiting(sales(1)), text('backend_missing')) : joined(waiting(tills(1)), text('till_updates_missing')),
      [text('backend_missing_detail', { pluginName })]);
  });
  const since = new Date(2026, 8, 30, 5, 12).getTime(), failed = new Date(2026, 8, 30, 2, 49).getTime();
  it.each([
    ['sales', failed, 'backend_missing_since'], ['sales', undefined, 'backend_missing_since_about'],
    ['till updates', failed, 'till_updates_missing_since'], ['till updates', undefined, 'till_updates_missing_since_about'],
  ] as const)('shows the stuck %s sentence with firstFailedAt %s', (kind, firstFailedAt, key) => {
    vi.useFakeTimers(); vi.setSystemTime(since);
    const stuck = { commandIds: ['a'], since, firstFailedAt, reason: 'status_503', orders: [{ commandId: 'a', since, firstFailedAt, reason: 'status_503' }] };
    const busy = { ...idle, pending: 1, stuck };
    check({ state: kind === 'sales' ? busy : idle, registerState: kind === 'sales' ? undefined : busy },
      joined(waiting(kind === 'sales' ? sales(1) : tills(1)), text(key, { time: shortTime(firstFailedAt ?? since, locale) })));
  });
  it.each([1, 2])('counts %i sales on the store awaiting payment recording', (count) => {
    const orders = Array.from({ length: count }, (_, index) => ({ commandId: `c${index}`, since, reason: 'payment_in_motion', pushed: {} }));
    check({ state: { ...idle, pending: count, stuck: { commandIds: orders.map((entry) => entry.commandId), since, reason: orders[0].reason, orders } } },
      joined(waiting(sales(count)), text(count === 1 ? 'pushed_one' : 'pushed_other', { count })));
  });
  it.each([1, 2])('counts %i sales needing a manager', (count) => {
    const orders = Array.from({ length: count }, (_, index) => ({ commandId: `c${index}`, since: 1, reason: 'needs_admin:session_closed' }));
    check({ state: { pending: count, sending: false, stuck: { commandIds: orders.map((entry) => entry.commandId), since: 1, reason: orders[0].reason, orders } } },
      joined(waiting(sales(count)), text(count === 1 ? 'needs_admin_one' : 'needs_admin_other', { count })));
  });
  it.each([1, 2])('counts %i refused sales with nothing waiting', (count) => check({ state: { ...idle, rejected: count } },
    text(count === 1 ? 'refused_one' : 'refused_other', { count }), [text('refused_detail')]));
  it('shows refused sales alongside other waiting sales', () => check({ state: { ...idle, pending: 1, rejected: 2 } },
    text('refused_waiting_other', { count: 2, waiting: text('count_waiting', { n: 1 }) }), [text('refused_detail')]));
  it('shows a refused sale alongside waiting till updates', () => check({ state: { ...idle, rejected: 1 }, registerState: { ...idle, pending: 2 } },
    text('refused_waiting_one', { count: 1, waiting: waiting(tills(2)) }), [text('refused_detail')]));
  it.each(['sales', 'till updates'])('shows a refused batch of %s', (kind) => {
    const busy = { ...idle, pending: 1, refused: { status: 413, reason: 'status_413' } };
    check({ state: kind === 'sales' ? busy : idle, registerState: kind === 'sales' ? undefined : busy },
      kind === 'sales' ? joined(waiting(sales(1)), text('sales_refused')) : joined(waiting(tills(1)), text('till_updates_refused')));
  });
  it('shows sending below the status line', () => check({ state: { pending: 2, sending: true } }, waiting(sales(2)), [text('sending')]));
  it('shows the retry countdown and both plugin names', () => {
    vi.useFakeTimers(); vi.setSystemTime(since);
    check({ state: { pending: 1, sending: false, lastRetryReason: 'store_version_unknown', nextAttemptAt: since + 5000 }, pluginName },
      waiting(sales(1)), [text('retrying_in', { seconds: 5 }), text('store_version_unknown', { pluginName })]);
  });
});
