/**
 * The Orders screen's filter pills, in WCPOS v2's order: Status, Payment Method, Customer, Cashier, Store / Created
 * via, Register and Date range, with Clear all. Port of v2 `screens/main/orders/filter-bar.tsx` and its
 * `filter-bar/*-pill.tsx` (MIT, WCPOS); copy is v2's English (`core.json`). Presentational: the app passes the value,
 * the connector's `orderFilters` and every option list, so no platform's words live here.
 * `pillIcon` draws the app's glyph before a pill's label, as `ProductFilterBar`'s `chipIcon` does.
 */
import { Fragment, useState, type JSX, type ReactElement, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import type { OrderFilterField, PaymentKind } from '@tallyui/core';
import { DATE_PRESETS, presetRange, type DayRange, type OrderFilterValue } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Chip, ComboboxPill, labelOf, PillIcon, TRIGGER_RESET, type FilterOption } from '../filter/filter-pills';
import { useIntlLocale, useT } from '../i18n';
import { DatePresetList, POPOVER_HEIGHT_CAP, rangeLabel, WIDE_MIN_WIDTH } from '../reports/date-range-menu';
import { Button } from '../ui/button';
import { Calendar } from '../ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger } from '../ui/select';
import { Text as UIText } from '../ui/text';

export type OrderFilterOption = FilterOption;
/** The bar's pills, keyed for `pillIcon`. `store` is the Store / Created via pill. */
export type OrderFilterPill = 'status' | 'paymentMethod' | 'customer' | 'cashier' | 'store' | 'register' | 'date';
/** @deprecated Use `PaymentKind` from `@tallyui/core`; in core, `PaymentMethodKind` is the order's wire method. */
export type PaymentMethodKind = PaymentKind;
export interface OrderFilterBarProps {
  value: OrderFilterValue;
  onChange(next: OrderFilterValue): void;
  /** The connector's orderFilters. A pill shows only when its field is here (store pill: storeId or createdVia). */
  fields: readonly OrderFilterField[];
  /** What Clear all resets to and counts against (v2: cashier + store). Default {}. */
  initial?: OrderFilterValue;
  options?: {
    status?: OrderFilterOption[];
    /** Grouped by kind in this order, with a separator between groups: cash, card, stored_value, bank_transfer, other. */
    paymentMethod?: (OrderFilterOption & { kind?: PaymentKind })[];
    customer?: (OrderFilterOption & { secondaryLabel?: string })[];
    cashier?: OrderFilterOption[];
    register?: OrderFilterOption[];
    store?: OrderFilterOption[];
    createdVia?: OrderFilterOption[];
  };
  /** The customer and cashier pills search through these when given; otherwise they filter their options locally. */
  onCustomerSearch?(text: string): void;
  onCashierSearch?(text: string): void;
  /** The host must ignore calls while a page is loading or when there are no more pages. */
  onCustomerEndReached?(): void;
  /** An app glyph element drawn before a pill's label, TallyUI icons take the label's colour (primary when set), other icon sets keep their own. Null or absent draws none. */
  pillIcon?: (pill: OrderFilterPill) => ReactElement | null;
  /** IANA zone of the store, or 'device'. */
  timezone: string;
  now?: () => Date;
  testID?: string;
}

const KINDS: readonly PaymentKind[] = ['cash', 'card', 'stored_value', 'bank_transfer', 'other'];
const sameRange = (a?: DayRange, b?: DayRange) => a?.from === b?.from && a?.to === b?.to;
// Clear all counts pills, as v2 counts its filters: the store pill's two fields are one.
const SIMPLE = ['status', 'paymentMethod', 'customerId', 'cashierId', 'registerId'] as const;
const changedCount = (value: OrderFilterValue, initial: OrderFilterValue) =>
  SIMPLE.filter((key) => value[key] !== initial[key]).length
  + (value.storeId !== initial.storeId || value.createdVia !== initial.createdVia ? 1 : 0)
  + (sameRange(value.dateRange, initial.dateRange) ? 0 : 1);

function SelectPill({ id, offLabel, selected, onClear, icon, children }: {
  id: string; offLabel: string; selected?: OrderFilterOption; onClear: () => void; icon?: ReactNode; children: ReactNode;
}) {
  return (
    <Select value={selected}>
      <Chip id={id} on={!!selected} label={selected?.label ?? offLabel} onClear={onClear} icon={icon}
        trigger={(label) => <SelectTrigger testID={id} className={TRIGGER_RESET} chevron={false}>{label}</SelectTrigger>} />
      <SelectContent testID={`${id}-menu`}>{children}</SelectContent>
    </Select>
  );
}

function Item({ id, option, onPress }: { id: string; option: OrderFilterOption; onPress: () => void }) {
  return (
    <SelectItem testID={`${id}-${option.value}`} value={option.value} label={option.label} onPress={onPress}>
      <Text className="text-sm text-popover-foreground">{option.label}</Text>
    </SelectItem>
  );
}

