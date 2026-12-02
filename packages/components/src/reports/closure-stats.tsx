import type { JSX } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { settledOf } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Text } from '../ui/text';
import { cashDifference } from './cash-difference';
import type { ClosureRow, OpenSessionRow } from './closure-rows';

const WIDE_MIN_WIDTH = 768;

export interface ClosureStatsProps {
  rows: readonly ClosureRow[];
  sessions: readonly OpenSessionRow[];
  currency: string;
  blind?: boolean;
  partial?: boolean;
  unknown?: boolean;
}

export function ClosureStats({ rows, sessions, currency, blind, partial, unknown }: ClosureStatsProps): JSX.Element | null {
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const formatMoney = useFormatMoney();
  if (blind) return null;
  const money = (amount: number) => formatMoney({ amount, currency }) ?? '';
  const signed = (amount: number) => `${amount < 0 ? '−' : '+'}${money(Math.abs(amount))}`;

  let withheld = false, missingOpening = false, missingSessionFloat = false;
  let discrepancy = 0, expected = 0, counted = 0, opening = 0, sessionFloats = 0;
  const results = { short: 0, over: 0, exact: 0 };
  for (const row of rows) {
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

  const resultNote = Object.entries(results).filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`).join(' · ');
  const tone = !unknown && !partial && !withheld && (discrepancy < 0 ? 'text-destructive' : discrepancy > 0 && 'text-success');
  const cells = [
    ['discrepancy', 'Discrepancy', !withheld && discrepancy !== 0 ? signed(discrepancy) : '—', withheld ? '' : resultNote],
    ['sessions', 'Sessions', rows.length + sessions.length, partial ? `${rows.length} loaded · more to load`
      : `${sessions.length} open · ${rows.length} closed`],
    ['cash-at-open', 'Cash at open', withheld || missingOpening || missingSessionFloat ? '—' : money(opening + sessionFloats), 'floats'],
    ['cash-activity', 'Cash activity', withheld || missingOpening ? '—' : signed(expected - opening), 'sales − refunds ± movements'],
    ['cash-at-close', 'Cash at close', withheld || !rows.length ? '—' : money(counted),
      rows.length ? `${rows.length} ${rows.length === 1 ? 'count' : 'counts'}` : 'nothing closed yet'],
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
