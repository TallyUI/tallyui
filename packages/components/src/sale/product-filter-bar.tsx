import { Fragment, useId, useRef, type ReactElement, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View, type AccessibilityActionEvent } from 'react-native';
import { cn } from '@tallyui/theme';
import { chipClass, ComboboxPill, labelOf, PillIcon, type FilterOption, type PillKeyEvent, type PillMenuEvent } from '../filter/filter-pills';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { Text as MenuText } from '../ui/text';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { XIcon } from '../ui/icon/x-icon';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { reasonDisabledProps } from '../lib/reason-disabled';

export type { FilterOption };

// v2's built-in pills, in its order: packages/core/src/screens/main/pos/products/filter-bar/filter-bar-layout.ts
// `BUILT_IN_PILL_IDS` (MIT, WCPOS).
export type ProductFilterChip = 'inStock' | 'featured' | 'onSale' | 'category' | 'tag' | 'brand';
type ToggleChip = 'inStock' | 'featured' | 'onSale';
type TermChip = 'category' | 'tag' | 'brand';

/** One item of a filter chip's long-press / right-click menu (v2's Hide from bar, Customise filter bar). The host owns the items and what they do. */
export type FilterChipMenuItem = { key: string; label: string; onSelect: () => void; destructive?: boolean };

export interface ProductFilters { inStock: boolean; featured: boolean; onSale: boolean }

/** In Stock starts on, as v2's `stock_status: 'instock'` does while "show out-of-stock products" is off (its default). */
export const DEFAULT_PRODUCT_FILTERS: ProductFilters = { inStock: true, featured: false, onSale: false };
export const PRODUCT_FILTER_CHIPS: readonly ProductFilterChip[] = ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand'];

// Catalogue keys, read through `t` at render.
const LABELS = {
  inStock: 'common.in_stock', featured: 'common.featured', onSale: 'common.on_sale', category: 'common.category', tag: 'common.tags', brand: 'common.brands',
} as const satisfies Record<ProductFilterChip, string>;
const SEARCH = { category: 'pos_products.search_categories', tag: 'pos_products.search_tags', brand: 'pos_products.search_brands' } as const satisfies Record<TermChip, string>;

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
  /** One order across the built-in chips and the term group pills, as ids: a `ProductFilterChip` or a `termGroups` id
   *  (v2's Filter bar list). Pills whose id is listed are drawn first, in this order; the rest follow in today's order
   *  (chips in `chips` order, then groups). An id that names both a shown chip and a group places both, the chip first.
   *  Which pills show still comes from `chips` and `termGroups`; unknown ids are ignored. Absent: chips, then groups. */
  order?: readonly string[];
  /** Opens the app's term picker for a term chip that has no entry in `terms`. */
  onTermPress?: (chip: TermChip) => void;
  /** Drawn at the end of the chip row, after the term pills and inside the same horizontal scroll (or the wrapped row with `wrap`): e.g. the app's
   *  saved filter buttons and its Save as / Customise controls (v2's quick filters). The app stores and applies them
   *  through the bar's own props. At 'variations' it is dimmed and inert as one block. An accessory that draws nothing (`null`, a boolean, `''`, `0`, an empty array or fragment) draws no wrapper.
   *  Pass elements, not bare text or numbers: React Native needs text inside `<Text>`. */
  accessory?: ReactNode;
  /** Draw the pills in a wrapping row (flex-row flex-wrap gap-2) instead of the horizontal scroll. Default false. */
  wrap?: boolean;
  /** An app glyph element drawn before a built-in chip's label. TallyUI icons take the label's colour (primary when on); other icon sets keep their own. Null or absent draws none. */
  chipIcon?: (chip: ProductFilterChip) => ReactElement | null;
  /** An app glyph element drawn before a term group pill's label (`termGroups`), keyed by the group's id. Same drawing as `chipIcon`. Null or absent draws none. */
  groupIcon?: (groupId: string) => ReactElement | null;
  /** A menu for a built-in chip (v2's Hide from bar, Customise filter bar), opened by a long press and, on web, by a right-click.
   *  A press still toggles the chip or opens its picker. Absent, or an empty array, draws no menu. */
  chipMenu?: (chip: ProductFilterChip) => readonly FilterChipMenuItem[];
  /** The same menu for a term group pill (`termGroups`), keyed by the group's id: a long press and, on web, a right-click open it;
   *  a press still opens the pill's picker. Absent, or an empty array, draws no menu. */
  groupMenu?: (groupId: string) => readonly FilterChipMenuItem[];
  /** As in v2's POSFilterBar `level`, 'variations' dims every filter but In Stock and makes the accessory dimmed and inert. Default 'products'. */
  level?: 'products' | 'variations';
  className?: string;
}

