/** Port of WCPOS v2 `screens/main/reports/menu-chip.tsx`. */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { PillIcon } from '../filter/filter-pills';
import { draws } from '../lib/draws';
import { spacePressProps } from '../lib/space-press';
import { useIsPhone } from '../lib/use-is-phone';
import { CheckIcon } from '../ui/icon/check-icon';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';

export interface MenuChipOption { value: string; label: string }

function MenuList({ scroll, children }: { scroll: boolean; children: ReactNode }) {
  const phone = useIsPhone();
  const ref = useRef<ScrollView>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !ref.current) return;
    const list = ref.current as unknown as HTMLElement;
    const row = list.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
      ?? list.querySelector<HTMLElement>('[role="radio"]');
    if (!row) return;
    row.focus({ preventScroll: true });
    const overflow = row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
    if (overflow > 0) list.scrollTop += overflow;
  }, []);
  return (
    <ScrollView ref={ref} className={!phone && scroll ? 'max-h-96' : undefined} scrollEnabled={phone || scroll}
      style={phone ? { flexGrow: 0, flexShrink: 1 } : undefined}>
      {children}
    </ScrollView>
  );
}

export function MenuChip({
  testID, menuTestID, optionTestID, label, icon, value, options, onChange, scroll = false, appearance = 'chip',
}: {
  /** The trigger's testID; the icon is `${testID}-icon`. */
  testID: string;
  menuTestID: string;
  optionTestID: (value: string) => string;
  /** The trigger's text. */
  label: string;
  icon?: ReactNode;
  appearance?: 'chip' | 'title';
  value: string;
  options: MenuChipOption[];
  onChange: (value: string) => void;
  /** A variable-length list scrolls inside a bounded height (v2: the cashiers). Default false. */
  scroll?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<View>(null);
  const focusTrigger = () => (ref.current as unknown as { focus?: () => void } | null)?.focus?.();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger ref={ref} testID={testID} accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open}
        className={appearance === 'title'
          ? 'min-h-11 min-w-0 shrink flex-row items-center gap-1 self-start rounded-md px-1 web:hover:bg-accent active:bg-accent'
          : 'min-h-11 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 active:opacity-80'}>
        {appearance === 'title' ? (
          <>
            <Text className="min-w-0 shrink text-base font-semibold text-foreground" numberOfLines={1}>{label}</Text>
            <ChevronDownIcon testID={`${testID}-chevron`} size={16} className="text-muted-foreground" />
          </>
        ) : (
          <>
            {draws(icon) && <PillIcon testID={`${testID}-icon`} on={false}>{icon}</PillIcon>}
            <Text className="text-base text-foreground">{label}</Text>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent testID={menuTestID} align="start" className="w-80 max-w-full rounded-lg bg-card p-2" onEscapeKeyDown={focusTrigger}
        sheetScroll={false} overlayTestID={`${menuTestID}-scrim`}>
        <MenuList scroll={scroll}>
          <View role="radiogroup" accessibilityRole="radiogroup">
            {options.map((option) => {
              const selected = option.value === value;
              const choose = () => {
                setOpen(false);
                if (!selected) onChange(option.value);
                focusTrigger();
              };
              return (
                <Pressable key={option.value} testID={optionTestID(option.value)} accessibilityRole="radio"
                  accessibilityState={{ checked: selected }} aria-checked={selected} onPress={choose} {...spacePressProps(choose)}
                  className="min-h-11 w-full flex-row items-center gap-2 rounded-md px-2.5 py-1.5 web:outline-none web:focus:bg-accent web:hover:bg-accent active:bg-accent">
                  <View aria-hidden importantForAccessibility="no-hide-descendants" className="w-5 items-center">
                    {selected ? <CheckIcon testID={`${optionTestID(option.value)}-check`} size={16} className="text-foreground" /> : null}
                  </View>
                  <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </MenuList>
      </PopoverContent>
    </Popover>
  );
}
