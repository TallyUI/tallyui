import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';

import { useFormatMoney, useMoneyFormat, minorUnitDigits, moneyFromDecimalString, normalizeMoneyText, type Money } from '@tallyui/core';
import { quickTenderedAmounts } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { moneyInputText } from '../lib/money-input';

export interface CashTenderedProps extends Omit<ViewProps, 'children'> {
  total: Money;
  defaultAmount?: Money;
  amount?: Money;
  onChangeAmount?: (amount: Money) => void;
  quickAmounts?: Money[];
  locale?: string;
  className?: string;
}

/** Quick-cash round-ups in major units: WCPOS v2 tender-figures.ts:25 QUICK_TENDER_STEPS. */
export const QUICK_CASH_STEPS = [5, 10, 50] as const;

function defaultQuickAmounts(total: Money): Money[] {
  const unit = 10 ** minorUnitDigits(total.currency);
  return quickTenderedAmounts(total.amount, QUICK_CASH_STEPS.map((step) => step * unit)).map((amount) => ({ amount, currency: total.currency }));
}

export function CashTendered({
  total,
  defaultAmount,
  amount: controlledAmount,
  onChangeAmount,
  quickAmounts,
  locale,
  className,
  ...viewProps
}: CashTenderedProps) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const [internalAmount, setInternalAmount] = useState(defaultAmount ?? total);
  const amount = controlledAmount ?? internalAmount;
  const buttons = quickAmounts ?? defaultQuickAmounts(total);
  const decimal = moneyInputText(amount.amount, amount.currency, format);
  const separator = format?.decimalSeparator || '.';
  const [text, setText] = useState(decimal);
  const lastTextAmount = useRef(amount);

  useEffect(() => {
    if (amount.amount !== lastTextAmount.current.amount || amount.currency !== lastTextAmount.current.currency) {
      setText(decimal);
      lastTextAmount.current = amount;
    }
  }, [amount, decimal]);

  const handleChange = (value: Money) => {
    if (controlledAmount === undefined) setInternalAmount(value);
    onChangeAmount?.(value);
  };

  return (
    <View className={cn('gap-3', className)} {...viewProps}>
      <Text className="text-sm font-semibold text-foreground">{t('cash_tendered.label')}</Text>
      <View className="flex-row flex-wrap gap-2">
        {buttons.map((val) => (
          <Pressable
            key={`${val.currency}:${val.amount}`}
            onPress={() => handleChange(val)}
            className={cn(
              'rounded-lg border px-4 py-2',
              amount.amount === val.amount && amount.currency === val.currency ? 'border-primary bg-primary' : 'border-input bg-card',
            )}
          >
            <Text
              className={cn(
                'text-sm font-semibold',
                amount.amount === val.amount && amount.currency === val.currency ? 'text-primary-foreground' : 'text-foreground',
              )}
            >
              {formatMoney(val, locale) ?? '—'}
            </Text>
          </Pressable>
        ))}
      </View>
      <FontTextInput
        accessibilityLabel={t('cash_tendered.label')}
        value={text}
        onChangeText={(text) => {
          const parsed = moneyFromDecimalString(normalizeMoneyText(text, format), total.currency);
          if (parsed) {
            setText(text);
            lastTextAmount.current = parsed;
            handleChange(parsed);
          } else if (text === '' || (text.endsWith(separator) && /^\d+$/.test(text.slice(0, -separator.length)))) {
            setText(text);
          }
        }}
        keyboardType="decimal-pad"
        className="rounded-lg border border-border bg-card px-3 py-2 text-base text-foreground"
      />
    </View>
  );
}
