/**
 * The filter pills OrderFilterBar and ProductFilterBar share. Ported from WCPOS v2's `filter-bar/*-pill.tsx`
 * (MIT, WCPOS).
 */
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type AccessibilityActionEvent } from 'react-native';
import { searchMatcher } from '@tallyui/pos';
import { TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { nearListEnd, useFillView } from '../customer/use-customer-pages';
import { draws } from '../lib/draws';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger } from '../ui/combobox';
import { CheckIcon } from '../ui/icon/check-icon';
import { XIcon } from '../ui/icon/x-icon';
import { useT } from '../i18n';

export interface FilterOption { value: string; label: string }

// The chip look is ProductFilterBar's; the trigger inside it drops the form-field look of SelectTrigger/ComboboxTrigger.
export const chipClass = (on: boolean) => cn('min-h-11 flex-row items-center gap-1.5 rounded-full border px-3 web:has-[>:first-child:focus]:ring-2 web:has-[>:first-child:focus]:ring-inset web:has-[>:first-child:focus]:ring-ring',
  on ? 'border-selected bg-selected' : 'border-border bg-card');
export const TRIGGER_RESET = 'h-auto min-h-11 w-auto justify-start rounded-none border-0 bg-transparent px-0 py-0 web:focus:[box-shadow:none]';
export const labelOf = (options: FilterOption[] | undefined, value: string) => options?.find((o) => o.value === value)?.label ?? value;

/** An app glyph before a pill's label, coloured as the label: TextClassContext carries the colour to TU icons on native; the class gives CSS `color` (currentColor) on web. Hidden from screen readers: the label names the chip. */
export function PillIcon({ testID, on, children }: { testID: string; on: boolean; children: ReactNode }) {
  const color = on ? 'text-selected-foreground' : 'text-foreground';
  return <TextClassContext.Provider value={color}><View testID={testID} className={color} aria-hidden importantForAccessibility="no-hide-descendants">{children}</View></TextClassContext.Provider>;
}

export function Chip({ id, on, label, icon, onClear, trigger }: {
  icon?: ReactNode;
  id: string; on: boolean; label: string; onClear: () => void; trigger: (children: ReactNode) => ReactNode;
}) {
  const t = useT();
  const labelText = <Text className={cn('text-base', on ? 'text-selected-foreground' : 'text-foreground')}>{label}</Text>;
  return (
    <View className={chipClass(on)}>
      {trigger(draws(icon) ? <View className="flex-row items-center gap-1.5">{icon}{labelText}</View> : labelText)}
      {on ? (
        // WCPOS v2 chip default clear cell: min-w-ctl -mr-3 (44 px, negative margin cancels the pill's px-3) with a 16 px close glyph.
        <Pressable testID={`${id}-remove`} role="button" accessibilityLabel={t('common.remove')} onPress={onClear}
          hitSlop={8} className="min-h-11 min-w-11 -mr-3 items-center justify-center text-selected-foreground">
          <XIcon size={16} className="text-selected-foreground" />
        </Pressable>
      ) : null}
    </View>
  );
}

export type PillMenuEvent = { defaultPrevented: boolean; preventDefault: () => void }; // the web `contextmenu` event, as a chip menu reads it
export type PillKeyEvent = { key: string; shiftKey: boolean; preventDefault: () => void };

/** v2's picker search (screens/v2/categories.jpg): a rounded bordered field whose focus is one 2 px primary border, as SearchInput's, not a strip ruled off the list. Lives inside the menu, so its focus state resets when the menu closes. */
function PickerSearch({ id, placeholder }: { id: string; placeholder: string }) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof ComboboxInput>>(null);
  return (
    <Pressable testID={`${id}-search-field`} accessible={false} focusable={false} tabIndex={-1}
      onPress={() => inputRef.current?.focus()} className={cn('m-1 h-[46px] flex-row items-center rounded-lg bg-card',
      focused ? 'border-2 border-primary px-[11px]' : 'border border-border px-3')}>
      <ComboboxInput ref={inputRef} testID={`${id}-search`} placeholder={placeholder} className="self-stretch"
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
    </Pressable>
  );
}

