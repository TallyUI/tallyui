import { Fragment, useState, type JSX, type ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { minorUnitDigits, useFormatMoney } from '@tallyui/core';
import { presetRange, settledOf, varianceText } from '@tallyui/pos';
import { useIntlLocale, useT } from '../i18n';
import { varianceWord } from '../register/register-count';
import { useRowChevronSize } from '../scale/sort-icon-size';
import { Badge, badgeTextVariants } from '../ui/badge';
import { Card } from '../ui/card';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { ListRow } from '../ui/list-row';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import { Text } from '../ui/text';
import { cashDifference } from './cash-difference';
import { WIDE_MIN_WIDTH, type ClosureRow } from './closure-rows';

export type ClosureFilter = 'all' | 'open' | 'closed';

export interface ClosureListProps {
  rows: readonly ClosureRow[];
  currency: string;
  timezone: string;
  now?: () => Date;
  openSessions?: number;
  sessionRows?: ReactNode;
  scopeFrom?: string;
  scopeTo?: string;
  scopeDay?: string;
  status?: ReactNode;
  footer?: ReactNode;
  showEmpty?: boolean;
  unknown?: boolean;
  filter?: ClosureFilter;
  onFilterChange?: (filter: ClosureFilter) => void;
  onSelect?: (row: ClosureRow) => void;
}

export function ClosureList({ rows, currency, timezone, now = () => new Date(), openSessions = 0,
  sessionRows, scopeFrom, scopeTo, scopeDay, status, footer, showEmpty = true, unknown,
  filter: controlledFilter, onFilterChange, onSelect }: ClosureListProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const rowChevronSize = useRowChevronSize();
  const [localFilter, setLocalFilter] = useState<ClosureFilter>('all');
  const filter = controlledFilter ?? localFilter;
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const at = now();
  const today = presetRange('today', at, timezone).from;
  const yesterday = presetRange('yesterday', at, timezone).from;
  const inPeriod = !scopeFrom || !scopeTo || (scopeFrom <= today && today <= scopeTo);
  const openCount = inPeriod ? openSessions : 0;
  const count = rows.length + openCount;
  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(timezone === 'device' ? {} : { timeZone: timezone }) });
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const digits = minorUnitDigits(currency);
  const formatMajor = (major: number) => money(Math.round(major * 10 ** digits));

  const groups = new Map<string, { row: ClosureRow; figures: ReturnType<typeof settledOf> }[]>();
  for (const row of [...rows].sort((first, second) => second.day.localeCompare(first.day))) {
    const entry = { row, figures: row.closure.currencyMismatch ? null : settledOf(row.closure) };
    const group = groups.get(row.day);
    if (group) group.push(entry);
    else groups.set(row.day, [entry]);
  }
  const resultTone = (diff: number) => diff < 0 ? 'text-destructive' : diff > 0 ? 'text-success' : 'text-muted-foreground';
  const dayTone = (diff: number) => diff < 0 ? 'text-destructive-text' : resultTone(diff);
  const dayHeading = (day: string) => {
    const parsed = new Date(`${day}T00:00:00Z`);
    const longDate = !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === day ? date.format(parsed) : day;
    const entries = groups.get(day) ?? [];
    const dayFigures = entries.filter(({ row }) => !row.closure.currencyMismatch).map(({ figures }) => figures);
    const left = entries.length - dayFigures.length;
    let counted = 0, diff = 0;
    let summary: string | undefined;
    if (dayFigures.length > 0 && dayFigures.every((figures) => figures !== null)) {
      for (const figures of dayFigures) {
        counted += figures.counted.cash ?? 0;
        diff += cashDifference(figures);
      }
      summary = varianceText(diff, digits, formatMajor, (key) => varianceWord(key, t));
    }
    return (
      <View testID={`closure-day-${day}`} className="flex-row items-center justify-between bg-muted px-3 py-2">
        <Text>{day === today ? t('closures.today') : day === yesterday ? t('closures.yesterday') : longDate}</Text>
        {summary && <Text className="text-muted-foreground tabular-nums">{`${t('closures.day_counted', { amount: money(counted) })}${t('common.detail_separator')}`}<Text className={dayTone(diff)}>{summary}</Text>{left > 0 && t('common.detail_separator')}{left > 0 && t('closures.left_out', { count: left })}</Text>}
        {!summary && left > 0 && <Text className="text-muted-foreground">{t('closures.left_out', { count: left })}</Text>}
      </View>
    );
  };

  return (
    <Card testID="closure-list">
      <View className="flex-row items-center justify-between px-3 py-2">
        <Tabs value={filter} onValueChange={(value) => {
          setLocalFilter(value as ClosureFilter);
          onFilterChange?.(value as ClosureFilter);
        }}>
          <TabsList>{(['all', 'open', 'closed'] as const).map((value) => (
            <TabsTrigger key={value} value={value} testID={`closures-filter-${value}`}>
              <Text>{t(value === 'all' ? 'closures.filter_all' : value === 'open' ? 'closures.filter_open' : 'closures.filter_closed')}</Text>
            </TabsTrigger>
          ))}</TabsList>
        </Tabs>
        {!unknown && <Text className="text-muted-foreground">{t('closures.sessions_count', { count })}</Text>}
      </View>
      {wide && <View testID="closures-head" className="flex-row items-center gap-3 px-3 py-2">
        <Text className="flex-1">{t('closures.col_closure')}</Text>
        {['closures.col_expected', 'closures.col_counted', 'closures.col_difference'].map((labelKey) => <Text key={labelKey} className="w-28 text-right">{t(labelKey)}</Text>)}
        <Text className="w-20 text-right">{t('closures.col_result')}</Text>
      </View>}
      {(openCount > 0 || groups.has(today)) && dayHeading(today)}
      <View style={filter === 'closed' || !inPeriod ? { display: 'none' } : undefined}>{sessionRows}</View>
      {scopeDay === today && !groups.has(today) && openCount > 0 && filter !== 'open' && (
        <ListRow size="sm"><Text className="text-muted-foreground">{t('closures.none_today')}</Text></ListRow>
      )}
      {status}
      {count === 0 && showEmpty && <Text testID="closures-empty" className="p-4">{t('closures.empty')}</Text>}
      {filter !== 'open' && renderDay(today)}
      {filter !== 'open' && Array.from(groups.keys(), (day) => day !== today && renderDay(day))}
      {footer}
    </Card>
  );

  function renderDay(day: string) {
    return (
      <Fragment key={day}>
        {day !== today && dayHeading(day)}
        {groups.get(day)?.map(
          ({ row, figures }) => {
            const { closure } = row;
            const { id } = closure;
            const expected = figures?.expected.cash ?? 0, counted = figures?.counted.cash ?? 0;
            const diff = figures ? cashDifference(figures) : 0;
            const word = t(diff < 0 ? 'closures.word_short' : diff > 0 ? 'closures.word_over' : 'closures.word_exact');
            const tone = resultTone(diff);
            const tint = diff < 0 ? 'bg-destructive/15' : diff > 0 ? 'bg-success/15' : 'bg-muted';
            const result = figures && <Badge testID={`closure-result-${id}`} className={tint}><Text className={`${badgeTextVariants()} ${dayTone(diff)}`}>{word}</Text></Badge>;
            const chevron = <ChevronRightIcon testID={`closure-chevron-${id}`} size={rowChevronSize} className="text-muted-foreground" />;
            const badge = row.unsynced ? t('closures.badge_unsynced') : closure.reason === 'store_switch' ? t('closures.badge_carried')
              : (closure.correctionsCount ?? closure.corrections?.length ?? 0) > 0 ? t('closures.badge_corrected') : null;
            const expectedText = figures ? money(expected) : '—', countedText = figures ? money(counted) : '—';
            const signed = figures ? `${diff < 0 ? '−' : diff > 0 ? '+' : ''}${money(Math.abs(diff))}` : '—';
            return (
              <ListRow key={id} testID={`closure-row-${id}`} disabled={row.unavailable} onPress={() => onSelect?.(row)}
                className="border-t border-b-0 px-4" bodyClassName="gap-1"
                trailing={wide ? <View className="flex-row items-center gap-3">
                  <Text testID={`closure-expected-${id}`} className="w-28 text-right text-muted-foreground tabular-nums">{expectedText}</Text>
                  <Text testID={`closure-counted-${id}`} className="w-28 text-right tabular-nums">{countedText}</Text>
                  <Text testID={`closure-difference-${id}`} className={`w-28 text-right tabular-nums ${tone}`}>{signed}</Text>
                  <View className="w-20 items-end">{result}</View>
                  {chevron}
                </View> : chevron}>
                <Text>{t('closures.row_title', { number: closure.number, register: row.registerName ?? closure.registerId.slice(0, 8) })}</Text>
                <Text className="text-muted-foreground">{t('closures.row_times', { opened: time.format(new Date(closure.openedAt)), closed: time.format(new Date(closure.closedAt)), closer: row.closerName ?? t('closures.unknown_cashier') })}</Text>
                {!wide && <Text testID={`closure-figures-${id}`} className="text-muted-foreground tabular-nums">{`${t('closures.row_figures', { expected: expectedText, counted: countedText })} `}<Text className={tone}>{signed}</Text></Text>}
                {closure.currencyMismatch && <Text testID={`closure-currency-${id}`} className="text-muted-foreground">
                  {t(closure.currencyMismatch === 'other' ? 'common.other_currency' : 'common.unknown_currency')}
                </Text>}
                {row.unavailable && <Text testID={`closure-unavailable-${id}`} className="text-muted-foreground">{t('closures.status_unavailable')}</Text>}
                {(badge || (!wide && result)) && <View className="flex-row items-center gap-2">
                  {!wide && result}
                  {badge && <Badge testID={`closure-badge-${id}`} className="bg-warning/15"><Text className={`${badgeTextVariants()} text-warning-text`}>{badge}</Text></Badge>}
                </View>}
              </ListRow>
            );
          },
        )}
      </Fragment>
    );
  }
}
