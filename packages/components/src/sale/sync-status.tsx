import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Text, View } from 'react-native';
import type { SyncNotice } from '@tallyui/core';
import type { OutboxState } from '@tallyui/pos';
import { needsAdminReasonOf } from '@tallyui/pos';
import { useT } from '../i18n';
import { shortTime } from './since-text';

/**
 * What the cashier reads when the product pull stops, keyed by the notice's code; the code itself is never shown.
 * Every detail starts "You can keep selling." `software`, `minVersion` and `fix` come from the notice, so the
 * component never names a backend or a version itself.
 */
const PULL_NOTICE_TEXT: Record<string, { line: string; detail: string }> = {
  unauthorized: { line: 'sync_status.pull_unauthorized_line', detail: 'sync_status.pull_unauthorized_detail' },
  forbidden: { line: 'sync_status.pull_forbidden_line', detail: 'sync_status.pull_forbidden_detail' },
  till_update_required: { line: 'sync_status.pull_till_update_required_line', detail: 'sync_status.pull_till_update_required_detail' },
  unsupported_store: { line: 'sync_status.pull_unsupported_store_line', detail: 'sync_status.pull_unsupported_store_detail' },
  missing_plugin: { line: 'sync_status.pull_missing_plugin_line', detail: 'sync_status.pull_missing_plugin_detail' },
  store_misconfigured: { line: 'sync_status.pull_store_misconfigured_line', detail: 'sync_status.pull_store_misconfigured_detail' },
};
const PULL_NOTICE_FALLBACK = { line: 'sync_status.pull_fallback_line', detail: 'sync_status.pull_fallback_detail' };