type MenuHandlers = {
  onLongPress?: () => void;
  onContextMenu?: (event: PillMenuEvent) => void;
  onKeyDown?: (event: PillKeyEvent) => void;
  accessibilityActions?: readonly { name: string; label: string }[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
};

/** Wraps a chip with v2's hidden, zero-size menu trigger (filter-bar.tsx `BarSlot`); a long press or a web right-click opens it. No items: the chip alone. */
function ChipMenu({ id, items = [], children }: { id: string; items?: readonly FilterChipMenuItem[]; children: (open: MenuHandlers) => ReactElement }) {
  const triggerRef = useRef<View & { open?: () => void }>(null);
  if (items.length === 0) return children({});
  const open = () => triggerRef.current?.open?.();
  // v2 components/src/chip/index.tsx: a right-click nobody has handled yet opens the menu instead of the browser's.
  const onContextMenu = Platform.OS === 'web' ? (event: PillMenuEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    open();
  } : undefined;
  const onKeyDown = Platform.OS === 'web' ? (event: PillKeyEvent) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      open();
    }
  } : undefined;
  return (
    <View>
      <DropdownMenu>
        {children({
          onLongPress: open, onContextMenu, onKeyDown,
          accessibilityActions: items.map((item) => ({ name: `menu:${item.key}`, label: item.label })),
          onAccessibilityAction: ({ nativeEvent: { actionName } }) => {
            items.find((item) => `menu:${item.key}` === actionName)?.onSelect();
          },
        })}
        <DropdownMenuTrigger ref={triggerRef} tabIndex={-1} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <DropdownMenuContent testID={`chip-menu-${id}`} overlayTestID={`chip-scrim-${id}`}>
          {items.map((item, i) => (
            <Fragment key={item.key}>
              {item.destructive && i > 0 && !items[i - 1].destructive ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem testID={`chip-menu-${id}-${item.key}`} onPress={() => item.onSelect()}>
                <MenuText className={item.destructive ? 'text-destructive' : undefined}>{item.label}</MenuText>
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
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
export function ProductFilterBar({ value, onChange, chips = PRODUCT_FILTER_CHIPS, terms, termGroups, order, onTermPress, accessory, wrap, chipIcon, groupIcon, chipMenu, groupMenu, level = 'products', className }: ProductFilterBarProps) {
  const t = useT();
  const hintId = useId();
  const shown = chips.filter((chip) => isToggle(chip) || terms?.[chip] || onTermPress);
  const reason = level === 'variations' && (shown.some((chip) => chip !== 'inStock') || termGroups?.length)
    ? t('pos_products.product_filter_not_in_variations') : undefined;
  const iconFor = (id: string, on: boolean, node: ReactElement | null | undefined) =>
    node ? <PillIcon testID={`chip-icon-${id}`} on={on}>{node}</PillIcon> : null;
  const drilled = level === 'variations';
  // v2 filter-bar.tsx:514 dims all but In Stock in a product's variations, including saved quick filters. Dim the app's accessory as one inert block (no focus, press, assistive tech or tooltip).
  // The wrapper is drawn at both levels so the app's accessory keeps its state across a drill; a new ref each render resets inert on Back.
  const markInert = (node: unknown) => {
    if (Platform.OS === 'web' && node instanceof HTMLElement) { if (drilled) node.setAttribute('inert', ''); else node.removeAttribute('inert'); }
  };
  // See reasonDisabledProps for why dimmed pills omit disabled and onPress.
  const dimmedPill = (id: string, on: boolean, pressed: boolean | undefined, label: string, icon: ReactElement | null | undefined) => (
    <Tooltip key={id}><TooltipTrigger asChild>
      <Pressable testID={`filter-chip-${id}`} role="button" aria-pressed={pressed}
        {...reasonDisabledProps(reason, hintId)} className={cn(chipClass(on), 'opacity-45')}>
        {iconFor(id, on, icon)}
        <Text className={cn('text-base', on ? 'text-selected-foreground' : 'text-foreground')}>{label}</Text>
      </Pressable>
    </TooltipTrigger><TooltipContent><MenuText>{reason}</MenuText></TooltipContent></Tooltip>
  );
  const entries = [
    ...shown.map((chip) => ({ kind: 'chip' as const, id: chip, chip })),
    ...(termGroups ?? []).map((group) => ({ kind: 'group' as const, id: group.id, group })),
  ];
  if (order) {
    entries.sort((a, b) => {
      const left = order.indexOf(a.id);
      const right = order.indexOf(b.id);
      return (left === -1 ? order.length : left) - (right === -1 ? order.length : right);
    });
  }
  function chipNode(chip: ProductFilterChip) {
    const term = isToggle(chip) ? undefined : terms?.[chip];
    if (level === 'variations' && chip !== 'inStock') {
      const on = isToggle(chip) ? value[chip] : term?.value !== undefined;
      return dimmedPill(chip, on, isToggle(chip) ? on : undefined,
        term?.value !== undefined ? labelOf([...term.options], term.value) : t(LABELS[chip]), chipIcon?.(chip));
    }
    if (term) {
      return (
        <ChipMenu key={chip} id={chip} items={chipMenu?.(chip)}>{(menu) => (
        <ComboboxPill checks id={`filter-chip-${chip}`} offLabel={t(LABELS[chip])} placeholder={t(SEARCH[chip as TermChip])} {...menu}
          icon={iconFor(chip, term.value !== undefined, chipIcon?.(chip))}
          value={term.value} options={[...term.options]} onSearch={term.onSearch} onPick={term.onChange} onClear={() => term.onChange(undefined)} />
        )}</ChipMenu>
      );
    }
    const on = isToggle(chip) && value[chip];
    return (
      <ChipMenu key={chip} id={chip} items={chipMenu?.(chip)}>{(menu) => (
      <Pressable testID={`filter-chip-${chip}`} role="button" aria-pressed={isToggle(chip) ? on : undefined} {...menu}
        onPress={() => (isToggle(chip) ? onChange({ ...value, [chip]: !value[chip] }) : onTermPress?.(chip))}
        className={cn('min-h-11 flex-row items-center gap-1.5 rounded-full border px-3',
          on ? 'border-selected bg-selected' : 'border-border bg-card')}>
        {iconFor(chip, on, chipIcon?.(chip))}
        <Text className={cn('text-base', on ? 'text-selected-foreground' : 'text-foreground')}>{t(LABELS[chip])}</Text>
        {on && chip === 'inStock' ? <View className="text-selected-foreground"><XIcon size={14} className="text-selected-foreground" /></View> : null}
      </Pressable>
      )}</ChipMenu>
    );
  }
  const groupNode = (group: NonNullable<ProductFilterBarProps['termGroups']>[number]) =>
    level === 'variations'
      ? dimmedPill(`group-${group.id}`, group.value !== undefined, undefined,
        group.value !== undefined ? labelOf([...group.options], group.value) : group.label, groupIcon?.(group.id)) : (
        <ChipMenu key={`filter-chip-group-${group.id}`} id={`group-${group.id}`} items={groupMenu?.(group.id)}>{(menu) => (
        <ComboboxPill checks id={`filter-chip-group-${group.id}`} offLabel={group.label} {...menu}
          icon={iconFor(`group-${group.id}`, group.value !== undefined, groupIcon?.(group.id))}
          placeholder={group.searchPlaceholder ?? t('pos_products.search_group', { group: group.label })} value={group.value} options={[...group.options]}
          onSearch={group.onSearch} onPick={group.onChange} onClear={() => group.onChange(undefined)} />
        )}</ChipMenu>
      );
  const children = (
    <>
      {entries.map((entry) => entry.kind === 'chip' ? chipNode(entry.chip) : groupNode(entry.group))}
      {reason ? <Text id={hintId} className="hidden">{reason}</Text> : null}
      {draws(accessory) ? (
        <View ref={markInert} testID="product-filter-bar-accessory" aria-disabled={drilled || undefined} pointerEvents={drilled ? 'none' : 'auto'}
          accessibilityElementsHidden={drilled} importantForAccessibility={drilled ? 'no-hide-descendants' : 'auto'}
          className={cn('flex-row gap-2', wrap && 'flex-wrap', drilled && 'opacity-45')}>{accessory}</View>
      ) : null}
    </>
  );
  return wrap ? <View testID="product-filter-bar" className={cn('flex-row flex-wrap gap-2', className)}>{children}</View>
    : <ScrollView testID="product-filter-bar" horizontal showsHorizontalScrollIndicator={false} className={className} contentContainerClassName="flex-row gap-2">{children}</ScrollView>;
}
