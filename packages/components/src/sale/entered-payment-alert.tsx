import { Pressable, Text, View } from 'react-native';
import type { useSale } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { saleErrorText } from './sale-error-text';

export function EnteredPaymentAlert({ sale }: { sale: ReturnType<typeof useSale> }) {
  const t = useT();
  if (!sale.enteredPayment || sale.stage.kind === 'receipt') return null;
  const button = cn('rounded-md border border-border bg-card px-4 py-2 min-h-11 justify-center', sale.saving && 'opacity-50');
  return <View testID="cart-entered-payment" className="gap-2">
    <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, sale.enteredPayment.sentence)}</Text>
    <View className="flex-row flex-wrap gap-2">
      <Pressable accessibilityRole="button" testID="cart-entered-payment-taken" className={button}
        disabled={sale.saving} onPress={() => sale.settleEnteredPayment(true)}>
        <Text className="text-foreground">{t('pos_cart.entered_payment_taken')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" testID="cart-entered-payment-not-taken" className={button}
        disabled={sale.saving} onPress={() => sale.settleEnteredPayment(false)}>
        <Text className="text-foreground">{t('pos_cart.entered_payment_not_taken')}</Text>
      </Pressable>
    </View>
  </View>;
}
