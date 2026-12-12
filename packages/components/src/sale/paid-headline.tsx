import type { JSX } from 'react';
import { Text, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';

/** One counted payment in the sub-line: `title` and `amount` arrive formatted from the caller. */
export type PaidHeadlineTender = { key: string; title: string; amount: string };

/**
 * #1955 Q3: the headline once nothing is due. The change is the hero when there is any, else Paid in full; a split
 * tender (two or more counted payments) adds a sub-line listing them. Amounts are shown as given: no money formatting here.
 */
export function PaidHeadline({ change, tenders, className }: { change?: string; tenders?: readonly PaidHeadlineTender[]; className?: string }): JSX.Element {
  const t = useT();
  return <View testID="paid-headline" className={cn('items-center gap-1', className)}>
    {change !== undefined
      ? <Text testID="tender-change" className="text-4xl font-bold text-success">{t('pos_checkout.change_due', { amount: change })}</Text>
      : <Text testID="tender-paid-in-full" className="text-4xl font-bold text-foreground">{t('pos_checkout.paid_in_full')}</Text>}
    {tenders && tenders.length >= 2
      ? <Text testID="tender-paid-tenders" className="text-center text-sm text-muted-foreground">{tenders.map(({ title, amount }) => t('pos_checkout.paid_leg', { title, amount })).join(t('common.detail_separator'))}</Text>
      : null}
  </View>;
}
