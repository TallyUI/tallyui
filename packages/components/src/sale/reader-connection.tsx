/**
 * The pay sheet's one line about the card reader, as WCPOS v2's ReaderConnection (monorepo main,
 * packages/core/src/screens/main/pos/checkout/tender/reader-connection.tsx). Scanning, updates, Disconnect and Forget
 * live in the host's card-reader settings; here the cashier sees which reader is connected, or a link to go and
 * connect one. The remembered reader reconnects once on mount, so the usual sale needs no trip to settings.
 * v2's bootstrap, remember, online and router are the host's: it passes `handoff`, stores the reader and opens settings.
 */
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { View } from 'react-native';
import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { PaymentDriver, PaymentTransport, ReaderInfo } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { useDriverStatus } from './use-driver-status';

export interface ReaderConnectionProps {
  driver: PaymentDriver;
  method: PaymentMethodDescriptor;
  /** The reader to reconnect once on mount; the host stores it. */
  rememberedReaderId?: string | null;
  /** Provider data for connect (v2's bootstrap), or null. */
  handoff?: Record<string, unknown> | null;
  /** Called with the reader's transport after a reconnect, or when the held reader is already the remembered one. */
  onTransport?: (transport: PaymentTransport) => void;
  /** Opens the host's card-reader settings; no link is shown without it. */
  onOpenSettings?: () => void;
  disabled?: boolean;
  /** Default `'reader-connection'`. */
  testID?: string;
}

/** v2's readerName: one name app-wide, so a Tap to Pay reader is "This device", never its id. */
export function readerName(reader: Pick<ReaderInfo, 'id' | 'label' | 'transport'>, t: ReturnType<typeof useT>): string {
  return reader.transport === 'tap_to_pay' ? t('pos_checkout.reader_this_device') : reader.label || reader.id;
}

export function ReaderConnection({
  driver, method, rememberedReaderId, handoff, onTransport, onOpenSettings, disabled = false, testID = 'reader-connection',
}: ReaderConnectionProps): JSX.Element {
  const t = useT();
  const status = useDriverStatus(driver);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const attempted = useRef(false);
  const reconnect = useRef<{ cancelled: boolean } | null>(null);
  // The latest callback and handoff, so a host passing fresh ones each render does not cancel the run.
  const latest = useRef({ onTransport, handoff });
  useLayoutEffect(() => { latest.current = { onTransport, handoff }; }, [onTransport, handoff]);
  // Reconnect the remembered reader once when this method's line mounts.
  useEffect(() => {
    if (reconnect.current?.cancelled) {
      reconnect.current = null;
      setWorking(false);
    }
    if (!rememberedReaderId || attempted.current || !driver.discoverReaders || disabled) return;
    attempted.current = true;
    // Already holding the remembered reader (connected from settings, or the last sale): use it as it
    // is. A discovery here would drop it first — the SDK refuses to scan while connected — and re-pair
    // it seven seconds later (Pixel 10, 2026-10-13).
    const held = driver.status$.get();
    const alreadyHeld = held.connection === 'connected' && held.reader?.id === rememberedReaderId;
    let active = true;
    const operation = { cancelled: false };
    reconnect.current = operation;
    setWorking(true);
    setFailed(false);
    const hardware = method.capture.hardware;
    const transports = hardware && 'transports' in hardware ? hardware.transports : [];
    void (async () => {
      if (alreadyHeld && held.reader) {
        latest.current.onTransport?.(held.reader.transport);
        return;
      }
      for (const item of transports) {
        // An open-vocabulary transport this build does not know is still asked for; the driver answers for it.
        const found = await driver.discoverReaders!(item.transport as PaymentTransport, { until: rememberedReaderId });
        if (!active) return;
        const reader = found.find((r) => r.id === rememberedReaderId);
        if (reader) {
          // Connected during discovery (from settings, say): use it, never re-pair (v2 reader-connection.tsx:96-103).
          if (driver.status$.get().connection === 'connected' && driver.status$.get().reader?.id === reader.id) {
            latest.current.onTransport?.(reader.transport);
            return;
          }
          await driver.connect?.(reader, latest.current.handoff ?? null);
          if (!active) return;
          latest.current.onTransport?.(reader.transport);
          return;
        }
      }
    })()
      .catch(() => {
        // The reason belongs to the settings page; the line only says it did not happen.
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active && reconnect.current === operation) {
          reconnect.current = null;
          setWorking(false);
        }
      });
    return () => {
      active = false;
      if (reconnect.current === operation) {
        operation.cancelled = true;
        attempted.current = false;
      }
    };
  }, [rememberedReaderId, driver, method, disabled]);

  const connected = status.connection === 'connected' && !working;
  let line: string;
  // The name the settings show ("WisePad 3"), never the SDK key or the serial.
  if (connected && status.reader)
    line = t('pos_checkout.reader_state_line', {
      reader: readerName(status.reader, t),
      state: status.reader.battery == null ? t('pos_checkout.reader_connected') : t('pos_checkout.reader_connected_battery', { battery: status.reader.battery }),
    });
  else if (status.connection === 'updating')
    line = t('pos_checkout.reader_updating', { progress: status.progress == null ? '' : `${Math.round(status.progress * 100)}%` });
  else if (working || status.connection === 'connecting' || status.connection === 'discovering') line = t('pos_checkout.reader_connecting');
  else if (failed) line = t('pos_checkout.reader_reconnect_failed');
  else line = t('pos_checkout.reader_disconnected');

  return (
    <View testID={testID} className="flex-row flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <Text testID={`${testID}-status`} className={connected ? 'text-sm text-foreground' : 'text-sm text-muted-foreground'}>{line}</Text>
      {onOpenSettings && !connected && !working && status.connection === 'disconnected' ? (
        <Button testID={`${testID}-settings-link`} variant="link" disabled={disabled} onPress={onOpenSettings}>
          <Text>{t('pos_checkout.connect_in_card_readers')}</Text>
        </Button>
      ) : null}
    </View>
  );
}
