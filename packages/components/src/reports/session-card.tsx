import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { useIntlLocale, useT } from '../i18n';
import { Button } from '../ui/button';
import { ListRow } from '../ui/list-row';
import { statusDotVariants } from '../ui/status-badge';
import { Text } from '../ui/text';
import type { OpenSessionRow } from './closure-rows';

export interface SessionCardProps {
  /** The bound register's session. */
  session: OpenSessionRow;
  /** ISO currency for the expected cash in minor units. */
  currency: string;
  /** Store time zone for the opening time, or 'device' for the device zone. */
  timezone: string;
  /** The cashier lacks the reports capability. */
  blind?: boolean;
  /** The room's cashier filter, matched against the opener. */
  cashierId?: string;
  /** Ask the host to print an X-report for the session. */
  onPrintXReport?: () => void | Promise<void>;
}

/**
 * One open or counting till as a reports row (WCPOS v2's closures-room session row): its status as a
 * status dot and word (green Open, amber Counting) at the title's size and the register name, since when and by whom, the sales
 * count, the expected drawer for a cashier who may see it, and Print X-report.
 */
export function SessionCard({ session, currency, timezone, blind, cashierId, onPrintXReport }: SessionCardProps): JSX.Element | null {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const [printing, setPrinting] = useState(false);
  const [failed, setFailed] = useState(false);
  if ((session.status !== 'open' && session.status !== 'counting') ||
    (cashierId !== undefined && cashierId !== session.openedBy)) return null;

  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(timezone === 'device' ? {} : { timeZone: timezone }) });
  const since = t('session_card.since', { time: time.format(new Date(session.openedAt)), cashier: session.openedByName ?? t('session_card.cashier_fallback') });
  const print = async () => {
    setPrinting(true);
    setFailed(false);
    try {
      await onPrintXReport?.();
    } catch {
      setFailed(true);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <>
      <ListRow testID="reports-session-card" className="bg-background" trailing={<>
        {!blind && session.expectedMinor !== undefined && (
          <View className="items-end">
            <Text testID="session-expected" className="tabular-nums">{formatMoney({ amount: session.expectedMinor, currency })}</Text>
            <Text className="text-xs text-muted-foreground">{t('session_card.expected')}</Text>
          </View>
        )}
        {onPrintXReport && (
          <Button testID="reports-session-print" variant="outline" size="sm" className="min-h-11"
            disabled={blind || printing} onPress={() => void print()}>
            <Text>{t('session_card.print_x_report')}</Text>
          </Button>
        )}
      </>}>
        <View testID="session-status" className="flex-row items-center gap-1.5">
          <View aria-hidden className={statusDotVariants({ variant: session.status === 'counting' ? 'warning' : 'ok' })} />
          <Text className="shrink">{t('session_card.status_register', { status: session.status === 'counting' ? t('register.status_counting') : t('register.status_open'), register: session.registerName })}</Text>
        </View>
        <Text className="text-sm text-muted-foreground">
          {session.sales !== undefined ? t('session_card.since_sales', { since, sales: t('session_card.sales_count', { count: session.sales }) }) : since}
        </Text>
      </ListRow>
      {failed && <Text testID="session-print-error" className="text-destructive text-sm">{t('session_card.print_failed')}</Text>}
    </>
  );
}
