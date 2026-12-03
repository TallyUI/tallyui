/**
 * A payment driver's live status, as WCPOS v2's useDriverStatus (monorepo main, packages/core/src/screens/main/pos/checkout/tender/use-driver-status.ts).
 * v2's driverReady and useDriverChanges read its global driver registry; TallyUI has none (the host passes the driver), so they are not ported.
 */
import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { DriverStatus, PaymentDriver } from '@tallyui/pos';

const disconnected: DriverStatus = { connection: 'disconnected', reader: null };

function shallowEqual(a: Record<string, unknown> | null, b: Record<string, unknown> | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

function sameStatus(a: DriverStatus, b: DriverStatus): boolean {
  if (a === b) return true;
  const { reader: readerA, ...restA } = a;
  const { reader: readerB, ...restB } = b;
  return (
    shallowEqual(restA, restB) &&
    shallowEqual(readerA as Record<string, unknown> | null, readerB as Record<string, unknown> | null)
  );
}

/** The driver's `status$`, re-rendering on each change; disconnected with no driver. */
export function useDriverStatus(driver: PaymentDriver | null | undefined): DriverStatus {
  const subscribe = useCallback(
    (listener: () => void) => driver?.status$.subscribe(listener) ?? (() => {}),
    [driver],
  );
  // useSyncExternalStore re-renders forever when getSnapshot returns a fresh object each
  // call. A driver that builds its status on every get() (an extension's, not ours) must
  // still yield a stable snapshot, so the last equal value is returned instead.
  const last = useRef<DriverStatus>(disconnected);
  const get = useCallback(() => {
    const next = driver?.status$.get() ?? disconnected;
    if (sameStatus(last.current, next)) return last.current;
    last.current = next;
    return next;
  }, [driver]);
  return useSyncExternalStore(subscribe, get, get);
}
