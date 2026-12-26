/**
 * The Reports period menu: the date presets beside a range calendar, for a custom range. Port of
 * WCPOS v2 `screens/main/reports/date-button.tsx` without its Pro licence locks; copy is v2's
 * English (`core.json`). Presets are worked out in store time by pos `presetRange`.
 */
import { useState, type JSX } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { DATE_PRESETS, presetRange, type DatePreset, type DayRange, type StoreDay } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { ChevronDownIcon } from '../ui';
import { Calendar } from '../ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';

export interface DateRangeMenuProps {
  value: { preset: DatePreset | 'custom'; range: DayRange };
  /** Called on a preset row (immediately) and on Done (the custom range). */
  onChange: (next: { preset: DatePreset | 'custom'; range: DayRange }) => void;
  /** IANA zone of the store, or 'device'. */
  timezone: string;
  /** The clock presets and today are worked out from; defaults to the time of the press. */
  now?: () => Date;
  /** The earliest store day the data covers; the calendar's min. Omitted: no min. */
  earliestDay?: StoreDay;
  testID?: string;
}

const PRESET_KEYS: Record<DatePreset, string> = {
  today: 'date_range.preset_today', yesterday: 'date_range.preset_yesterday', thisWeek: 'date_range.preset_this_week',
  lastWeek: 'date_range.preset_last_week', thisMonth: 'date_range.preset_this_month', lastMonth: 'date_range.preset_last_month',
};
// v2's phone boundary (app-shell.tsx); below it the presets stack above the calendar.
export const WIDE_MIN_WIDTH = 768;
// v2's phone sheet cap (SHEET_CAP, max-h-[92%]); a taller popover scrolls its body and keeps Done in view.
export const POPOVER_HEIGHT_CAP = 0.92;

