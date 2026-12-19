/**
 * The Sales room's hero: the period's gross, its change against the comparison period and a
 * chart of both, daily or hourly when `figures.hourly` is set. Port of WCPOS v2 `screens/main/reports/hero/index.tsx` (`Difference`, the
 * companions Orders · Average order · Items) and the comparison labels of its `LEDGER.md`.
 * The bars are Views with theme token classes, so the chart takes its colours from the theme.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { daysOf, presetRange, type SalesFigures } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { spacePressProps } from '../lib/space-press';
import { Card } from '../ui/card';
import { WIDE_MIN_WIDTH } from './date-range-menu';
import { dayLabel, type SalesFilters } from './filters-bar';

export interface SalesHeroProps {
  figures: SalesFigures;
  filters: SalesFilters;
  onFiltersChange: (next: SalesFilters) => void;
  currency: string;
  /** The chart: 'period' (default) draws each hour's or day's gross; 'running' draws the running total from the
   *  period's start. Omit it and the hero keeps the mode itself. Display only: the figures never change. */
  chartMode?: 'period' | 'running';
  /** Called with the mode pressed in the hero's chart toggle (not called for the mode already shown). */
  onChartModeChange?: (mode: 'period' | 'running') => void;
  /** The store's IANA zone, or 'device' (default). With `now`, it decides whether the shown day is today. */
  timezone?: string;
  /** The clock a live day's chart is cut at; defaults to the current time. */
  now?: () => Date;
}

const NO_COMPARISON = '—';
const signed = (diff: number, format: (n: number) => string) =>
  diff === 0 ? '±0' : `${diff > 0 ? '+' : '−'}${format(Math.abs(diff))}`;

/** A change against the comparison, or `—` when there is nothing to compare with. */
function Difference({ testID, text, diff, suffix }: { testID: string; text?: string; diff: number; suffix?: string }): JSX.Element {
  const t = useT();
  const tone = text === undefined || diff === 0 ? 'text-muted-foreground' : diff > 0 ? 'text-success' : 'text-destructive';
  return (
    <Text testID={testID} className={cn('text-sm font-semibold', tone)} accessibilityLabel={text === undefined ? t('hero.no_comparison') : undefined}>
      {text === undefined ? NO_COMPARISON : suffix ? `${text} ${suffix}` : text}
    </Text>
  );
}

/** A custom range compares as pos `comparisonRange` does by day count: a day, a week (up to 7) or a month. */
const customDays = (filters: SalesFilters) => (filters.preset === 'custom' ? daysOf(filters.range).length : 0);

