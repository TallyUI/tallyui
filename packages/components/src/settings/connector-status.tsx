import { Text, View, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

import { useT } from '../i18n';

export type ConnectionStatus = 'connected' | 'disconnected' | 'syncing' | 'error';

export interface ConnectorStatusProps extends Omit<ViewProps, 'children'> {
  name: string;
  status: ConnectionStatus;
  lastSync?: string;
  error?: string;
  className?: string;
  /** Products the sales channel doesn't sell (the calculated-price runner's `unreported`). Hidden when undefined or 0. */
  unsoldCount?: number;
  /** True when that count is from an older pass than the last failure (`!isFingerprintResultCurrent(state)`). */
  unsoldStale?: boolean;
  /** Overrides the line's catalogue text: `connector_status.unsold_one`/`_other`, or `connector_status.unsold_stale_one`/`_other` when stale. */
  formatUnsold?: (count: number, stale: boolean) => string;
}

// App wiring:
// const s = useObservable(runner.state$);
// <ConnectorStatus … unsoldCount={s.lastResult?.unreported} unsoldStale={!isFingerprintResultCurrent(s)} />

const STATUS_CONFIG: Record<ConnectionStatus, { label: string; dot: string; text: string }> = {
  connected: { label: 'connector_status.connected', dot: 'bg-success', text: 'text-success' },
  disconnected: { label: 'connector_status.disconnected', dot: 'bg-muted', text: 'text-muted-foreground' },
  syncing: { label: 'connector_status.syncing', dot: 'bg-info', text: 'text-info' },
  error: { label: 'connector_status.error', dot: 'bg-destructive', text: 'text-destructive' },
};

export function ConnectorStatus({
  name,
  status,
  lastSync,
  error,
  className,
  unsoldCount,
  unsoldStale,
  formatUnsold,
  ...viewProps
}: ConnectorStatusProps) {
  const t = useT();
  const config = STATUS_CONFIG[status];

  return (
    <View className={cn('gap-2 rounded-lg border border-border bg-card p-3', className)} {...viewProps}>
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold text-foreground">{name}</Text>
        <View className="flex-row items-center gap-1.5">
          <View className={cn('h-2 w-2 rounded-full', config.dot)} />
          <Text className={cn('text-xs font-medium', config.text)}>{t(config.label)}</Text>
        </View>
      </View>
      {lastSync && <Text className="text-xs text-muted-foreground">{t('connector_status.last_sync', { time: lastSync })}</Text>}
      {error && <Text className="text-xs text-destructive">{error}</Text>}
      {!!unsoldCount && (
        <Text className={cn('text-xs', unsoldStale ? 'text-muted-foreground' : 'text-warning-text')}>
          {formatUnsold ? formatUnsold(unsoldCount, !!unsoldStale) : t(unsoldStale ? 'connector_status.unsold_stale' : 'connector_status.unsold', { count: unsoldCount })}
        </Text>
      )}
    </View>
  );
}
