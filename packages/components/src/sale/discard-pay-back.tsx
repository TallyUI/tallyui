import { useState, type JSX } from 'react';
import { Pressable, Text } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { payBackDescriptor, type useSale } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { saleErrorText } from './sale-error-text';

type Sale = ReturnType<typeof useSale>;

export function DiscardPayBack({ sale, testID }: { sale: Sale; testID: string }): JSX.Element | null {
  const t = useT(), formatMoney = useFormatMoney();
  const [open, setOpen] = useState(false);
  const preview = sale.discardPayBack();
  if (!preview) return null;
  if ('refusal' in preview && preview.refusal === sale.enteredPayment?.sentence) return null;
  if ('refusal' in preview) return <Text testID={`${testID}-refused`} className="text-destructive">{saleErrorText(t, preview.refusal)}</Text>;
  const money = (amount: number) => formatMoney({ amount, currency: sale.order.currency }) ?? '';
  const total = money(preview.totalMinor), label = t('pos_checkout.discard_pay_back', { total });
  const description = preview.cuts.map((cut) => {
    const amount = money(cut.minor);
    if (cut.kind === 'cash_returned') return t('pos_checkout.discard_pay_back_cash', { amount });
    const leg = sale.order.payments.find((payment) => payment.id === cut.paymentId)!;
    const title = payBackDescriptor(sale.paymentMethods, leg)?.title?.trim();
    if (cut.atProvider) return t('pos_checkout.discard_pay_back_provider', { amount, method: title || leg.methodId || leg.method });
    const method = title || t('pos_checkout.pay_back_method_fallback');
    return t('pos_checkout.discard_pay_back_terminal', { amount, method });
  }).join('\n');
  return <>
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} disabled={sale.saving} onPress={() => setOpen(true)}
      className={cn('rounded-md bg-destructive px-4 py-3', sale.saving && 'opacity-50')}>
      <Text className="text-center font-semibold text-destructive-foreground">{label}</Text>
    </Pressable>
    <ConfirmDialog open={open} onOpenChange={setOpen} testID={`${testID}-dialog`} tone="destructive"
      title={t('pos_checkout.discard_pay_back_question')} description={description}
      confirmLabel={t('pos_checkout.discard_pay_back_confirm', { total })} onConfirm={() => void sale.discardAndPayBack()} />
  </>;
}