function DatePill({ value, onPick, onClear, timezone, now = () => new Date(), icon }: {
  value?: DayRange; onPick: (range: DayRange) => void; onClear: () => void; timezone: string; now?: () => Date; icon?: ReactNode;
}) {
  const t = useT();
  const locale = useIntlLocale();
  const id = 'order-filter-date';
  const [open, setOpen] = useState(false);
  const at = now();
  const today = presetRange('today', at, timezone);
  const [draft, setDraft] = useState(value ?? today);
  const [calendarKey, setCalendarKey] = useState(0);
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE_MIN_WIDTH;
  const selected = DATE_PRESETS.find((preset) => sameRange(draft, presetRange(preset, at, timezone)));
  const label = !value ? t('order_filter_bar.date_range')
    : sameRange(value, today) ? t('order_filter_bar.today')
      : sameRange(value, presetRange('yesterday', at, timezone)) ? t('order_filter_bar.yesterday') : rangeLabel(value, locale);
  const openChange = (next: boolean) => {
    if (next) setDraft(value ?? presetRange('today', now(), timezone));
    setOpen(next);
  };
  const done = () => {
    setOpen(false);
    onPick(draft);
  };
  return (
    <Popover open={open} onOpenChange={openChange}>
      <Chip id={id} on={!!value} label={label} onClear={onClear} icon={icon}
        trigger={(text) => <PopoverTrigger testID={id} role="button" className="min-h-11 flex-row items-center web:focus:outline-none">{text}</PopoverTrigger>} />
      <PopoverContent testID={`${id}-popover`} align="start" className="w-auto p-2"
        sheetScroll={false} overlayTestID={`${id}-scrim`}
        style={{ maxHeight: Math.floor(height * POPOVER_HEIGHT_CAP) }}>
        <ScrollView testID={`${id}-body`} style={{ flexGrow: 0, flexShrink: 1 }}>
        <View className={cn(wide && 'flex-row self-center')}>
          <DatePresetList testID={id} selected={selected} layout={wide ? 'column' : 'row'} className={wide ? 'p-1 w-40 shrink-0' : 'pb-1'}
            onChoose={(preset) => {
              setDraft(presetRange(preset, at, timezone));
              setCalendarKey((key) => key + 1); // Show the preset's starting month and reset any first tap.
            }} />
          <View className={wide ? 'pl-2' : 'w-full max-w-[360px] self-center'}>
            <Calendar key={calendarKey} testID={`${id}-calendar`} mode="range" value={draft} onChange={setDraft} today={today.from} max={today.from} locale={locale} />
          </View>
        </View>
        </ScrollView>
        <View className="flex-row justify-end pt-2">
          {/* v2 parity: Done at text-base (14 px), as v2's default Button and the preset rows */}
          <Pressable testID={`${id}-done`} accessibilityRole="button" onPress={done}
            className="h-11 justify-center rounded-md bg-primary px-4 active:opacity-90">
            <Text className="text-base font-medium text-primary-foreground">{t('common.done')}</Text>
          </Pressable>
        </View>
      </PopoverContent>
    </Popover>
  );
}

