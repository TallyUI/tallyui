import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { ORDER_NAME_MAX, useCurrencySymbol, useMoneyFormat } from '@tallyui/core';
import { useT } from '../i18n';
import { useShortcutBlock } from '../shell/shortcuts';
import { moneyInputText } from '../lib/money-input';
import { Label } from '../ui/label';
import { limitPrice } from './entry-limits';
import { parsePrice } from './price-form';
import { saleErrorText } from './sale-error-text';

const button = 'rounded-md border border-border px-3 py-2 min-h-11 items-center justify-center';
const input = 'min-w-0 rounded-md border border-border bg-background px-3 py-2 text-foreground';

export function LineRecordEditor({ line, currency, canEditPrice, skuMaxLength, onApply, onClose }: {
  line: { name: string; sku?: string; regularUnitPriceMinor?: number; custom?: boolean };
  currency: string;
  canEditPrice: boolean;
  /** The longest SKU the store accepts; a longer changed SKU is refused in the form. */
  skuMaxLength?: number;
  /** Returns a refusal to show in the form, or null once saved. */
  onApply: (patch: { name?: string; sku?: string; regularUnitPriceMinor?: number | null }) => string | null;
  onClose: () => void;
}) {
  useShortcutBlock(true);
  const t = useT();
  const format = useMoneyFormat();
  const currencySymbol = useCurrencySymbol();
  const title = t('common.edit_2', { name: line.name });
  const [name, setName] = useState(line.name);
  const [sku, setSku] = useState(line.sku ?? '');
  const [price, setPrice] = useState(() => line.regularUnitPriceMinor === undefined ? '' : moneyInputText(line.regularUnitPriceMinor, currency, format));
  const [error, setError] = useState<string | null>(null);

  function save() {
    const patch: Parameters<typeof onApply>[0] = {};
    if (name.trim() !== line.name.trim()) patch.name = name;
    if (sku.trim() !== (line.sku ?? '').trim()) patch.sku = sku;
    if (patch.name !== undefined && name.trim().length > ORDER_NAME_MAX) {
      return setError(t('pos_cart.name_too_long', { max: ORDER_NAME_MAX }));
    }
    if (patch.sku !== undefined && skuMaxLength !== undefined && sku.trim().length > skuMaxLength) {
      return setError(t('pos_cart.sku_too_long', { max: skuMaxLength }));
    }
    if (canEditPrice && !line.custom) {
      if (price.trim() === '') {
        if (line.regularUnitPriceMinor !== undefined) patch.regularUnitPriceMinor = null;
      } else {
        const parsed = limitPrice(parsePrice(price, currency, format), price, currency, line.regularUnitPriceMinor, format);
        if (typeof parsed === 'string') return setError(parsed);
        if (parsed !== line.regularUnitPriceMinor) patch.regularUnitPriceMinor = parsed;
      }
    }
    if (!Object.keys(patch).length) return onClose();
    const refused = onApply(patch);
    if (refused === null) onClose();
    else setError(refused);
  }
  return <View testID="line-record-editor" role="group" accessibilityLabel={title} className="gap-2 px-3 py-2">
    <Text className="font-semibold text-foreground">{title}</Text>
    <Label nativeID="line-record-name" className="font-normal text-muted-foreground">{t('common.name')}</Label>
    <FontTextInput accessibilityLabelledBy="line-record-name" accessibilityLabel={t('common.name')} value={name} onChangeText={setName} className={input} />
    <Label nativeID="line-record-sku" className="font-normal text-muted-foreground">{t('common.sku')}</Label>
    <FontTextInput accessibilityLabelledBy="line-record-sku" accessibilityLabel={t('common.sku')} value={sku} onChangeText={setSku} className={input} />
    {canEditPrice && !line.custom && <>
      <Label nativeID="line-record-price" className="font-normal text-muted-foreground">{t('common.regular_price')}</Label>
      <View className="flex-row items-center rounded-md border border-border bg-background">
        <Text className="pl-3 text-muted-foreground">{currencySymbol(currency)}</Text>
        <FontTextInput accessibilityLabelledBy="line-record-price" accessibilityLabel={t('common.regular_price')} value={price} onChangeText={setPrice}
          inputMode="decimal" className="min-w-0 flex-1 px-3 py-2 text-foreground" />
      </View>
    </>}
    {error ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
    <View className="flex-row gap-2">
      <Pressable accessibilityRole="button" onPress={save} className={`${button} bg-primary`}>
        <Text className="font-semibold text-primary-foreground">{t('common.save')}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onClose} className={`${button} bg-card`}>
        <Text className="text-foreground">{t('common.cancel')}</Text></Pressable>
    </View>
  </View>;
}
