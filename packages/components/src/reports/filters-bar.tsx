/**
 * The Sales room's filters: the period presets (worked out in store time by pos `presetRange`),
 * status, cashier and register. Port of WCPOS v2 `screens/main/reports/date-button.tsx` and the
 * filter choices in its `LEDGER.md`; copy is v2's English (`core.json`).
 */
import { useState, type JSX, type ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import type { DatePreset, DayRange, StoreDay } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { PillIcon } from '../filter/filter-pills';
import { useT } from '../i18n';
import { spacePressProps } from '../lib/space-press';
import { CashRegisterIcon, ShoppingCartCheckIcon, UserStarIcon } from '../ui';
import { DateRangeMenu, WIDE_MIN_WIDTH } from './date-range-menu';

export { dayLabel } from './date-range-menu';

export interface SalesOption { value: string; label: string }
export interface SalesFilters {
  preset: DatePreset | 'custom';
  range: DayRange;
  /** A single day's comparison: the day before or the same weekday last week. */
  compare: 'previous' | 'week';
  status: string;
  cashierId: string | null;
  registerId: string | null;
}
export interface SalesFiltersBarProps {
  filters: SalesFilters;
  onFiltersChange: (next: SalesFilters) => void;
  /** IANA zone of the store, or 'device'. */
  timezone: string;
  /** The clock presets are worked out from; defaults to the time of the press. */
  now?: () => Date;
  /** The earliest store day the data covers; the calendar's min. */
  earliestDay?: StoreDay;
  statusOptions: SalesOption[];
  cashierOptions: SalesOption[];
  registerOptions: SalesOption[];
  /** The row's right end, as v2's ScopeRow: Print summary or Export CSV. */
  actions?: ReactNode;
  /** Rendered straight after the Status choice (after the cashier choice when Status is hidden): a host's own chip. */
  accessory?: ReactNode;
  /** Leaves the Status choice out, for a screen whose rows have no status (closures). Default false. */
  hideStatus?: boolean;
  /** Prefix of every testid in the bar. Default 'sales': `sales-filters`, `sales-filter-period`, `sales-filter-status`, … */
  testIDPrefix?: string;
}

const ALL = 'all';

function ChoiceSelect({ id, icon, value, options, onChange }: {
  icon: ReactNode;
  id: string; value: string; options: SalesOption[]; onChange: (value: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  return (
    <View className="gap-1">
      <Pressable testID={id} accessibilityRole="button" onPress={() => setOpen(!open)}
        className="min-h-11 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 active:opacity-80">
        <PillIcon testID={`${id}-icon`} on={false}>{icon}</PillIcon>
        <Text className="text-base text-foreground">{chosen?.label ?? value}</Text>
      </Pressable>
      {open && (
        <View className="rounded-md border border-border bg-card py-1">
          {options.map((option) => {
            const choose = () => { setOpen(false); onChange(option.value); };
            return <Pressable key={option.value} testID={`${id}-option-${option.value}`} accessibilityRole="radio"
              accessibilityState={{ checked: option.value === value }}
              onPress={choose} {...spacePressProps(choose)}
              className={cn('px-3 py-2', option.value === value && 'bg-muted')}>
              <Text className="text-base text-foreground">{option.label}</Text>
            </Pressable>;
          })}
        </View>
      )}
    </View>
  );
}

/**
 * v2's ScopeRow regions: the date, the wrapping chips and the actions at the top right. On a window under 768 wide,
 * the actions share the period's line and the chips go below. TallyUI keeps `items-start` because its choices open
 * inline (#2161). The period keeps its place when the window crosses 768 wide, but `actions` remount there,
 * so a host keeps its own action state outside the bar.
 */
export function SalesFiltersBar({
  filters, onFiltersChange, timezone, now, earliestDay, statusOptions, cashierOptions, registerOptions,
  actions, accessory, hideStatus = false, testIDPrefix = 'sales',
}: SalesFiltersBarProps): JSX.Element {
  const t = useT();
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const period = (
    <View className={wide ? 'shrink-0' : 'min-w-0 shrink'}>
      <DateRangeMenu testID={`${testIDPrefix}-filter-period`} value={{ preset: filters.preset, range: filters.range }}
        timezone={timezone} now={now} earliestDay={earliestDay}
        onChange={({ preset, range }) => onFiltersChange({ ...filters, preset, range })} />
    </View>
  );
  const end = actions != null && actions !== false && (
    <View testID={`${testIDPrefix}-filters-actions`} className={cn('shrink-0 items-end', !wide && 'ml-auto')}>{actions}</View>
  );
  // items-start, not v2's items-center: ChoiceSelect opens inline, and centring would push the period and actions down.
  const chips = (
    <View testID={`${testIDPrefix}-filters-chips`} className={cn('flex-row flex-wrap items-start gap-2', wide && 'min-w-0 flex-1')}>
      <ChoiceSelect id={`${testIDPrefix}-filter-cashier`} value={filters.cashierId ?? ALL}
        icon={<UserStarIcon size={16} />}
        options={[{ value: ALL, label: t('filters_bar.everyone') }, ...cashierOptions]}
        onChange={(value) => onFiltersChange({ ...filters, cashierId: value === ALL ? null : value })} />
      {!hideStatus && (
        <ChoiceSelect id={`${testIDPrefix}-filter-status`} value={filters.status} options={statusOptions}
          icon={<ShoppingCartCheckIcon size={16} />}
          onChange={(status) => onFiltersChange({ ...filters, status })} />
      )}
      {accessory}
      <ChoiceSelect id={`${testIDPrefix}-filter-register`} value={filters.registerId ?? ALL}
        icon={<CashRegisterIcon size={16} />}
        options={[{ value: ALL, label: t('filters_bar.all_registers') }, ...registerOptions]}
        onChange={(value) => onFiltersChange({ ...filters, registerId: value === ALL ? null : value })} />
    </View>
  );
  return wide ? (
    <View testID={`${testIDPrefix}-filters`} className="flex-row items-start gap-2">
      <View testID={`${testIDPrefix}-filters-top`} className="shrink-0 flex-row items-start gap-2">{period}</View>
      {chips}{end}
    </View>
  ) : (
    <View testID={`${testIDPrefix}-filters`} className="gap-2">
      <View testID={`${testIDPrefix}-filters-top`} className="flex-row items-start gap-2">{period}{end}</View>
      {chips}
    </View>
  );
}