// iOS has no live region (accessibilityLiveRegion is Android-only), so there each text is announced when it changes: never on
// the first mount, nor on a re-render with the same text. Texts that change in the same render go in ONE call, joined by a space.
function useAnnounceOnIos(...texts: (string | undefined)[]) {
  const announced = useRef(texts);
  useEffect(() => {
    const changed = texts.filter((text, index) => text && text !== announced.current[index]);
    announced.current = texts;
    if (changed.length > 0 && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(changed.join(' '));
  }, texts);
}
/**
 * True when `SyncStatus` with these props would show only "Sales are up to date.": no pull notice, nothing waiting,
 * no refused sales and no missing backend. An app can hide the status line then.
 */
export function syncStatusQuiet({ state, registerState, pullNotice }:
  { state: OutboxState; registerState?: OutboxState; pullNotice?: SyncNotice }): boolean {
  return !pullNotice && state.pending === 0 && (registerState?.pending ?? 0) === 0 && !state.rejected
    && !(state.backendMissing ?? registerState?.backendMissing);
}

/**
 * `pluginName` names the store's plugin in the detail, as its owners know it; `registerState` counts till updates.
 * `pullNotice` (a stopped product pull) shows as its own line and detail, above the outbox line.
 */
export function SyncStatus({ state, registerState, pluginName, pullNotice }:
  { state: OutboxState; registerState?: OutboxState; pluginName?: string; pullNotice?: SyncNotice }) {
  const t = useT();
  const plugin = pluginName ?? t('sync_status.default_plugin_name');
  const updates = registerState?.pending ?? 0;
  // The outbox whose sending and retrying text is shown (and whose countdown ticks): the register's when only till updates wait.
  const outbox = state.pending === 0 && registerState?.pending ? registerState : state;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!outbox.nextAttemptAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [outbox.nextAttemptAt]);
  const seconds = Math.max(0, Math.ceil(((outbox.nextAttemptAt ?? now) - now) / 1000));
  const sales = t('sync_status.sales_count', { count: state.pending });
  const tills = t('sync_status.till_updates_count', { count: updates });
  const label = state.pending > 0 && updates > 0 ? t('sync_status.waiting_both', { sales, updates: tills })
    : state.pending > 0 || updates > 0 ? t('sync_status.waiting', { what: state.pending > 0 ? sales : tills }) : '';
  const { stuck } = state;
  const needsAdmin = stuck?.orders.filter((entry) => needsAdminReasonOf(entry.reason) !== undefined).length ?? 0;
  const backendMissing = state.backendMissing ?? registerState?.backendMissing;
  const tillStuck = registerState?.stuck;
  const backendMissingText = state.pending === 0 && updates > 0
    ? !tillStuck ? t('sync_status.till_updates_missing') : tillStuck.firstFailedAt === undefined
      ? t('sync_status.till_updates_missing_since_about', { time: shortTime(tillStuck.since) })
      : t('sync_status.till_updates_missing_since', { time: shortTime(tillStuck.firstFailedAt) })
    : !stuck ? t('sync_status.backend_missing') : stuck.firstFailedAt === undefined
      ? t('sync_status.backend_missing_since_about', { time: shortTime(stuck.since) })
      : t('sync_status.backend_missing_since', { time: shortTime(stuck.firstFailedAt) });
  const upToDate = state.pending === 0 && updates === 0;
  // The sentence shows with the store missing, or once the waiting sales (with none waiting, the till updates) are stuck, then as
  // its "since" variant, unless a parked sale needs a manager; no reason code is shown.
  // A refused batch from the outbox shown (the sales', whenever a sale waits) replaces that sentence: it is the store's latest
  // answer, and sending waits for that outbox's next command or start.
  const sentence = outbox.refused ? t(outbox === state ? 'sync_status.sales_refused' : 'sync_status.till_updates_refused')
    : outbox === state && needsAdmin > 0 ? t('sync_status.needs_admin', { count: needsAdmin })
    : backendMissing || (state.pending === 0 && updates > 0 ? tillStuck : stuck) ? backendMissingText : '';
  // The live region holds only the substance (counts and the sentence), so it is announced when that changes and never as sending
  // or retrying flips or the countdown ticks: those are a short line of their own below it, outside any live region.
  // Refused sales are never up to date, and their line outranks the sentences and sending or retrying. It keeps what else waits:
  // "5 waiting to sync" for sales alone, else the label, which names the till updates (and the sales, if any).
  const refused = !state.rejected ? '' : upToDate ? t('sync_status.refused', { count: state.rejected })
    : t('sync_status.refused_waiting', { count: state.rejected, waiting: updates ? label : t('sync_status.count_waiting', { n: state.pending }) });
  const spoken = refused || (upToDate ? t('sync_status.up_to_date') : sentence ? t('sync_status.line_with_sentence', { label, sentence }) : label);
  const doing = refused || upToDate || backendMissing || outbox.refused ? '' : outbox.sending ? t('sync_status.sending')
    : outbox.lastRetryReason ? t('sync_status.retrying_in', { seconds }) : '';
  const text = pullNotice
    && (Object.hasOwn(PULL_NOTICE_TEXT, pullNotice.code) ? PULL_NOTICE_TEXT[pullNotice.code] : PULL_NOTICE_FALLBACK);
  const notice = pullNotice && text && {
    line: t(text.line, { pluginName: plugin }),
    detail: pullNotice.code === 'unsupported_store' && pullNotice.software && pullNotice.minVersion
      ? t('sync_status.pull_unsupported_store_detail_version', { software: pullNotice.software, minVersion: pullNotice.minVersion })
      : pullNotice.code === 'store_misconfigured' && pullNotice.fix ? t('sync_status.pull_store_misconfigured_detail_fix', { fix: pullNotice.fix })
      : t(text.detail, { pluginName: plugin }),
  };
  useAnnounceOnIos(notice?.line, spoken);
  // Both notices name the missing plugin: both lines show, and the pull notice's detail once, below them, in place of the outbox's.
  const oneDetail = pullNotice?.code === 'missing_plugin' && !!backendMissing;
  // The notice lines carry no accessibility label, so a screen reader reads their text; the outbox line's label is its spoken text.
  // The notice line and the outbox line are polite live regions (react-native-web renders accessibilityLiveRegion as aria-live);
  // the details are not: each line says what changed, and its detail is there to read.
  return <View>{notice ? <>
    <Text accessibilityLiveRegion="polite" className="px-4 py-2 text-xs text-muted-foreground">{notice.line}</Text>
    {oneDetail ? null : <Text className="px-4 pb-2 text-xs text-muted-foreground">{notice.detail}</Text>}
  </> : null}<Text accessibilityLabel={spoken} accessibilityLiveRegion="polite" className="px-4 py-2 text-xs text-muted-foreground">{spoken}</Text>
  {doing ? <Text className="px-4 pb-2 text-xs text-muted-foreground">{doing}</Text> : null}
  {doing && outbox.lastRetryReason === 'store_version_unknown'
    ? <Text className="px-4 pb-2 text-xs text-muted-foreground">{t('sync_status.store_version_unknown', { pluginName: plugin })}</Text> : null}
  {refused ? <Text className="px-4 pb-2 text-xs text-muted-foreground">{t('sync_status.refused_detail')}</Text> : null}
  {oneDetail && notice ? <Text className="px-4 pb-2 text-xs text-muted-foreground">{notice.detail}</Text>
    : backendMissing ? <Text className="px-4 pb-2 text-xs text-muted-foreground">
    {t(upToDate ? 'sync_status.backend_missing_detail_last_checked' : 'sync_status.backend_missing_detail', { pluginName: plugin })}</Text> : null}</View>;
}
