/**
 * The Sales room's filters: the period presets (worked out in store time by pos `presetRange`),
 * status, cashier and register. Port of WCPOS v2 `screens/main/reports/date-button.tsx` and the
 * filter choices in its `LEDGER.md`; copy is v2's English (`core.json`).
 */
import type { JSX, ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import type { DatePreset, DayRange, StoreDay } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { CashRegisterIcon, ShoppingCartCheckIcon, UserStarIcon } from '../ui';
import { DateRangeMenu, WIDE_MIN_WIDTH } from './date-range-menu';
import { MenuChip } from './menu-chip';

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
  /** Leaves the register choice out of the row, for a host that draws it elsewhere (SalesRoom's scope). Default false. */
  hideRegister?: boolean;
  /** Prefix of every testid in the bar. Default 'sales': `sales-filters`, `sales-filter-period`, `sales-filter-status`, … */
  testIDPrefix?: string;
}

const ALL = 'all';

/**
 * v2's ScopeRow regions: the date, the wrapping chips and the actions at the top right. On a window under 768 wide,
 * the actions share the period's line and the chips go below. The rows centre their items as in v2's ScopeRow because
 * the choices open in a floating popover. The period keeps its place when the window crosses 768 wide, but `actions` remount there,
 * so a host keeps its own action state outside the bar.
 */
export function SalesFiltersBar({
  filters, onFiltersChange, timezone, now, earliestDay, statusOptions, cashierOptions, registerOptions,
  actions, accessory, hideStatus = false, hideRegister = false, testIDPrefix = 'sales',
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
  const end = draws(actions) && (
    <View testID={`${testIDPrefix}-filters-actions`} className={cn('shrink-0 items-end', !wide && 'ml-auto')}>{actions}</View>
  );
  const cashierId = `${testIDPrefix}-filter-cashier`;
  const statusId = `${testIDPrefix}-filter-status`;
  const registerId = `${testIDPrefix}-filter-register`;
  const cashier = filters.cashierId ?? ALL;
  const register = filters.registerId ?? ALL;
  const cashiers = [{ value: ALL, label: t('filters_bar.everyone') }, ...cashierOptions];
  const registers = [{ value: ALL, label: t('filters_bar.all_registers') }, ...registerOptions];
  const chips = (
    <View testID={`${testIDPrefix}-filters-chips`} className={cn('flex-row flex-wrap items-center gap-2', wide && 'min-w-0 flex-1')}>
      <MenuChip testID={cashierId} menuTestID={`${cashierId}-menu`} optionTestID={(v) => `${cashierId}-option-${v}`}
        label={cashiers.find((o) => o.value === cashier)?.label ?? cashier} value={cashier} options={cashiers} scroll
        icon={<UserStarIcon size={16} />}
        onChange={(value) => onFiltersChange({ ...filters, cashierId: value === ALL ? null : value })} />
      {!hideStatus && (
        <MenuChip testID={statusId} menuTestID={`${statusId}-menu`} optionTestID={(v) => `${statusId}-option-${v}`}
          label={statusOptions.find((o) => o.value === filters.status)?.label ?? filters.status} value={filters.status} options={statusOptions}
          icon={<ShoppingCartCheckIcon size={16} />}
          onChange={(status) => onFiltersChange({ ...filters, status })} />
      )}
      {accessory}
      {!hideRegister && (
        <MenuChip testID={registerId} menuTestID={`${registerId}-menu`} optionTestID={(v) => `${registerId}-option-${v}`}
          label={registers.find((o) => o.value === register)?.label ?? register} value={register} options={registers} scroll
          icon={<CashRegisterIcon size={16} />}
          onChange={(value) => onFiltersChange({ ...filters, registerId: value === ALL ? null : value })} />
      )}
    </View>
  );
  return wide ? (
    <View testID={`${testIDPrefix}-filters`} className="flex-row items-center gap-2">
      <View testID={`${testIDPrefix}-filters-top`} className="shrink-0 flex-row items-center gap-2">{period}</View>
      {chips}{end}
    </View>
  ) : (
    <View testID={`${testIDPrefix}-filters`} className="gap-2">
      <View testID={`${testIDPrefix}-filters-top`} className="flex-row items-center gap-2">{period}{end}</View>
      {chips}
    </View>
  );
}
