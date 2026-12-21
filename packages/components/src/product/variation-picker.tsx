// Port of WCPOS v2 (monorepo next) packages/core/src/screens/main/pos/products/variations-popover/ (variations.tsx,
// buttons.tsx, select.tsx, stock-status.tsx): one option per attribute group, the match's stock, and Add; MIT, WCPOS.
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { TFunction } from 'i18next';
import type { StockLevel, VariantOptionGroup, VariantSummary } from '@tallyui/core';
import { disabledOptions, matchVariant, variantPriceLabel } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { OptionChip } from './option-chip';
import { STOCK_STATUS_KEYS } from './product-stock-badge';

export interface VariationPickerProps {
  /** The product name. */
  title: string;
  groups: VariantOptionGroup[];
  variants: VariantSummary[];
  currency: string;
  /** Called with the matched variant and the picks for the variant's "Any" groups (empty when it has none). */
  onAdd: (variant: VariantSummary, anyPicks: Record<string, string>) => void | Promise<void>;
  /** Stock refuses Add when the variant is out of stock and this is true (v2 preventOverselling). Default false. */
  preventOverselling?: boolean;
  testID?: string;
}

// v2 shows buttons when a group's values total fewer than this many characters, a Select otherwise.
const CHIP_CHARACTERS = 15;

// ProductStockBadge's label vocabulary; v2 shows nothing for stock it does not track.
function stockLabel({ status, quantity }: StockLevel, t: TFunction): string | null {
  if (status === 'out_of_stock' || status === 'backorder') return t(STOCK_STATUS_KEYS[status]);
  if (status === 'in_stock' && quantity != null) return t('pos_products.in_stock_with_quantity', { quantity });
  return null;
}

/**
 * In v2's variations popover the cashier picks one value per group, sees the matched variant's stock and presses Add.
 * On opening and after each pick, if an unpicked group has only one value that fits, it is picked for the
 * cashier without ever adding to the cart on its own.
 * Pressing the picked value again keeps it, as in v2.
 */
export function VariationPicker({ title, groups, variants, currency, onAdd, preventOverselling = false,
  testID = 'variation-popover' }: VariationPickerProps) {
  const t = useT();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const disabled = useMemo(() => disabledOptions(variants, groups, picks), [variants, groups, picks]);
  const chosen = useMemo(() => {
    const autoPicks: Record<string, string> = {};
    for (const { name, values } of groups) {
      if (picks[name] !== undefined) continue;
      const viable = values.filter((value) => !(disabled[name]?.has(value) ?? false));
      if (viable.length === 1) autoPicks[name] = viable[0];
    }
    return { ...autoPicks, ...picks };
  }, [groups, picks, disabled]);
  // As v2's parseAttributes (optionCounts only when the group has no pick): a picked group stays free to change; an impossible pair shows Variant not available.
  const isOff = (name: string, value: string) => picks[name] === undefined && (disabled[name]?.has(value) ?? false);
  const complete = groups.every(({ name }) => chosen[name] !== undefined);
  const variant = complete ? matchVariant(variants, groups, chosen) : undefined;
  const stock = variant ? stockLabel(variant.stock, t) : null;
  const price = variant ? variantPriceLabel(variant, currency) : undefined;
  const refused = preventOverselling && variant?.stock.status === 'out_of_stock';

  const pick = (name: string, value: string, fromSelect = false) => {
    if (!fromSelect && isOff(name, value)) return;
    setPicks((current) => {
      const { [name]: _previous, ...rest } = current;
      return { ...rest, [name]: value };
    });
  };

  const add = async () => {
    if (!variant || adding || refused) return;
    const anyPicks = Object.fromEntries(groups.filter(({ name }) =>
      !Object.prototype.hasOwnProperty.call(variant.options ?? {}, name)).map(({ name }) => [name, chosen[name]]));
    const pending = onAdd(variant, anyPicks);
    if (!(pending instanceof Promise)) return;
    setAdding(true);
    try {
      await pending;
    } finally {
      setAdding(false);
    }
  };

  return (
    <View testID={testID} className="min-h-0 min-w-52 shrink gap-3">
      <Text className="text-sm font-semibold">{title}</Text>
      <ScrollView testID="variation-popover-options" className="shrink grow-0" contentContainerClassName="gap-3">
        {groups.map(({ name, values }) => (
          <View key={name} className="gap-1.5">
            <Text className="text-xs font-semibold text-muted-foreground">{name}</Text>
            {values.join('').length < CHIP_CHARACTERS ? (
              <View className="flex-row flex-wrap gap-2">
                {values.map((value) => {
                  const active = chosen[name] === value;
                  const off = isOff(name, value);
                  return (
                    <OptionChip key={value} testID={`variation-option-${value}`} label={value}
                      on={active} disabled={off} onPress={() => pick(name, value)} />
                  );
                })}
              </View>
            ) : (
              <Select value={chosen[name] ? { value: chosen[name], label: chosen[name] } : undefined}
                onValueChange={(option) => { if (option) pick(name, option.value, true); }}>
                <SelectTrigger testID={`variation-select-${name}`} accessibilityLabel={name}>
                  <SelectValue placeholder={t('pos_products.select_an_option')} className="text-sm text-foreground" />
                </SelectTrigger>
                <SelectContent>
                  {values.map((value) => (
                    <SelectItem key={value} value={value} label={value}>
                      <Text className="text-sm">{value}</Text>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </View>
        ))}
      </ScrollView>
      {complete && !variant ? (
        <Text testID="variation-popover-unavailable" className="text-sm text-muted-foreground">{t('pos_products.combination_unavailable')}</Text>
      ) : null}
      {variant ? (
        <View className="gap-2">
          {stock ? <Text testID="variation-popover-stock-badge" className="self-start text-xs font-semibold">{stock}</Text> : null}
          <Button testID="variation-popover-add-to-cart" disabled={adding || refused} onPress={() => { void add(); }}>
            <Text>{price ? t('pos_products.add_to_cart_price', { price }) : t('common.add_to_cart')}</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
