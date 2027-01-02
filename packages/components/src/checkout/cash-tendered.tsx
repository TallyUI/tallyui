import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';

import { useFormatMoney, useMoneyFormat, minorUnitDigits, moneyFromDecimalString, normalizeMoneyText, type Money } from '@tallyui/core';
import { quickTenderedAmounts } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { moneyInputText } from '../lib/money-input';
import { readAmount } from '../register/read-amount';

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
  const named = !!(format?.decimalSeparator || format?.thousandSeparator);
  const read = (text: string) => moneyFromDecimalString((named ? normalizeMoneyText(text, format) : readAmount(text, format)) ?? '', total.currency);
  /** Whole digits with the decimal sign just typed; without a named separator that sign is a point or a comma. */
  const isHalfTyped = (text: string) => (named
    ? text.endsWith(separator) && /^\d+$/.test(text.slice(0, -separator.length))
    : /^\d+[.,]$/.test(text));
  /** A typed comma that gives no amount ('1,000' may be a thousand): shown with a reason, and nothing is tendered (#3695). */
  const isRefused = (text: string) => !named && /^[\d.,]*$/.test(text) && /\d/.test(text) && text.includes(',') && !isHalfTyped(text) && !read(text);
  const refused = isRefused(text);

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
            onPress={() => {
              // A quick amount of 0 equals the refused text's 0, so the effect above would leave that text.
              if (refused) setText(decimal);
              handleChange(val);
            }}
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
        onChangeText={(next) => {
          const half = isHalfTyped(next);
          // '100.' keeps the amount its digits gave; behind a refused text that amount is 0, so the digits are read again.
          const parsed = half && !named ? (refused ? read(next.slice(0, -1)) : undefined) : read(next);
          const value = parsed ?? (isRefused(next) ? { amount: 0, currency: total.currency } : undefined);
          if (value || next === '' || half) setText(next);
          if (value && (parsed || !refused)) {
            lastTextAmount.current = value;
            handleChange(value);
          }
        }}
        keyboardType="decimal-pad"
        className="rounded-lg border border-border bg-card px-3 py-2 text-base text-foreground"
      />
      {refused && <Text role="alert" className="text-destructive">{t('movement_sheet.invalid_amount')}</Text>}
    </View>
  );
}
