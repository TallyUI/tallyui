import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { Button } from '../ui/button';
import { ListRow } from '../ui/list-row';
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

export function SessionCard({ session, currency, timezone, blind, cashierId, onPrintXReport }: SessionCardProps): JSX.Element | null {
  const formatMoney = useFormatMoney();
  const [printing, setPrinting] = useState(false);
  const [failed, setFailed] = useState(false);
  if ((session.status !== 'open' && session.status !== 'counting') ||
    (cashierId !== undefined && cashierId !== session.openedBy)) return null;

  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(timezone === 'device' ? {} : { timeZone: timezone }) });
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
            <Text className="text-xs text-muted-foreground">Expected</Text>
          </View>
        )}
        {onPrintXReport && (
          <Button testID="reports-session-print" variant="outline" size="sm" className="min-h-11"
            disabled={blind || printing} onPress={() => void print()}>
            <Text>Print X-report</Text>
          </Button>
        )}
      </>}>
        <Text><Text className="text-success">●</Text> Open · {session.registerName}</Text>
        <Text className="text-sm text-muted-foreground">
          {`since ${time.format(new Date(session.openedAt))} · ${session.openedByName ?? 'Cashier'}`}
          {session.sales !== undefined && ` · ${session.sales} ${session.sales === 1 ? 'sale' : 'sales'}`}
        </Text>
      </ListRow>
      {failed && <Text testID="session-print-error" className="text-destructive text-sm">Printing failed. Try again.</Text>}
    </>
  );
}
