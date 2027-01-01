import { useState, type JSX } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { useFormatMoney, useMoneyFormat, minorUnitDigits, moneyFromDecimalString, normalizeMoneyText, type MoneyFormat } from '@tallyui/core';
import { useT } from '../i18n';
import { useShortcutBlock } from '../shell/shortcuts';
import { limitPrice } from './entry-limits';
import { saleErrorText } from './sale-error-text';

/** The cashier's entry as integer minor units of `currency` (0 allowed), or the inline error to show. */
export function parsePrice(text: string, currency: string, format?: MoneyFormat): number | string {
  const raw = normalizeMoneyText(text, format).trim();
  const trimmed = !format?.decimalSeparator && !format?.thousandSeparator && raw.split(',').length === 2 ? raw.replace(',', '.') : raw;
  if (!trimmed) return 'Enter a price.';
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return 'Enter a number.';
  if (Number(trimmed) < 0) return 'Enter a price of 0 or more.';
  const digits = minorUnitDigits(currency);
  if ((trimmed.split('.')[1]?.length ?? 0) > digits) return digits ? `Use at most ${digits} decimal places.` : 'Use a whole amount.';
  return moneyFromDecimalString(trimmed, currency)?.amount ?? 'Enter a number.';
}

const button = 'rounded-md border border-border px-3 py-2 min-h-11 items-center justify-center';
/** v2's price keypad draws up to eight quick keys, smallest first (WCPOS `components/src/price-keypad/quick-keys.ts`). */
const QUICK_KEYS = 8;

/** `currentMinor` less `percent` (to two places), half up at the minor unit, as v2's `draftPrice` rounds. */
export const lessPercent = (currentMinor: number, percent: number) =>
  Math.round(currentMinor * (10000 - Math.round(percent * 100)) / 10000);

/** Draw up to eight distinct percentages (0 < n ≤ 100), smallest first. */
export const quickKeys = (list: readonly number[] = []) =>
  [...new Set(list.filter((n) => Number.isFinite(n) && n > 0 && n <= 100))].sort((a, b) => a - b).slice(0, QUICK_KEYS);

// The compact panel clips focus rings drawn outside the keys.
const insetFocus = 'web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring';

/** v2's quick-discount key row; `percent` is the lit key. Shared by PriceForm and LinePopover. */
export function QuickDiscountKeys({ keys, percent, onPress, flush, sheet }: {
  keys: readonly number[]; percent?: number; onPress: (key: number) => void;
  /** Keys sit edge to edge, each 48 px tall, under one hairline (LinePopover's compact price panel). */
  flush?: boolean;
  sheet?: boolean;
}) {
  const t = useT();
  const cell = sheet ? 'min-h-11 flex-1 items-center justify-center rounded-lg border'
    : flush ? `h-12 flex-1 items-center justify-center px-0 ${insetFocus}` : 'min-h-11 flex-1 items-center justify-center rounded-md px-3 py-2';
  const buttons = keys.map((key) => <Pressable key={key} testID={`price-discount-${key}`} accessibilityRole="button"
      accessibilityLabel={t('pos_cart.discount_percent', { percent: key })} accessibilityState={{ selected: key === percent }}
      // v2 Chip: a toggle button is aria-pressed on web (aria-selected is not allowed on role button); accessibilityState.selected is the native announcement.
      aria-pressed={key === percent} onPress={() => onPress(key)}
      className={sheet ? `${cell} ${key === percent ? 'bg-selected border-selected' : 'bg-transparent border-border'}`
        : `${cell} ${key === percent ? 'bg-primary web:hover:bg-primary active:bg-primary' : 'web:hover:bg-accent active:bg-accent'}`}>
      <Text className={`text-sm font-semibold ${key === percent ? (sheet ? 'text-foreground' : 'text-primary-foreground') : 'text-primary'}`}>{`−${key}%`}</Text>
    </Pressable>);
  if (keys.length <= 4) return <View testID="price-quick-discounts" className={sheet ? 'flex-row gap-2' : flush ? 'flex-row border-b border-border' : 'flex-row border-y border-border py-1'}>
    {buttons}
  </View>;
  const rows = [];
  for (let i = 0; i < keys.length; i += 3) {
    rows.push(<View key={keys[i]} className={sheet ? 'flex-row gap-2' : flush && i + 3 < keys.length ? 'flex-row border-b border-border' : 'flex-row'}>
      {buttons.slice(i, i + 3)}
    </View>);
  }
  return <View testID="price-quick-discounts" className={sheet ? 'gap-2' : flush ? 'border-b border-border' : 'border-y border-border py-1'}>
    {rows}
  </View>;
}