export function OrderFilterBar({
  value, onChange, fields, initial = {}, options = {}, onCustomerSearch, onCashierSearch, onCustomerEndReached, pillIcon, timezone, now,
  testID = 'order-filter-bar',
}: OrderFilterBarProps): JSX.Element {
  const t = useT();
  const has = (field: OrderFilterField) => fields.includes(field);
  const iconFor = (pill: OrderFilterPill, on: boolean) => {
    const node = pillIcon?.(pill);
    return node ? <PillIcon testID={`pill-icon-${pill}`} on={on}>{node}</PillIcon> : null;
  };
  const set = (patch: OrderFilterValue) => onChange({ ...value, ...patch });
  const option = (list: OrderFilterOption[] | undefined, v: string | undefined) => (v === undefined ? undefined : { value: v, label: labelOf(list, v) });
  const changed = changedCount(value, initial);
  const payment = options.paymentMethod ?? [];
  const paymentGroups = KINDS.map((kind) => payment.filter((o) => (o.kind ?? 'other') === kind)).filter((group) => group.length > 0);
  const viaGroup = has('createdVia') ? options.createdVia ?? [] : [];
  const storeGroup = has('storeId') ? options.store ?? [] : [];
  const storeSelected = value.storeId !== undefined ? option(options.store, value.storeId) : option(options.createdVia, value.createdVia);
  const customers = options.customer ?? [];
  const cashiers = options.cashier ?? [];

  return (
    <View testID={testID} className="flex-row items-center">
      <ScrollView testID={`${testID}-scroller`} horizontal showsHorizontalScrollIndicator={false}
        className="flex-1" contentContainerClassName="flex-row items-center gap-2">
        {has('status') && options.status?.length ? (
          <SelectPill id="order-filter-status" offLabel={t('order_filter_bar.status')} selected={option(options.status, value.status)}
            icon={iconFor('status', value.status !== undefined)} onClear={() => set({ status: undefined })}>
            {options.status.map((o) => <Item key={o.value} id="order-filter-status" option={o} onPress={() => set({ status: o.value })} />)}
          </SelectPill>
        ) : null}
        {has('paymentMethod') ? (
          <SelectPill id="order-filter-payment-method" offLabel={t('order_filter_bar.payment_method')} selected={option(payment, value.paymentMethod)}
            icon={iconFor('paymentMethod', value.paymentMethod !== undefined)} onClear={() => set({ paymentMethod: undefined })}>
            {paymentGroups.length === 0 ? (
              <Text className="px-2 py-1.5 text-sm text-muted-foreground">{t('order_filter_bar.no_payment_methods')}</Text>
            ) : paymentGroups.map((group, i) => (
              <Fragment key={group[0].kind ?? 'other'}>
                {i > 0 ? <SelectSeparator testID="order-filter-payment-method-separator" /> : null}
                <SelectGroup>
                  {group.map((o) => <Item key={o.value} id="order-filter-payment-method" option={o} onPress={() => set({ paymentMethod: o.value })} />)}
                </SelectGroup>
              </Fragment>
            ))}
          </SelectPill>
        ) : null}
        {has('customerId') && (customers.length > 0 || onCustomerSearch) ? (
          <ComboboxPill id="order-filter-customer" offLabel={t('order_filter_bar.select_customer')} placeholder={t('common.search_customers')} value={value.customerId}
            customer onEndReached={onCustomerEndReached}
            options={customers} onSearch={onCustomerSearch} onPick={(v) => set({ customerId: v })} onClear={() => set({ customerId: undefined })}
            icon={iconFor('customer', value.customerId !== undefined)} />
        ) : null}
        {has('cashierId') && (cashiers.length > 0 || onCashierSearch) ? (
          <ComboboxPill id="order-filter-cashier" offLabel={t('order_filter_bar.select_cashier')} placeholder={t('order_filter_bar.search_cashiers')} value={value.cashierId}
            options={cashiers} onSearch={onCashierSearch} onPick={(v) => set({ cashierId: v })} onClear={() => set({ cashierId: undefined })}
            icon={iconFor('cashier', value.cashierId !== undefined)} />
        ) : null}
        {viaGroup.length > 0 || storeGroup.length > 0 ? (
          <SelectPill id="order-filter-store" offLabel={t('order_filter_bar.created_via')} selected={storeSelected}
            icon={iconFor('store', !!storeSelected)} onClear={() => set({ storeId: undefined, createdVia: undefined })}>
            {viaGroup.length > 0 ? (
              <SelectGroup testID="order-filter-store-created-via">
                <SelectLabel className="pl-2">{t('order_filter_bar.created_via')}</SelectLabel>
                {viaGroup.map((o) => <Item key={o.value} id="order-filter-store" option={o} onPress={() => set({ createdVia: o.value, storeId: undefined })} />)}
              </SelectGroup>
            ) : null}
            {viaGroup.length > 0 && storeGroup.length > 0 ? <SelectSeparator /> : null}
            {storeGroup.length > 0 ? (
              <SelectGroup testID="order-filter-store-stores">
                <SelectLabel className="pl-2">{t('order_filter_bar.store')}</SelectLabel>
                {storeGroup.map((o) => <Item key={o.value} id="order-filter-store" option={o} onPress={() => set({ storeId: o.value, createdVia: undefined })} />)}
              </SelectGroup>
            ) : null}
          </SelectPill>
        ) : null}
        {has('registerId') && options.register?.length ? (
          <SelectPill id="order-filter-register" offLabel={t('order_filter_bar.select_register')} selected={option(options.register, value.registerId)}
            icon={iconFor('register', value.registerId !== undefined)} onClear={() => set({ registerId: undefined })}>
            {options.register.map((o) => <Item key={o.value} id="order-filter-register" option={o} onPress={() => set({ registerId: o.value })} />)}
          </SelectPill>
        ) : null}
        {has('dateRange') ? (
          <DatePill value={value.dateRange} onPick={(range) => set({ dateRange: range })} onClear={() => set({ dateRange: undefined })}
            timezone={timezone} now={now} icon={iconFor('date', !!value.dateRange)} />
        ) : null}
        {changed >= 2 ? (
          <Button variant="link" size="sm" testID="orders-filter-clear-all" onPress={() => onChange({ ...initial })}>
            <UIText>{t('order_filter_bar.clear_all')}</UIText>
          </Button>
        ) : null}
      </ScrollView>
    </View>
  );
}
