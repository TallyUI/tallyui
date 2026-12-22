/**
 * Settings › Customer display (ADR-085 U5, d4, d5, d11, d13): the till's paired displays, pairing one with a code and
 * its "wants to pair" check (#705), and forgetting one. The till never shows a claim's check code: the cashier types the
 * code the display shows, and a code that does not match declines that claim (#1445). Props only; the app passes
 * `useTillPairing(pairing)` and `useTillDisplays(service)` and wires the callbacks to the same `TillPairing`.
 */
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { View } from 'react-native';
import type { PairingError, PairingPhase, TillDisplayEntry, TillDisplayStatus } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { AGE_TICK_MS, useNowMs } from '../sale/open-sale-text';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { DesktopIcon } from '../ui/icon/desktop-icon';
import { MoreIcon } from '../ui/icon/more-icon';
import { IconButton } from '../ui/icon-button';
import { Input } from '../ui/input';
import { Loader } from '../ui/loader';
import { StatusBadge } from '../ui/status-badge';
import { Text } from '../ui/text';
import { SettingsGroup } from './settings-group';

export interface CustomerDisplaySettingsProps {
  /** `useTillPairing(pairing)`. */
  pairing: { phase: PairingPhase; forgetError: PairingError | null };
  /** `useTillDisplays(service)`. */
  displays: { status: TillDisplayStatus; displays: readonly TillDisplayEntry[]; pauseReason?: 'signed_out' | 'forbidden' | 'device_refused' | null };
  onStartPairing: () => void;
  onConfirm: (claimId: string) => void;
  onDecline: (claimId: string) => void;
  onCancelPairing: () => void;
  onForget: (displayId: string) => void;
  /** Where the display page lives (its address, a Copy or Open action): the host's own block, drawn above "Pair a display". Nothing is drawn when it is absent, `null`, a boolean, `0`, `NaN` or `''`. */
  displayPageSlot?: ReactNode;
  /** Formats the code's expiry as a time. By default the panel shows the minutes remaining. */
  formatTime?: (iso: string) => string;
  className?: string;
}

const PAIRING_ERRORS: Record<PairingError, string> = {
  forbidden: 'customer_display_settings.error_forbidden',
  limit: 'customer_display_settings.error_limit',
  expired: 'customer_display_settings.error_expired',
  not_found: 'customer_display_settings.error_not_found',
  device_refused: 'customer_display_settings.error_device_refused',
  network: 'customer_display.pair_error_network',
  server: 'customer_display.pair_error_server',
};

const STATUS_LINES: Partial<Record<TillDisplayStatus, string>> = {
  offline: 'customer_display_settings.status_offline',
  paused: 'customer_display_settings.error_forbidden',
};

type CodePhase = Extract<PairingPhase, { phase: 'code' }>;

const MISMATCH = 'customer_display_settings.mismatch';
const bare = (code: string) => code.replace(/\s/g, '');

// The countdown reads the code's own remaining time, so it ticks each second while a code is shown.
const EXPIRY_TICK_MS = 1_000;
function PairingCodeExpiry({ expiresAt }: { expiresAt: string }) {
  const t = useT();
  const now = useNowMs(EXPIRY_TICK_MS);
  const remaining = Date.parse(expiresAt) - now;
  return remaining >= 60_000
    ? t('customer_display_settings.enter_code_minutes', { count: Math.round(remaining / 60_000) })
    : t('customer_display_settings.enter_code_soon');
}

function stateOf({ display, link }: TillDisplayEntry): string {
  if (link === 'open') return 'customer_display_settings.state_connected';
  if (link === 'connecting') return 'customer_display_settings.state_connecting';
  return display.connected ? 'customer_display_settings.state_waiting' : 'common.status_offline';
}