function compareLabel(filters: SalesFilters, t: ReturnType<typeof useT>, locale: string): string {
  const days = customDays(filters);
  if (filters.preset === 'thisWeek' || filters.preset === 'lastWeek' || (days > 1 && days <= 7)) return t('hero.vs_week_before');
  if (filters.preset === 'thisMonth' || filters.preset === 'lastMonth' || days > 7) return t('hero.vs_month_before');
  if (filters.compare === 'previous') return t('hero.vs_yesterday');
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${filters.range.from}T00:00:00Z`));
  return t('hero.vs_last_weekday', { weekday });
}

// Mirrors pos `hourOf` for the store's wall-clock hour.
function hourIn(date: Date, timezone: string): number {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone === 'device' ? undefined : timezone, hour: '2-digit', hour12: false,
  });
  return Number(format.formatToParts(date).find((part) => part.type === 'hour')!.value) % 24;
}

export function SalesHero({ figures, filters, onFiltersChange, currency, chartMode, onChartModeChange, timezone, now }: SalesHeroProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const [mode, setMode] = useState<'period' | 'running'>('period');
  const shownMode = chartMode ?? mode;
  const modeRefs = { period: useRef<View>(null), running: useRef<View>(null) };
  const chooseMode = (next: typeof shownMode) => {
    if (next === shownMode) return;
    setMode(next);
    onChartModeChange?.(next);
  };
  const compareControl = useRef<View>(null);
  const pill = useRef<View>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const periodKey = `${filters.preset}|${filters.range.from}|${filters.range.to}`;
  const [previousPeriod, setPreviousPeriod] = useState(periodKey);
  if (previousPeriod !== periodKey) {
    setPreviousPeriod(periodKey);
    setCompareOpen(false);
  }
  useEffect(() => {
    if (!compareOpen || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(compareControl.current as unknown as HTMLElement | null)?.contains(document.activeElement)) return;
      setCompareOpen(false);
      (pill.current as unknown as { focus?: () => void } | null)?.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [compareOpen]);
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals, hourly } = figures;
  const series = hourly ?? figures.series;
  const clock = (now ?? (() => new Date()))();
  const live = !!hourly && filters.range.from === filters.range.to && filters.range.from === presetRange('today', clock, timezone ?? 'device').from;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, [live]);
  const currentHour = live ? hourIn(clock, timezone ?? 'device') : undefined;
  const currentSeries = currentHour === undefined ? series : series.filter((point) => !('hour' in point) || point.hour <= currentHour);
  const before = figures.comparison && figures.comparison.totals.orderCount > 0 ? figures.comparison.totals : undefined;
  const label = compareLabel(filters, t, locale);
  const grossDiff = before ? totals.grossMinor - before.grossMinor : 0;
  const pct = before && before.grossMinor !== 0 ? Math.round((grossDiff / before.grossMinor) * 1000) / 10 : undefined;
  const companions = [
    { id: 'orders', name: t('hero.orders'), value: totals.orderCount, prev: before?.orderCount, format: String },
    { id: 'average', name: t('hero.average_order'), value: totals.averageMinor, prev: before?.averageMinor, format: money },
    { id: 'items', name: t('hero.items'), value: totals.items, prev: before?.items, format: String },
  ];
  const compareSeries = (hourly ? figures.comparison?.hourly : figures.comparison?.series) ?? [];
  const axisLabel = (point: (typeof series)[number]) => 'hour' in point ? `${String(point.hour).padStart(2, '0')}:00` : dayLabel(point.day, locale);
  const [values, compareValues] = [currentSeries, compareSeries].map((points) => {
    let running = 0;
    return points.map(({ grossMinor }) => {
      if (shownMode === 'period') return grossMinor;
      running += grossMinor;
      return running;
    });
  });
  const max = Math.max(0, ...values, ...compareValues);
  const height = (gross: number) => `${max > 0 ? (Math.max(0, gross) / max) * 100 : 0}%` as const;
  const oneDay = filters.preset === 'today' || filters.preset === 'yesterday' || customDays(filters) === 1;

  const figureRow = (
    <View testID="hero-figures" className={wide ? 'flex-row items-center justify-between gap-6' : 'gap-5'}>
      <View testID="hero-figure" className="gap-1">
        <Text testID="hero-total" className="text-4xl font-bold text-foreground tabular-nums">{money(totals.grossMinor)}</Text>
        <Difference testID="hero-delta" diff={pct ?? 0} suffix={label}
          text={pct === undefined ? undefined : pct === 0 ? '±0%' : signed(pct, (n) => `${n.toFixed(1)}%`)} />
      </View>
      <View testID="hero-companions" className={cn('flex-row gap-4', wide && 'flex-1')}>
        {companions.map(({ id, name, value, prev, format }) => (
          <View key={id} className="min-w-0 flex-1 gap-1">
            <Text className="text-sm text-muted-foreground">{name}</Text>
            <Text testID={`hero-${id}`} className="text-2xl font-semibold text-foreground tabular-nums">{format(value)}</Text>
            <Difference testID={`hero-${id}-delta`} diff={prev === undefined ? 0 : value - prev}
              text={prev === undefined ? undefined : signed(value - prev, format)} />
          </View>
        ))}
      </View>
    </View>
  );

  const comparison = oneDay ? (
    <View ref={compareControl} className="gap-1 self-start">
      <Pressable ref={pill} testID="hero-compare" accessibilityRole="button" accessibilityState={{ expanded: compareOpen }} aria-expanded={compareOpen}
        onPress={() => setCompareOpen(!compareOpen)}
        className="min-h-11 flex-row items-center self-start rounded-full border border-border bg-card px-3 active:opacity-80">
        <Text className="text-base text-foreground">{label}</Text>
      </Pressable>
      {compareOpen && (
        <View testID="hero-compare-menu" className="rounded-md border border-border bg-card py-1">
          {(['previous', 'week'] as const).map((compare) => {
            const choose = () => {
              setCompareOpen(false);
              if (compare !== filters.compare) onFiltersChange({ ...filters, compare });
              (pill.current as unknown as { focus?: () => void } | null)?.focus?.();
            };
            return <Pressable key={compare} testID={`hero-compare-${compare}`} accessibilityRole="radio"
              accessibilityState={{ checked: filters.compare === compare }} aria-checked={filters.compare === compare}
              onPress={choose} {...spacePressProps(choose)}
              className={cn('px-3 py-2', filters.compare === compare && 'bg-muted')}>
              <Text className="text-base text-foreground">{compareLabel({ ...filters, compare }, t, locale)}</Text>
            </Pressable>;
          })}
        </View>
      )}
    </View>
  ) : (
    <View testID="hero-compare" className="min-h-11 flex-row items-center self-start rounded-full border border-border bg-card px-3 opacity-60">
      <Text className="text-base text-foreground">{label}</Text>
    </View>
  );

  return (
    <Card testID="sales-hero" className="gap-5 p-4">
      {figureRow}
      <View testID="hero-controls" className={wide ? 'flex-row items-start justify-between gap-2' : 'gap-3'}>
        {comparison}
        <View testID="hero-chart-toggle" role="radiogroup" accessibilityLabel={t('hero.chart_mode')}
          className={cn('min-h-11 flex-row overflow-hidden rounded-lg border border-border bg-card', wide ? 'w-72' : 'w-full')}>
          {(['period', 'running'] as const).map((option) => {
            const selected = shownMode === option;
            const second = option === 'running';
            const choose = () => chooseMode(option);
            const onKeyDown = Platform.OS === 'web' ? (event: KeyboardEvent) => {
              if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                return spacePressProps(choose).onKeyDown?.(event);
              }
              event.preventDefault();
              const next = event.key === 'Home' ? 'period' : event.key === 'End' ? 'running' : second ? 'period' : 'running';
              chooseMode(next);
              modeRefs[next].current?.focus();
            } : undefined;
            return (
              <Pressable key={option} testID={`hero-chart-toggle-${option}`} role="radio" aria-checked={selected}
                ref={modeRefs[option]} tabIndex={selected ? 0 : -1}
                accessibilityState={{ checked: selected }} onPress={choose} {...{ onKeyDown }}
                className={cn('min-h-11 flex-1 items-center justify-center px-3 py-1.5', second && 'border-l border-border', selected && 'bg-selected')}>
                <Text className={cn('text-base font-medium', selected ? 'text-selected-foreground' : 'text-muted-foreground')}>
                  {second ? t('hero.running_total') : hourly ? t('hero.by_hour') : t('hero.by_day')}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View testID="hero-chart" className="h-56 flex-row items-end gap-1">
        {series.map((point, i) => (
          <View key={'hour' in point ? point.hour : point.day} className="h-full flex-1 flex-row items-end gap-0.5">
            {compareSeries[i] && (
              <View testID={`hero-bar-compare-${i}`} className="flex-1 rounded-sm bg-muted-foreground opacity-30"
                style={{ height: height(compareValues[i]) }} />
            )}
            {values[i] !== undefined ? (
              <View testID={`hero-bar-${i}`} className="flex-1 rounded-sm bg-primary" style={{ height: height(values[i]) }} />
            ) : (
              <View testID={`hero-bar-slot-${i}`} className="flex-1" />
            )}
          </View>
        ))}
      </View>
      {series.length > 0 && (
        <View className="flex-row justify-between">
          <Text testID="hero-axis-start" className="text-xs text-muted-foreground">{axisLabel(series[0])}</Text>
          {series.length > 1 && <Text testID="hero-axis-end" className="text-xs text-muted-foreground">{axisLabel(series[series.length - 1])}</Text>}
        </View>
      )}
    </Card>
  );
}