/** `onApply` returns a refusal to show inline, or null once applied. */
export function PriceForm({ lineName, currency, currentMinor, onApply, onClose, quickDiscounts = [] }: {
  lineName: string; currency: string; currentMinor: number;
  onApply: (amountMinor: number, reason?: string) => string | null; onClose: () => void;
  /** v2's price keypad draws up to eight distinct percentages off the current price (0 < n ≤ 100), smallest first. */
  quickDiscounts?: readonly number[];
}): JSX.Element {
  const t = useT();
  useShortcutBlock(true); // #1545 ruling (a): an inline form silences chords while open (it is mounted only while open)
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The lit key (v2's reducer): pressing it again puts the current price back; typing starts over.
  const [percent, setPercent] = useState<number | undefined>();
  const keys = quickKeys(quickDiscounts);
  const title = t('pos_cart.price_for', { name: lineName });
  const current = formatMoney({ amount: currentMinor, currency });
  const draft = percent === undefined ? undefined : lessPercent(currentMinor, percent);
  function apply() {
    const parsed = draft ?? limitPrice(parsePrice(text, currency, format), text, currency, currentMinor, format);
    const refused = typeof parsed === 'string' ? parsed : onApply(parsed, reason.trim() || undefined);
    setError(refused);
    if (refused === null) onClose();
  }
  return <View testID="price-form" role="group" accessibilityLabel={title} className="gap-2 px-3 py-2">
    <Text className="font-semibold text-foreground">{title}</Text>
    {draft === undefined ? <Text className="text-muted-foreground">{current}</Text>
      : <Text testID="price-quick-draft" className="text-muted-foreground">
        {`${current} −${percent}% → ${formatMoney({ amount: draft, currency })}`}</Text>}
    {keys.length ? <QuickDiscountKeys keys={keys} percent={percent}
      onPress={(key) => { setPercent(key === percent ? undefined : key); setText(''); setError(null); }} /> : null}
    <FontTextInput testID="price-input" accessibilityLabel={t('pos_cart.price_value')} value={text}
      onChangeText={(next) => { setText(next); setPercent(undefined); }}
      onSubmitEditing={apply} inputMode="decimal" placeholder={currency}
      className="min-w-0 rounded-md border border-border bg-background px-3 py-2 text-foreground" />
    <FontTextInput testID="price-reason" accessibilityLabel={t('pos_cart.reason_optional')} placeholder={t('pos_cart.reason_optional')}
      value={reason} onChangeText={setReason}
      className="min-w-0 rounded-md border border-border bg-background px-3 py-2 text-foreground" />
    {error ? <Text testID="price-error" accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
    <View className="flex-row gap-2">
      <Pressable testID="price-apply" accessibilityRole="button" onPress={apply} className={`${button} bg-primary`}>
        <Text className="font-semibold text-primary-foreground">{t('common.apply')}</Text></Pressable>
      <Pressable testID="price-cancel" accessibilityRole="button" onPress={onClose} className={`${button} bg-card`}>
        <Text className="text-foreground">{t('common.cancel')}</Text></Pressable>
    </View>
  </View>;
}