function DisplayRow({ entry, first, now, onForget }: {
  entry: TillDisplayEntry; first: boolean; now: number; onForget: (display: TillDisplayEntry['display']) => void;
}): JSX.Element {
  const t = useT();
  const { displayId, name, lastSeenAt } = entry.display;
  const open = entry.link === 'open';
  let lastSeen: string | undefined;
  if (!open) {
    const age = lastSeenAt === null ? NaN : now - Date.parse(lastSeenAt);
    const minutes = Math.floor(age / 60_000);
    if (Number.isNaN(age)) lastSeen = t('customer_display_settings.last_seen_never');
    else if (minutes < 1) lastSeen = t('customer_display_settings.last_seen_now');
    else if (minutes < 60) lastSeen = t('customer_display_settings.last_seen_minutes', { count: minutes });
    else if (minutes < 24 * 60) lastSeen = t('customer_display_settings.last_seen_hours', { count: Math.floor(minutes / 60) });
    else lastSeen = t('customer_display_settings.last_seen_days', { count: Math.floor(minutes / (24 * 60)) });
  }
  return (
    <View testID={`display-${displayId}`} className={cn('flex-row items-center gap-3 px-4 py-3', !first && 'border-t border-border')}>
      <View testID={`display-icon-${displayId}`} aria-hidden className={cn('size-10 items-center justify-center rounded-lg', open ? 'bg-ok-bg' : 'bg-muted')}>
        <DesktopIcon className={open ? 'text-success' : 'text-muted-foreground'} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text testID={`display-name-${displayId}`} numberOfLines={1} className="text-base font-medium text-foreground">{name}</Text>
        {lastSeen !== undefined && (
          <Text testID={`display-last-seen-${displayId}`} numberOfLines={1} className="text-xs text-muted-foreground">{lastSeen}</Text>
        )}
        <StatusBadge testID={`display-state-${displayId}`} size="caption" variant={open ? 'ok' : 'muted'} label={t(stateOf(entry))} />
      </View>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton testID={`display-menu-${displayId}`} size="sm" className="h-11 w-11" accessibilityLabel={t('customer_display_settings.actions_for', { name })}>
            <MoreIcon className="text-foreground" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem testID={`forget-${displayId}`} onPress={() => onForget(entry.display)}>
            <Text className="text-destructive">{t('customer_display_settings.forget')}</Text>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

export function CustomerDisplaySettings({
  pairing, displays, onStartPairing, onConfirm, onDecline, onCancelPairing, onForget, displayPageSlot, formatTime, className,
}: CustomerDisplaySettingsProps): JSX.Element {
  const t = useT();
  const { phase, forgetError } = pairing;
  // `confirming` carries only the claim id, so the code and its claims stay on screen from the last `code` phase.
  const lastCode = useRef<CodePhase | null>(null);
  if (phase.phase === 'code') lastCode.current = phase;
  else if (phase.phase !== 'confirming') lastCode.current = null;
  const shown = phase.phase === 'code' ? phase : phase.phase === 'confirming' ? lastCode.current : null;
  const busy = phase.phase === 'confirming';
  const [typed, setTyped] = useState<Record<string, string>>({});
  // The pairing code a typed check code failed against; the notice shows only while that code is on screen (#1445).
  const [mismatchCode, setMismatchCode] = useState<string | null>(null);
  if (mismatchCode !== null && shown?.code !== mismatchCode) setMismatchCode(null);
  const check = (claimId: string, checkCode: string) => {
    if (bare(typed[claimId] ?? '') === bare(checkCode)) {
      onConfirm(claimId);
      return;
    }
    onDecline(claimId);
    setTyped((all) => ({ ...all, [claimId]: '' }));
    setMismatchCode(shown?.code ?? null);
  };
  // One rule for Confirm and the keyboard's submit, so the two cannot drift.
  const canCheck = (claimId: string) => !busy && (typed[claimId] ?? '').trim() !== '';
  // Signing in again cannot fix a till the store does not recognise (#754).
  const statusLine = displays.status === 'paused' && displays.pauseReason === 'device_refused'
    ? PAIRING_ERRORS.device_refused : STATUS_LINES[displays.status];
  const now = useNowMs(AGE_TICK_MS);
  const [pending, setPending] = useState<TillDisplayEntry['display']>();
  const [target, setTarget] = useState<TillDisplayEntry['display']>();
  const targetName = displays.displays.find(({ display }) => display.displayId === target?.displayId)?.display.name ?? target?.name ?? '';
  if (pending && !displays.displays.some(({ display }) => display.displayId === pending.displayId)) setPending(undefined);
  const askForget = (display: TillDisplayEntry['display']) => {
    setTarget(display);
    setPending(display);
  };

  return (
    <View className={cn('gap-6', className)}>
      {statusLine && <Text testID="customer-display-status" className="px-4 text-sm text-muted-foreground">{t(statusLine)}</Text>}
      {draws(displayPageSlot) && <View testID="customer-display-page">{displayPageSlot}</View>}

      <SettingsGroup title={t('customer_display_settings.pair_a_display')} description={t('customer_display_settings.pair_description')}>
        {shown ? (
          <View className="gap-4 p-4">
            <View testID="pairing-code-panel" className="items-center gap-1 rounded-md bg-muted p-4">
              <Text testID="pairing-code" className="text-4xl font-bold tabular-nums text-foreground">{shown.code}</Text>
              <Text className="text-center text-sm text-muted-foreground">
                {formatTime ? t('customer_display_settings.enter_code', { time: formatTime(shown.expiresAt) })
                  : <PairingCodeExpiry key={shown.expiresAt} expiresAt={shown.expiresAt} />}
              </Text>
            </View>
            {shown.claims.length === 0 ? (
              <Text className="text-center text-sm text-muted-foreground">{t('customer_display_settings.waiting_for_display')}</Text>
            ) : (
              <View className="gap-2">
                <Text className="text-sm text-muted-foreground">
                  {t('customer_display_settings.claims_hint')}
                </Text>
                {shown.claims.map(({ claimId, displayName, checkCode }) => (
                  <View key={claimId} testID={`claim-${claimId}`} className="gap-3 rounded-md border border-border p-3 sm:flex-row sm:items-center">
                    <View className="flex-1 gap-1">
                      <Text className="text-sm text-foreground">{t('customer_display_settings.wants_to_pair', { name: displayName })}</Text>
                      <Text nativeID={`check-label-${claimId}`} className="text-sm font-medium text-foreground">{t('customer_display.check_code')}</Text>
                      <Input disabled={busy} className="h-11">
                        <Input.Field
                          testID={`check-input-${claimId}`} accessibilityLabel={t('customer_display_settings.check_code_for', { name: displayName })} value={typed[claimId] ?? ''}
                          onChangeText={(value) => setTyped((all) => ({ ...all, [claimId]: value }))} keyboardType="number-pad" className="tabular-nums"
                          returnKeyType="done" onSubmitEditing={() => { if (canCheck(claimId)) check(claimId, checkCode); }}
                        />
                      </Input>
                    </View>
                    <View className="flex-row gap-2">
                      <Button testID={`decline-${claimId}`} variant="outline" className="min-h-11" disabled={busy} onPress={() => onDecline(claimId)}>
                        <Text>{t('customer_display_settings.decline')}</Text>
                      </Button>
                      <Button
                        testID={`confirm-${claimId}`} className="min-h-11" disabled={!canCheck(claimId)}
                        onPress={() => check(claimId, checkCode)}
                      >
                        {phase.phase === 'confirming' && phase.claimId === claimId ?<Loader size="sm" /> : null}
                        <Text>{t('customer_display_settings.confirm')}</Text>
                      </Button>
                    </View>
                  </View>
                ))}
              </View>
            )}
            {mismatchCode !== null && <Text accessibilityRole="alert" testID="pairing-mismatch" className="text-sm text-destructive">{t(MISMATCH)}</Text>}
            <Button testID="pairing-cancel" variant="outline" className="min-h-11" onPress={onCancelPairing}><Text>{t('common.cancel')}</Text></Button>
          </View>
        ) : (
          <View className="gap-3 p-4">
            {phase.phase === 'idle' && phase.error && (
              <Text testID="pairing-error" className="text-sm text-destructive">{t(PAIRING_ERRORS[phase.error])}</Text>
            )}
            <Button testID="pairing-start" className="min-h-11" disabled={phase.phase !== 'idle'} onPress={onStartPairing}>
              {phase.phase === 'idle' ? null : <Loader size="sm" />}
              <Text>{t('customer_display_settings.generate_code')}</Text>
            </Button>
          </View>
        )}
      </SettingsGroup>

      <SettingsGroup title={t('customer_display_settings.paired_displays')}>
        {displays.displays.length === 0
          ? <Text className="px-4 py-3 text-sm text-muted-foreground">{t('customer_display_settings.no_displays')}</Text>
          : displays.displays.map((entry, index) => (
            <DisplayRow key={entry.display.displayId} entry={entry} first={index === 0} now={now} onForget={askForget} />
          ))}
        {forgetError && (
          <Text testID="forget-error" className="px-4 py-3 text-sm text-destructive">{t(PAIRING_ERRORS[forgetError])}</Text>
        )}
      </SettingsGroup>
      <ConfirmDialog
        testID={`forget-dialog-${target?.displayId}`} cancelTestID={`forget-cancel-${target?.displayId}`} confirmTestID={`forget-confirm-${target?.displayId}`}
        title={t('customer_display_settings.forget_title', { name: targetName })} description={t('customer_display_settings.forget_description')}
        confirmLabel={t('customer_display_settings.forget')} cancelLabel={t('common.cancel')}
        open={pending !== undefined} onOpenChange={(open) => { if (!open) setPending(undefined); }}
        onConfirm={() => { if (pending) onForget(pending.displayId); }}
      />
    </View>
  );
}
