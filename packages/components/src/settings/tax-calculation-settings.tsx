/**
 * Settings › Tax › Calculation: "Calculate tax based on", and read-only rows for the settings that live in WooCommerce.
 * Port of WCPOS v2 `packages/core/src/screens/main/settings/tax.tsx:139-183` and `option-lists.ts` `taxBasedOn`;
 * the labels are v2's English strings from core.json, read through the components catalogue. StoreSettings has no `calcTaxes`, so v2's "Enable taxes" row is left out.
 */
import { View } from 'react-native';
import type { woocommerceTax } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { usePointer } from '../scale/use-pointer';
import { Button } from '../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

type TaxBasedOn = woocommerceTax.TaxBasedOn;

export interface TaxCalculationSettingsProps {
  taxBasedOn: TaxBasedOn;
  onTaxBasedOnChange?: (value: TaxBasedOn) => void;
  pricesIncludeTax?: boolean;
  shippingTaxClass?: string;
  taxRoundAtSubtotal?: boolean;
  /** "Set in WooCommerce": a link when given, plain text otherwise. */
  onOpenStoreTaxSettings?: () => void;
  className?: string;
}

const OPTIONS: { value: TaxBasedOn; labelKey: string }[] = [
  { value: 'shipping', labelKey: 'tax_settings.option_shipping' },
  { value: 'billing', labelKey: 'tax_settings.option_billing' },
  { value: 'base', labelKey: 'tax_settings.option_base' },
];

/** The class name rule of @tallyui/pos `taxDerivation`, copied: pos keeps it private (`taxClassName` in tax/tax-derivation.ts). */
function classLabel(slug: string, t: ReturnType<typeof useT>): string {
  if (slug === '' || slug === 'standard') return t('tax_settings.standard');
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const yesNo = (value: boolean, t: ReturnType<typeof useT>) => (value ? t('tax_settings.yes') : t('tax_settings.no'));

/** A SettingsRow whose description, "Set in WooCommerce", is a link when `onOpen` is given. */
function LockedRow({ id, label, value, onOpen }: { id: string; label: string; value: string; onOpen?: () => void }) {
  const t = useT();
  // v2's DocsLink is text height (h-auto py-0); under a coarse pointer the link keeps a 44 px box.
  const coarse = usePointer() === 'coarse';
  return (
    <View testID={`settings-tax-locked-${id}`} className="flex-row items-center gap-3 px-4 py-3">
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-medium text-foreground">{label}</Text>
        {onOpen ? (
          <Button testID={`settings-tax-locked-${id}-link`} variant="link" size="sm" role="link" onPress={onOpen}
            className={cn('self-start px-0', coarse ? 'h-11' : 'h-auto py-0')}>
            <Text className="text-xs">{t('tax_settings.set_in_woocommerce')}</Text>
          </Button>
        ) : <Text className="text-xs text-muted-foreground">{t('tax_settings.set_in_woocommerce')}</Text>}
      </View>
      <Text testID={`settings-tax-locked-${id}-value`} className="text-sm text-foreground">{value}</Text>
    </View>
  );
}

export function TaxCalculationSettings({ taxBasedOn, onTaxBasedOnChange, pricesIncludeTax, shippingTaxClass,
  taxRoundAtSubtotal, onOpenStoreTaxSettings, className }: TaxCalculationSettingsProps) {
  const t = useT();
  const options = OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }));
  const value = options.find((option) => option.value === taxBasedOn);
  const disabled = !onTaxBasedOnChange;
  return (
    <SettingsGroup title={t('tax_settings.calculation')} className={className}>
      <SettingsRow
        label={t('tax_settings.calculate_based_on')}
        action={(
          <Select value={value} disabled={disabled}
            onValueChange={(option) => { if (option && option.value !== taxBasedOn) onTaxBasedOnChange?.(option.value as TaxBasedOn); }}>
            <SelectTrigger testID="settings-tax-based-on" accessibilityLabel={t('tax_settings.calculate_based_on')}
              className={cn('h-11 w-56 gap-2', disabled && 'opacity-50')}>
              <SelectValue placeholder={t('tax_settings.select_based_on')} className="shrink text-sm text-foreground" numberOfLines={1} />
              <Text className="text-xs text-muted-foreground">▼</Text>
            </SelectTrigger>
            <SelectContent className="w-56">
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value} label={option.label}
                  testID={`settings-tax-based-on-${option.value}`} className="min-h-11">
                  <Text className="text-sm">{option.label}</Text>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />
      {pricesIncludeTax === undefined ? null
        : <LockedRow id="prices_include_tax" label={t('tax_settings.prices_entered_with_tax')} value={yesNo(pricesIncludeTax, t)} onOpen={onOpenStoreTaxSettings} />}
      {shippingTaxClass === undefined ? null : (
        <LockedRow id="shipping_tax_class" label={t('tax_settings.shipping_tax_class')} onOpen={onOpenStoreTaxSettings}
          value={shippingTaxClass === 'inherit' ? t('tax_settings.based_on_cart_items') : classLabel(shippingTaxClass, t)} />
      )}
      {taxRoundAtSubtotal === undefined ? null
        : <LockedRow id="tax_round_at_subtotal" label={t('tax_settings.round_at_subtotal')} value={yesNo(taxRoundAtSubtotal, t)} onOpen={onOpenStoreTaxSettings} />}
    </SettingsGroup>
  );
}
