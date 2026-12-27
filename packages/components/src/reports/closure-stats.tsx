import type { JSX } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { settledOf } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Text } from '../ui/text';
import { cashDifference } from './cash-difference';
import { WIDE_MIN_WIDTH, type ClosureRow, type OpenSessionRow } from './closure-rows';

export interface ClosureStatsProps {
  rows: readonly ClosureRow[];
  sessions: readonly OpenSessionRow[];
  currency: string;
  blind?: boolean;
  partial?: boolean;
  unknown?: boolean;
}

export function ClosureStats({ rows, sessions, currency, blind, partial, unknown }: ClosureStatsProps): JSX.Element | null {
  const t = useT();
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const formatMoney = useFormatMoney();
  if (blind) return null;
  const money = (amount: number) => formatMoney({ amount, currency }) ?? '';
  const signed = (amount: number) => `${amount < 0 ? '−' : '+'}${money(Math.abs(amount))}`;

  let withheld = false, missingOpening = false, missingSessionFloat = false;
  // Reports in another or an unknown currency: no figure of theirs is in the money cells, and each cell says so.
  let left = 0;
  let discrepancy = 0, expected = 0, counted = 0, opening = 0, sessionFloats = 0;
  const results = { short: 0, over: 0, exact: 0 };
  for (const row of rows) {
    if (row.closure.currencyMismatch) { left++; continue; }
    const figures = settledOf(row.closure);
    if (!figures) { withheld = true; continue; }
    const expectedCash = figures.expected.cash ?? 0, countedCash = figures.counted.cash ?? 0;
    const difference = cashDifference(figures);
    expected += expectedCash;
    counted += countedCash;
    discrepancy += difference;
    results[difference < 0 ? 'short' : difference > 0 ? 'over' : 'exact']++;
    if (row.openingFloatMinor === undefined) missingOpening = true;
    else opening += row.openingFloatMinor;
  }
  for (const session of sessions) {
    const amount = session.countedFloatMinor ?? session.expectedFloatMinor;
    if (amount === undefined) missingSessionFloat = true;
    else sessionFloats += amount;
  }

  const resultKey = { short: 'closures.result_short', over: 'closures.result_over', exact: 'closures.result_exact' } as const;
  const resultNote = Object.entries(results).filter(([, count]) => count > 0)
    .map(([kind, count]) => t(resultKey[kind as keyof typeof results], { count })).join(t('common.detail_separator'));
  const kept = rows.length - left, noneKept = left > 0 && kept === 0;
  const noteOf = (note: string) => left === 0 ? note
    : [note, t('closures.left_out', { count: left })].filter(Boolean).join(t('common.detail_separator'));
  const tone = !unknown && !partial && !withheld && (discrepancy < 0 ? 'text-destructive' : discrepancy > 0 && 'text-success');
  const cells = [
    ['discrepancy', t('closures.stat_discrepancy'), !withheld && discrepancy !== 0 ? signed(discrepancy) : '—', noteOf(withheld ? '' : resultNote)],
    ['sessions', t('closures.stat_sessions'), rows.length + sessions.length, partial ? t('closures.sessions_partial', { loaded: rows.length })
      : t('closures.sessions_open_closed', { open: sessions.length, closed: rows.length })],
    ['cash-at-open', t('closures.stat_cash_at_open'), withheld || noneKept || missingOpening || missingSessionFloat ? '—' : money(opening + sessionFloats), noteOf(t('closures.note_floats'))],
    ['cash-activity', t('closures.stat_cash_activity'), withheld || noneKept || missingOpening ? '—' : signed(expected - opening), noteOf(t('closures.note_cash_activity'))],
    ['cash-at-close', t('closures.stat_cash_at_close'), withheld || !kept ? '—' : money(counted),
      noteOf(kept ? t('closures.counts', { count: kept }) : noneKept ? '' : t('closures.nothing_closed'))],
  ] as const;

  return (
    <View className={cn('flex-row border-b border-border pb-3', !wide && 'flex-wrap')}>
      {cells.map(([id, label, value, note], index) => (
        <View key={id} className={cn('px-4 py-3', index === 0 && 'pl-0',
          wide ? 'flex-1' : index === 0 ? 'w-full' : 'w-1/2 border-t',
          (wide ? index < cells.length - 1 : index % 2 === 1) && 'border-r')}>
          <Text className="text-xs text-muted-foreground">{label}</Text>
          <Text testID={`closure-stat-${id}`} className={cn('tabular-nums',
            id === 'discrepancy' ? 'font-bold text-2xl' : 'font-semibold text-lg', id === 'discrepancy' && tone)}>
            {unknown ? '—' : value}
          </Text>
          <Text className="text-xs text-muted-foreground">{unknown ? '' : note}</Text>
        </View>
      ))}
    </View>
  );
}
