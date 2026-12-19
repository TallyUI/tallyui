import { useState, type JSX, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { presetRange } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { ListRow } from '../ui/list-row';
import { Text } from '../ui/text';
import { ClosureList, type ClosureFilter } from './closure-list';
import type { ClosureRow, OpenSessionRow } from './closure-rows';
import { ClosureStats } from './closure-stats';
import { closuresCsv } from './closures-csv';
import { SessionCard } from './session-card';

export type ClosuresStatus = 'loading' | 'ready' | 'unavailable' | 'denied' | 'error';
export interface ClosuresRoomProps {
  rows: readonly ClosureRow[];
  /** Open or counting tills in scope; each draws a SessionCard. */
  sessions?: readonly OpenSessionRow[];
  currency: string;
  timezone: string;
  now?: () => Date;
  /** The scope's first and last business days, YYYY-MM-DD. */
  scopeFrom: string;
  scopeTo: string;
  status: ClosuresStatus;
  /** More closures can be read: shows Load more, and the stats say partial. */
  hasMore?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
  blind?: boolean;
  /** Only sessions this cashier opened are drawn and counted. */
  cashierId?: string;
  /** The CSV's store column; otherwise the closure's store id. */
  storeName?: string;
  onSelect?: (row: ClosureRow) => void;
  /** The host's ClosurePanel for the selected row, rendered after the list. */
  panel?: ReactNode;
  /** Shows Export CSV; a rejection shows the export error. */
  onExportCsv?: (csv: string, filename: string) => void | Promise<void>;
  onPrintXReport?: (session: OpenSessionRow) => void | Promise<void>;
}

const statusKey = {
  loading: 'closures.status_loading', unavailable: 'closures.status_unavailable', denied: 'closures.status_denied', error: 'closures.status_error',
} as const;

export function ClosuresRoom({ rows, sessions = [], currency, timezone, now, scopeFrom, scopeTo, status,
  hasMore, onLoadMore, onRetry, blind, cashierId, storeName, onSelect, panel, onExportCsv, onPrintXReport }: ClosuresRoomProps): JSX.Element {
  const t = useT();
  const [filter, setFilter] = useState<ClosureFilter>('all');
  const [exportFailed, setExportFailed] = useState(false);
  const shown = sessions.filter(session => !cashierId || session.openedBy === cashierId);
  const unknown = status === 'unavailable';
  // A historical scope keeps its figures free of today's open tills, as v2's closure-list.
  const today = presetRange('today', (now ?? (() => new Date()))(), timezone).from;
  const inPeriod = scopeFrom <= today && today <= scopeTo;
  const exportRows = async () => {
    setExportFailed(false);
    try {
      await onExportCsv?.(closuresCsv(rows, { currency, storeName }), `closures-${scopeFrom}-${scopeTo}.csv`);
    } catch {
      setExportFailed(true);
    }
  };

  return (
    <View testID="reports-closures" className="min-h-0 flex-1">
      {/* v2 parity: 14 px, as v2's default outline Button */}
      {onExportCsv && <Button testID="closures-export" variant="outline" className="min-h-11"
        disabled={filter === 'open'} onPress={exportRows}><Text className="text-base">{t('closures.export_csv')}</Text></Button>}
      <ScrollView className="flex-1">
        {exportFailed && <Text testID="closures-export-error">{t('closures.export_failed')}</Text>}
        <ClosureStats rows={rows} sessions={inPeriod ? shown : []} currency={currency} blind={blind} partial={hasMore} unknown={unknown} />
        <ClosureList rows={rows} currency={currency} timezone={timezone} now={now} scopeFrom={scopeFrom} scopeTo={scopeTo}
          scopeDay={scopeFrom === scopeTo ? scopeFrom : undefined} unknown={unknown} showEmpty={status === 'ready'}
          filter={filter} onFilterChange={setFilter} onSelect={onSelect} openSessions={shown.length}
          sessionRows={shown.map(session => <SessionCard key={session.id} session={session} currency={currency} timezone={timezone}
            blind={blind} cashierId={cashierId} onPrintXReport={onPrintXReport && (() => onPrintXReport(session))} />)}
          status={status !== 'ready' && <ListRow size="sm">
            <Text testID={`closures-${status}`} className="text-muted-foreground">{t(statusKey[status])}</Text>
          </ListRow>}
          footer={(status === 'error' || hasMore) && <Button variant="outline" className="w-full"
            testID={status === 'error' ? 'closures-retry' : 'closures-load-more'} onPress={status === 'error' ? onRetry : onLoadMore}>
            <Text>{status === 'error' ? t('common.retry') : t('closures.load_more')}</Text>
          </Button>} />
      </ScrollView>
      {panel}
    </View>
  );
}
