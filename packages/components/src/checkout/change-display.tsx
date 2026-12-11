import { Text, View, type ViewProps } from 'react-native';

import { useFormatMoney, type Money } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';

export interface ChangeDisplayProps extends Omit<ViewProps, 'children'> {
  change: Money;
  locale?: string;
  className?: string;
}

export function ChangeDisplay({ change, locale, className, ...viewProps }: ChangeDisplayProps) {
  const t = useT();
  const formatMoney = useFormatMoney();
  return (
    <View className={cn('items-center gap-1 rounded-xl bg-muted p-4', className)} {...viewProps}>
      <Text className="text-sm text-muted-foreground">{t('change_display.label')}</Text>
      <Text className="text-3xl font-bold text-success">{formatMoney(change, locale) ?? '—'}</Text>
    </View>
  );
}
