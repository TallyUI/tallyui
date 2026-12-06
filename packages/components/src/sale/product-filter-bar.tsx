import type { ReactElement, ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { ComboboxPill, PillIcon, type FilterOption } from '../filter/filter-pills';
import { XIcon } from '../ui/icon/x-icon';

export type { FilterOption };

// v2's built-in pills, in its order: packages/core/src/screens/main/pos/products/filter-bar/filter-bar-layout.ts
// `BUILT_IN_PILL_IDS` (MIT, WCPOS).
export type ProductFilterChip = 'inStock' | 'featured' | 'onSale' | 'category' | 'tag' | 'brand';
type ToggleChip = 'inStock' | 'featured' | 'onSale';
type TermChip = 'category' | 'tag' | 'brand';

export interface ProductFilters { inStock: boolean; featured: boolean; onSale: boolean }

/** In Stock starts on, as v2's `stock_status: 'instock'` does while "show out-of-stock products" is off (its default). */
export const DEFAULT_PRODUCT_FILTERS: ProductFilters = { inStock: true, featured: false, onSale: false };
export const PRODUCT_FILTER_CHIPS: readonly ProductFilterChip[] = ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand'];

const LABELS: Record<ProductFilterChip, string> = {
  inStock: 'In Stock', featured: 'Featured', onSale: 'On Sale', category: 'Category', tag: 'Tag', brand: 'Brand',
};
const SEARCH: Record<TermChip, string> = { category: 'Search categories', tag: 'Search tags', brand: 'Search brands' };

export interface ProductTermFilter {
  /** The app's terms for this taxonomy. */
  options: readonly FilterOption[];
  /** The picked term's value; undefined when none is picked. */
  value?: string;
  onChange: (next: string | undefined) => void;
  /** Search the app's terms server-side; without it the pill filters `options` by label. */
  onSearch?: (text: string) => void;
}

export interface ProductFilterBarProps {
  value: ProductFilters;
  onChange: (next: ProductFilters) => void;
  /** Which chips to show, in this order. Default PRODUCT_FILTER_CHIPS. */
  chips?: readonly ProductFilterChip[];
  /** Picker pills for Category, Tag and Brand (v2 filter-bar/*-pill.tsx). A chip with an entry here opens its own
   *  picker. A chip without one falls back to `onTermPress`, and is hidden when neither is given. */
  terms?: Partial<Record<TermChip, ProductTermFilter>>;
  /** Extra term pills after the built-in chips, one per group, in this order (e.g. one per Vendure facet). Each is a
   *  single-select searchable picker like a `terms` entry; `searchPlaceholder` defaults to `Search <label>`. */
  termGroups?: readonly (ProductTermFilter & { id: string; label: string; searchPlaceholder?: string })[];
  /** Opens the app's term picker for a term chip that has no entry in `terms`. */
  onTermPress?: (chip: TermChip) => void;
  /** Drawn at the end of the chip row, after the term pills and inside the same horizontal scroll (or the wrapped row with `wrap`): e.g. the app's
   *  saved filter buttons and its Save as / Customise controls (v2's quick filters). The app stores and applies them
   *  through the bar's own props. An empty accessory (`false`, `null`, `''`) draws nothing.
   *  Pass elements, not bare text or numbers: React Native needs text inside `<Text>`. */
  accessory?: ReactNode;
  /** Draw the pills in a wrapping row (flex-row flex-wrap gap-2) instead of the horizontal scroll. Default false. */
  wrap?: boolean;
  /** An app glyph element drawn before a built-in chip's label. TallyUI icons take the label's colour (primary when on); other icon sets keep their own. Null or absent draws none. */
  chipIcon?: (chip: ProductFilterChip) => ReactElement | null;
  /** An app glyph element drawn before a term group pill's label (`termGroups`), keyed by the group's id. Same drawing as `chipIcon`. Null or absent draws none. */
  groupIcon?: (groupId: string) => ReactElement | null;
  className?: string;
}

function isToggle(chip: ProductFilterChip): chip is ToggleChip {
  return chip === 'inStock' || chip === 'featured' || chip === 'onSale';
}

/**
 * v2's always-on filter chips above the product grid: In Stock, Featured and On Sale toggle; Category, Tag
 * and Brand open a term picker, the bar's own (`terms`) or the app's (`onTermPress`). Ported from WCPOS v2
 * `FilterBar`, packages/core/src/screens/main/pos/products/filter-bar/filter-bar.tsx (MIT, WCPOS).
 * `termGroups` adds a pill per extra term group (TallyUI's extension; v2's set is fixed).
 * `accessory` ends the row with the app's own controls (v2's quick filters and Save as button).
 * `wrap` lets the row wrap (v2 on a phone); `chipIcon` draws the app's glyph before a chip's label; `groupIcon` does the same for a term group pill.
 */
export function ProductFilterBar({ value, onChange, chips = PRODUCT_FILTER_CHIPS, terms, termGroups, onTermPress, accessory, wrap, chipIcon, groupIcon, className }: ProductFilterBarProps) {
  const shown = chips.filter((chip) => isToggle(chip) || terms?.[chip] || onTermPress);
  const iconFor = (id: string, on: boolean, node: ReactElement | null | undefined) =>
    node ? <PillIcon testID={`chip-icon-${id}`} on={on}>{node}</PillIcon> : null;
  const children = (
    <>
      {shown.map((chip) => {
        const t = isToggle(chip) ? undefined : terms?.[chip];
        if (t) {
          return (
            <ComboboxPill key={chip} id={`filter-chip-${chip}`} offLabel={LABELS[chip]} placeholder={SEARCH[chip as TermChip]}
              icon={iconFor(chip, t.value !== undefined, chipIcon?.(chip))}
              value={t.value} options={[...t.options]} onSearch={t.onSearch} onPick={t.onChange} onClear={() => t.onChange(undefined)} />
          );
        }
        const on = isToggle(chip) && value[chip];
        return (
          <Pressable key={chip} testID={`filter-chip-${chip}`} role="button" aria-pressed={isToggle(chip) ? on : undefined}
            onPress={() => (isToggle(chip) ? onChange({ ...value, [chip]: !value[chip] }) : onTermPress?.(chip))}
            className={cn('min-h-11 flex-row items-center gap-1.5 rounded-full border px-3',
              on ? 'border-primary/30 bg-primary/10' : 'border-border bg-card')}>
            {iconFor(chip, on, chipIcon?.(chip))}
            <Text className={cn('text-sm', on ? 'text-primary' : 'text-foreground')}>{LABELS[chip]}</Text>
            {on && chip === 'inStock' ? <View className="text-primary"><XIcon size={14} className="text-primary" /></View> : null}
          </Pressable>
        );
      })}
      {termGroups?.map((group) => (
        <ComboboxPill key={`filter-chip-group-${group.id}`} id={`filter-chip-group-${group.id}`} offLabel={group.label}
          icon={iconFor(`group-${group.id}`, group.value !== undefined, groupIcon?.(group.id))}
          placeholder={group.searchPlaceholder ?? `Search ${group.label}`} value={group.value} options={[...group.options]}
          onSearch={group.onSearch} onPick={group.onChange} onClear={() => group.onChange(undefined)} />
      ))}
      {accessory != null && typeof accessory !== 'boolean' && accessory !== '' ? accessory : null}
    </>
  );
  return wrap ? <View testID="product-filter-bar" className={cn('flex-row flex-wrap gap-2', className)}>{children}</View>
    : <ScrollView testID="product-filter-bar" horizontal showsHorizontalScrollIndicator={false} className={className} contentContainerClassName="flex-row gap-2">{children}</ScrollView>;
}