function PillList({ testID, onEndReached, hasRows, children }: {
  testID?: string; onEndReached?: () => void; hasRows: boolean; children: ReactNode;
}) {
  const fill = useFillView(onEndReached, hasRows);
  return (
    <ComboboxList testID={testID} {...(onEndReached && fill)} scrollEventThrottle={onEndReached ? 16 : undefined}
      onScroll={onEndReached && hasRows ? (event) => {
        if (event.nativeEvent.layoutMeasurement.height > 0 && nearListEnd(event)) onEndReached();
      } : undefined}>
      {children}
    </ComboboxList>
  );
}

export function ComboboxPill({ id, offLabel, placeholder, value, options, onSearch, onPick, onClear, icon, checks = false, customer, onEndReached,
  onLongPress, onContextMenu, onKeyDown, accessibilityActions, onAccessibilityAction }: {
  icon?: ReactNode;
  /** Rows draw v2's checkbox, filled on the picked term (WCPOS v2 MenuRow `checkbox`). */
  checks?: boolean;
  /** Forwarded to the trigger for ProductFilterBar's chip menu and screen-reader actions. A long press opens the menu, as do right-click, Shift+F10 and the Menu key on web. */
  onLongPress?: () => void; onContextMenu?: (event: PillMenuEvent) => void;
  onKeyDown?: (event: PillKeyEvent) => void;
  accessibilityActions?: readonly { name: string; label: string }[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
  id: string; offLabel: string; placeholder: string; value?: string;
  options: (FilterOption & { secondaryLabel?: string })[];
  customer?: boolean;
  onEndReached?: () => void;
  onSearch?: (text: string) => void; onPick: (value: string) => void; onClear: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const selected = value === undefined ? undefined : { value, label: labelOf(options, value) };
  const matches = searchMatcher(search);
  // With onSearch the app filters, so its rows show as given.
  const shown = onSearch ? options : options.filter((o) => matches([o.label, customer ? o.secondaryLabel : null]));
  const hasRows = shown.length > 0;
  return (
    <Combobox value={selected} onValueChange={(next) => { if (next) onPick(next.value); }} searchValue={search}
      onSearchValueChange={(text) => { setSearch(text); onSearch?.(text); }}>
      <Chip id={id} on={!!selected} label={selected?.label ?? offLabel} onClear={onClear} icon={icon}
        trigger={(label) => <ComboboxTrigger testID={id} className={TRIGGER_RESET} onLongPress={onLongPress}
          {...{ onContextMenu, onKeyDown, accessibilityActions, onAccessibilityAction }}>{label}</ComboboxTrigger>} />
      <ComboboxContent testID={`${id}-menu`}>
        <PickerSearch id={id} placeholder={placeholder} />
        <PillList key={onEndReached ? (hasRows ? 'rows' : 'empty') : undefined}
          testID={customer ? `${id}-list` : undefined} onEndReached={onEndReached} hasRows={hasRows}>
          {shown.map((option) => {
            const picked = option.value === value;
            const email = customer && option.secondaryLabel;
            const label = <Text className="text-base text-popover-foreground">{option.label}</Text>;
            return <ComboboxItem key={option.value} testID={`${id}-${option.value}`} value={option.value} label={option.label}
              accessibilityLabel={email ? t('customer_select.option_label', { name: option.label, email }) : undefined}
              className={cn('min-h-11 px-3', checks && 'gap-2')}>
              {checks ? (
                <View testID={`${id}-${option.value}-box`} aria-hidden importantForAccessibility="no-hide-descendants"
                  className={cn('size-5 items-center justify-center rounded-sm border', picked ? 'border-primary bg-primary' : 'border-border bg-card')}>
                  {picked ? <CheckIcon size={12} className="text-primary-foreground" /> : null}
                </View>
              ) : null}
              {email ? (
                <View className="min-w-0 shrink">
                  {label}
                  <Text className="text-sm text-muted-foreground">{email}</Text>
                </View>
              ) : label}
            </ComboboxItem>;
          })}
          {shown.length === 0 ? <ComboboxEmpty /> : null}
        </PillList>
      </ComboboxContent>
    </Combobox>
  );
}
