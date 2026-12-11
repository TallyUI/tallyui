import type { ReactNode } from 'react';
import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { useT } from '../i18n';

export interface TransactionSummary {
  method: string;
  count: number;
  total: number;
}

export interface RegisterSummaryProps extends Omit<ViewProps, 'children'> {
  expectedCash: number;
  actualCash: number;
  transactions: TransactionSummary[];
  headerSlot?: ReactNode;
  footerSlot?: ReactNode;
  className?: string;
}

export function RegisterSummary({
  expectedCash,
  actualCash,
  transactions,
  headerSlot,
  footerSlot,
  className,
  ...viewProps
}: RegisterSummaryProps) {
  const t = useT();
  const discrepancy = actualCash - expectedCash;

  return (
    <View className={cn('gap-4 rounded-lg border border-border bg-card p-4', className)} {...viewProps}>
      {headerSlot}

      <View className="gap-2">
        <Text className="text-xs font-semibold text-muted-foreground">{t('register_summary.cash_drawer')}</Text>
        <View className="flex-row justify-between">
          <Text className="text-sm text-foreground">{t('register_summary.expected')}</Text>
          <Text className="text-sm text-foreground">{expectedCash.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between">
          <Text className="text-sm text-foreground">{t('register_summary.actual')}</Text>
          <Text className="text-sm text-foreground">{actualCash.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between border-t border-border pt-1">
          <Text className="text-sm font-semibold text-foreground">{t('register_summary.discrepancy')}</Text>
          <Text className={cn('text-sm font-semibold', discrepancy === 0 ? 'text-success' : 'text-destructive')}>
            {discrepancy >= 0 ? '' : '-'}{Math.abs(discrepancy).toFixed(2)}
          </Text>
        </View>
      </View>

      {transactions.length > 0 && (
        <View className="gap-2">
          <Text className="text-xs font-semibold text-muted-foreground">{t('register_summary.transactions')}</Text>
          {transactions.map((row) => (
            <View key={row.method} className="flex-row items-center justify-between">
              <View className="gap-0.5">
                <Text className="text-sm text-foreground">{row.method}</Text>
                <Text className="text-xs text-muted-foreground">{t('register_summary.transaction_count', { count: row.count })}</Text>
              </View>
              <Text className="text-sm font-semibold text-foreground">{row.total.toFixed(2)}</Text>
            </View>
          ))}
        </View>
      )}

      {footerSlot}
    </View>
  );
}
