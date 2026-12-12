import { View } from 'react-native';
import type { HandoverSlipData } from '@tallyui/pos';

import { useFormatMoney } from '@tallyui/core';
import { useT } from '../i18n';
import { Text } from '../ui/text';
import { tenderText } from './register-count';

export interface HandoverSlipProps {
  /** `handoverSlip(...)`'s result; `document` is not read here (it is what prints). */
  slip: Omit<HandoverSlipData, 'document'>;
  /** ISO 4217 code, for the expected figures. */
  currency: string;
}

/**
 * The hand-over slip on screen: what a closing cashier hands the next one (v2's "Hand-over slip", the open session's
 * X report naming the cashier; WCPOS v2 monorepo `main` 51e7c4351 `switch-confirm.tsx` and `use-session-report.ts`).
 * No dialog: the host places it, for example in a print preview. No expected figures while blind.
 */
export function HandoverSlip({ slip, currency }: HandoverSlipProps) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const register = [slip.registerName, slip.openedAtTime && t('handover_slip.open_since', { time: slip.openedAtTime }), slip.openedByName]
    .filter(Boolean)
    .join(t('common.detail_separator'));
  return (
    <View testID="handover-slip" className="gap-2">
      <Text testID="handover-slip-title" className="text-lg font-semibold">{t('handover_slip.title')}</Text>
      <Text testID="handover-slip-register" className="text-muted-foreground">{register}</Text>
      <Text testID="handover-slip-cashier">{t('handover_slip.handed_over_by', { name: slip.cashierName })}</Text>
      <Text testID="handover-slip-sales">{t('handover_slip.sales', { count: slip.salesCount })}</Text>
      {Object.entries(slip.expected ?? {}).map(([method, amount]) => (
        <Text key={method} testID={`handover-slip-expected-${method}`} className="tabular-nums">
          {t('handover_slip.expected_tender', { tender: tenderText(method, t), amount: formatMoney({ amount, currency }) })}
        </Text>
      ))}
      {slip.unsentSales > 0 && (
        <Text testID="handover-slip-unsent-sales">{t('switch_confirm.unsent_sales', { count: slip.unsentSales })}</Text>
      )}
      {slip.unsentTillUpdates > 0 && (
        <Text testID="handover-slip-unsent-till-updates">
          {t('switch_confirm.unsent_till_updates', { count: slip.unsentTillUpdates })}
        </Text>
      )}
    </View>
  );
}