const format = (day: string, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
/** A store day in the app's language, in v2's fixed day-month order (`10 Nov`). */
export const dayLabel = (day: string, locale: string): string =>
  `${String(Number(day.slice(8, 10)))} ${format(day, locale, { month: 'short' })}`;
/** A range in the app's language, in v2's fixed order (`10 Nov`, `3–10 Nov` or `28 Oct – 3 Nov`). */
export function rangeLabel({ from, to }: DayRange, locale: string): string {
  if (from === to) return dayLabel(from, locale);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${String(Number(from.slice(8, 10)))}–${dayLabel(to, locale)}`;
  return `${dayLabel(from, locale)} – ${dayLabel(to, locale)}`;
}

/** The trigger's dates in the app's language follow v2's patterns (`November`, `Wed 11 Nov` or `rangeLabel`). */
function periodDates(preset: DatePreset | 'custom', range: DayRange, locale: string): string {
  if (preset === 'thisMonth' || preset === 'lastMonth') return format(range.from, locale, { month: 'long' });
  if (range.from === range.to) return `${format(range.from, locale, { weekday: 'short' })} ${dayLabel(range.from, locale)}`;
  return rangeLabel(range, locale);
}

export function DatePresetList({ testID, selected, onChoose, className, layout = 'column' }: {
  testID: string; selected?: DatePreset; onChoose: (preset: DatePreset) => void; className?: string;
  layout?: 'column' | 'row';
}): JSX.Element {
  const t = useT();
  if (layout === 'row') return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID={`${testID}-presets`}
      className={className} contentContainerClassName="flex-row items-center gap-2 px-2 py-1">
      {DATE_PRESETS.map((preset) => {
        const active = selected === preset;
        return (
          <Pressable key={preset} testID={`${testID}-${preset}`} accessibilityRole="button"
            // v2 Chip: a toggle button is aria-pressed on web (aria-selected is not allowed on role button); accessibilityState.selected is the native announcement.
            accessibilityState={{ selected: active }} aria-pressed={active} onPress={() => onChoose(preset)}
            className={cn('min-h-11 justify-center rounded-full border px-3 active:opacity-80', active ? 'border-selected bg-selected' : 'border-border bg-card')}>
            <Text className={cn('text-base', active ? 'font-medium text-selected-foreground' : 'text-foreground')}>{t(PRESET_KEYS[preset])}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
  return (
    <View className={cn('gap-0.5', className)}>
      {DATE_PRESETS.map((preset) => {
        const active = selected === preset;
        return (
          <Pressable key={preset} testID={`${testID}-${preset}`} accessibilityRole="button"
            accessibilityState={{ selected: active }} aria-pressed={active} onPress={() => onChoose(preset)}
            className={cn('rounded-md px-2 py-2 active:bg-accent', active && 'bg-muted')}>
            <Text className={cn('text-base text-foreground', active && 'font-medium')}>{t(PRESET_KEYS[preset])}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function DateRangeMenu({
  value, onChange, timezone, now, earliestDay, testID = 'reports-period',
}: DateRangeMenuProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DayRange>(value.range);
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE_MIN_WIDTH;
  const clock = () => (now ?? (() => new Date()))();
  const today = presetRange('today', clock(), timezone).from;
  const openChange = (next: boolean) => {
    if (next) setDraft(value.range);
    setOpen(next);
  };
  const choose = (preset: DatePreset) => {
    setOpen(false);
    onChange({ preset, range: presetRange(preset, clock(), timezone) });
  };
  const done = () => {
    const at = clock();
    const preset = DATE_PRESETS.find((key) => {
      const range = presetRange(key, at, timezone);
      return range.from === draft.from && range.to === draft.to;
    });
    setOpen(false);
    onChange({ preset: preset ?? 'custom', range: draft });
  };
  const label = value.preset === 'custom' ? t('date_range.custom') : t(PRESET_KEYS[value.preset]);
  const full = t('date_range.trigger', { preset: label, range: periodDates(value.preset, value.range, locale) });

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger testID={testID} accessibilityRole="button"
        className="min-h-11 flex-row items-center gap-1 rounded-md px-1 active:opacity-80">
        {/* v2 parity: 14 px (text-base), as v2's DateButton and preset MenuRows */}
        <Text className="text-base" numberOfLines={1}>
          {full.startsWith(label) ? <>
            <Text testID={`${testID}-preset`} className="font-semibold text-foreground">{label}</Text>
            <Text testID={`${testID}-range`} className="text-muted-foreground">{full.slice(label.length)}</Text>
          </> : <Text testID={`${testID}-range`} className="text-muted-foreground">{full}</Text>}
        </Text>
        <ChevronDownIcon size={16} testID={`${testID}-chevron`} className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent testID={`${testID}-menu`} align="start" className="p-0"
        sheetScroll={false} overlayTestID={`${testID}-scrim`}
        style={{ width: wide ? Math.min(556, width) : Math.min(360, width), maxHeight: Math.floor(height * POPOVER_HEIGHT_CAP) }}>
        <ScrollView testID={`${testID}-body`} style={{ flexGrow: 0, flexShrink: 1 }}>
        {!wide && <DatePresetList layout="row" testID={testID} selected={value.preset === 'custom' ? undefined : value.preset} onChoose={choose} />}
        <View className={cn(wide && 'flex-row w-full max-w-[556px] self-center')}>
          {wide && <View className="gap-0.5 p-2 w-48 shrink-0">
            <Text className="px-2 py-1 text-xs font-medium text-muted-foreground">{t('date_range.heading')}</Text>
            <DatePresetList testID={testID} selected={value.preset === 'custom' ? undefined : value.preset} onChoose={choose} />
          </View>}
          <View className={wide ? 'flex-1 p-2' : 'w-full max-w-[360px] self-center py-2'}>
            <Calendar testID={`${testID}-calendar`} mode="range" value={draft} onChange={setDraft}
              today={today} max={today} min={earliestDay} locale={locale} />
          </View>
        </View>
        </ScrollView>
        <View className="flex-row items-center gap-2 border-t border-border p-2">
          <Text className="flex-1 text-base text-muted-foreground">{t('date_range.hint')}</Text>
          <Pressable testID={`${testID}-apply`} accessibilityRole="button" onPress={done}
            className="h-11 justify-center rounded-md bg-primary px-4 active:opacity-90">
            <Text className="text-base font-medium text-primary-foreground">{t('common.done')}</Text>
          </Pressable>
        </View>
      </PopoverContent>
    </Popover>
  );
}
