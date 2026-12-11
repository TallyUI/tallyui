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
import { draws } from '../lib/draws';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Input } from '../ui/input';
import { Loader } from '../ui/loader';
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
  /** Formats the code's expiry; default: the device's locale, hours and minutes. */
  formatTime?: (iso: string) => string;
  className?: string;
}

const PAIRING_ERRORS: Record<PairingError, string> = {
  forbidden: 'Sign in as a cashier who can pair customer displays.',
  limit: 'Too many pairing attempts. Try again in a few minutes.',
  expired: 'The code expired. Start again for a new code.',
  not_found: 'That display is no longer waiting. Ask it to enter the code again.',
  device_refused: 'This till is not recognised by the store. Ask an admin to reset it.',
  network: "Can't reach the store. Check the connection and try again.",
  server: "The store couldn't finish that. Try again.",
};

const STATUS_LINES: Partial<Record<TillDisplayStatus, string>> = {
  offline: "Can't reach the store. Open displays keep showing the sale; new connections wait.",
  paused: 'Sign in as a cashier who can pair customer displays.',
};

type CodePhase = Extract<PairingPhase, { phase: 'code' }>;

const MISMATCH = "That check code didn't match, so that display was refused. To pair your display, cancel and generate a new code.";
const bare = (code: string) => code.replace(/\s/g, '');

const defaultFormatTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function stateOf({ display, link }: TillDisplayEntry): string {
  if (link === 'open') return 'Connected';
  if (link === 'connecting') return 'Connecting…';
  return display.connected ? 'Waiting for the display' : 'Offline';
}

function DisplayRow({ entry, onForget }: { entry: TillDisplayEntry; onForget: (displayId: string) => void }): JSX.Element {
  const { displayId, name } = entry.display;
  return (
    <View testID={`display-${displayId}`} className="flex-row items-center gap-3 px-4 py-3">
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-medium text-foreground">{name}</Text>
        <Text testID={`display-state-${displayId}`} className="text-xs text-muted-foreground">{stateOf(entry)}</Text>
      </View>
      <ConfirmDialog
        testID={`forget-dialog-${displayId}`} cancelTestID={`forget-cancel-${displayId}`} confirmTestID={`forget-confirm-${displayId}`}
        title={`Forget ${name}?`} description="It will need a new code to pair again." confirmLabel="Forget"
        onConfirm={() => onForget(displayId)}
        trigger={<Button testID={`forget-${displayId}`} variant="outline" className="min-h-11"><Text>Forget</Text></Button>}
      />
    </View>
  );
}

export function CustomerDisplaySettings({
  pairing, displays, onStartPairing, onConfirm, onDecline, onCancelPairing, onForget, displayPageSlot, formatTime = defaultFormatTime, className,
}: CustomerDisplaySettingsProps): JSX.Element {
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

  return (
    <View className={cn('gap-6', className)}>
      {statusLine && <Text testID="customer-display-status" className="px-4 text-sm text-muted-foreground">{statusLine}</Text>}
      {draws(displayPageSlot) && <View testID="customer-display-page">{displayPageSlot}</View>}

      <SettingsGroup title="Pair a display">
        {shown ? (
          <View className="gap-4 p-4">
            <View className="items-center gap-1">
              <Text testID="pairing-code" className="text-4xl font-bold tabular-nums text-foreground">{shown.code}</Text>
              <Text className="text-center text-sm text-muted-foreground">
                {`Enter this code on the display. Expires at ${formatTime(shown.expiresAt)}.`}
              </Text>
            </View>
            {shown.claims.length === 0 ? (
              <Text className="text-center text-sm text-muted-foreground">Waiting for a display…</Text>
            ) : (
              <View className="gap-2">
                <Text className="text-sm text-muted-foreground">
                  Type the check code shown on your display. If a display you don't recognise asks to pair, decline it.
                </Text>
                {shown.claims.map(({ claimId, displayName, checkCode }) => (
                  <View key={claimId} testID={`claim-${claimId}`} className="gap-3 rounded-md border border-border p-3 sm:flex-row sm:items-center">
                    <View className="flex-1 gap-1">
                      <Text className="text-sm text-foreground">{`${displayName} wants to pair. Type the check code it shows.`}</Text>
                      <Text nativeID={`check-label-${claimId}`} className="text-sm font-medium text-foreground">Check code</Text>
                      <Input disabled={busy} className="h-11">
                        <Input.Field
                          testID={`check-input-${claimId}`} accessibilityLabel={`Check code for ${displayName}`} value={typed[claimId] ?? ''}
                          onChangeText={(value) => setTyped((all) => ({ ...all, [claimId]: value }))} keyboardType="number-pad" className="tabular-nums"
                          returnKeyType="done" onSubmitEditing={() => { if (canCheck(claimId)) check(claimId, checkCode); }}
                        />
                      </Input>
                    </View>
                    <View className="flex-row gap-2">
                      <Button testID={`decline-${claimId}`} variant="outline" className="min-h-11" disabled={busy} onPress={() => onDecline(claimId)}>
                        <Text>Decline</Text>
                      </Button>
                      <Button
                        testID={`confirm-${claimId}`} className="min-h-11" disabled={!canCheck(claimId)}
                        onPress={() => check(claimId, checkCode)}
                      >
                        {phase.phase === 'confirming' && phase.claimId === claimId ?<Loader size="sm" /> : null}
                        <Text>Confirm</Text>
                      </Button>
                    </View>
                  </View>
                ))}
              </View>
            )}
            {mismatchCode !== null && <Text accessibilityRole="alert" testID="pairing-mismatch" className="text-sm text-destructive">{MISMATCH}</Text>}
            <Button testID="pairing-cancel" variant="outline" className="min-h-11" onPress={onCancelPairing}><Text>Cancel</Text></Button>
          </View>
        ) : (
          <View className="gap-3 p-4">
            {phase.phase === 'idle' && phase.error && (
              <Text testID="pairing-error" className="text-sm text-destructive">{PAIRING_ERRORS[phase.error]}</Text>
            )}
            <Button testID="pairing-start" className="min-h-11" disabled={phase.phase !== 'idle'} onPress={onStartPairing}>
              {phase.phase === 'idle' ? null : <Loader size="sm" />}
              <Text>Generate pairing code</Text>
            </Button>
          </View>
        )}
      </SettingsGroup>

      <SettingsGroup title="Paired displays">
        {displays.displays.length === 0
          ? <Text className="px-4 py-3 text-sm text-muted-foreground">No displays paired yet.</Text>
          : displays.displays.map((entry) => <DisplayRow key={entry.display.displayId} entry={entry} onForget={onForget} />)}
        {forgetError && (
          <Text testID="forget-error" className="px-4 py-3 text-sm text-destructive">{PAIRING_ERRORS[forgetError]}</Text>
        )}
      </SettingsGroup>
    </View>
  );
}
