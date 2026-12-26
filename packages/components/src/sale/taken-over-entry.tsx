import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { TakenOverSession } from '@tallyui/pos';
import { useT } from '../i18n';

/** OrdersList's cards for the sessions another till took over (#3302), one per entry, in the order given. */
export function TakenOverEntries({ entries, registerName, onHandled, formatDate }: {
  entries: readonly TakenOverSession[];
  registerName?: (registerId: string) => string | undefined;
  onHandled?: (entry: TakenOverSession) => Promise<void>;
  formatDate: (iso: string) => string;
}) {
  const t = useT();
  const formatMoney = useFormatMoney();
  /** Each entry's Mark as handled: in flight, or the last press failed. */
  const marking = useRef(new Set<string>());
  const [marks, setMarks] = useState(new Map<string, 'busy' | 'failed'>());
  const setMark = (id: string, state?: 'busy' | 'failed') => setMarks((current) => {
    const next = new Map(current);
    if (state) next.set(id, state); else next.delete(id);
    return next;
  });
  async function markHandled(entry: TakenOverSession) {
    if (!onHandled || marking.current.has(entry.sessionId)) return;
    marking.current.add(entry.sessionId);
    setMark(entry.sessionId, 'busy');
    try {
      await onHandled(entry);
      setMark(entry.sessionId);
    } catch {
      setMark(entry.sessionId, 'failed');
    } finally {
      marking.current.delete(entry.sessionId);
    }
  }
  return <>{entries.map((entry) => {
    const { sessionId, takenOverAt, deviceName, count, totals, markable, handled } = entry;
    const register = registerName?.(entry.registerId)?.trim();
    const title = register ? t('orders.taken_over_title', { register }) : t('orders.taken_over_title_unnamed');
    const date = takenOverAt === undefined ? undefined : formatDate(takenOverAt);
    const byLine = deviceName && date ? t('orders.taken_over_by_at', { device: deviceName, date })
      : deviceName ? t('orders.taken_over_by', { device: deviceName }) : date ? t('orders.taken_over_at', { date }) : undefined;
    const kept = count - markable.length;
    const state = marks.get(sessionId);
    const canMark = onHandled !== undefined && markable.length > 0;
    return <View key={sessionId} testID={`taken-over-${sessionId}`} className="gap-1 rounded-md border border-border bg-card p-3">
      <Text className="text-foreground">{title}</Text>
      {byLine ? <Text className="text-muted-foreground">{byLine}</Text> : null}
      {totals.map((row) => <Text key={row.currency} className="text-foreground">
        {t('orders.taken_over_sales', { count: row.count, amount: formatMoney({ amount: row.totalMinor, currency: row.currency }) })}</Text>)}
      {handled?.map((row) => <Text key={row.currency} className="text-muted-foreground">
        {t('orders.taken_over_handled', { count: row.count, amount: formatMoney({ amount: row.totalMinor, currency: row.currency }) })}</Text>)}
      {kept > 0 ? <Text className="text-muted-foreground">{t('orders.taken_over_kept', { count: kept })}</Text> : null}
      {canMark ? <Pressable accessibilityRole="button" accessibilityLabel={t('orders.taken_over_mark_label', { title })}
        testID={`taken-over-${sessionId}-handled`} disabled={state === 'busy'} onPress={() => { void markHandled(entry); }}
        className="rounded-md border border-border px-4 py-2">
        <Text className="text-center font-semibold text-foreground">{t('orders.taken_over_mark')}</Text>
      </Pressable> : null}
      {canMark && state === 'failed' ? <Text accessibilityRole="alert" testID={`taken-over-${sessionId}-error`} className="text-destructive">{t('orders.taken_over_error')}</Text> : null}
    </View>;
  })}</>;
}
