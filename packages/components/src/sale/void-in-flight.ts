/**
 * The legs whose beforeVoid is in flight, shared by every TenderLedger and CancelPaymentView (#1271): a second mounted
 * view, or a ledger remounted while the hook awaits, cannot run the hook again for the same leg. Keyed by order and leg.
 */
import { useSyncExternalStore } from 'react';

const inFlight = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
const keyOf = (orderId: string, legId: string) => `${orderId}\u0000${legId}`;

/** Holds the leg for one beforeVoid; false when another view already holds it. */
export function claimVoid(orderId: string, legId: string): boolean {
  const key = keyOf(orderId, legId);
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  listeners.forEach((notify) => notify());
  return true;
}

/** Lets the leg go once its beforeVoid has settled. */
export function releaseVoid(orderId: string, legId: string): void {
  inFlight.delete(keyOf(orderId, legId));
  listeners.forEach((notify) => notify());
}

export function useVoidInFlight(orderId: string): boolean {
  return useSyncExternalStore(subscribe, () => [...inFlight].some((key) => key.startsWith(keyOf(orderId, ''))), () => false);
}

let warnedUnpaired = false;
/** #1495: in development, warns once when a view gets beforeVoid without afterVoid. A void the core refuses after beforeVoid has run is reported only through afterVoid(leg, false). */
export function warnUnpairedBeforeVoid(beforeVoid: unknown, afterVoid: unknown): void {
  if (warnedUnpaired || !beforeVoid || afterVoid) return;
  let production = true;
  try {
    production = process.env.NODE_ENV === 'production'; // written literally, so a bundler that inlines NODE_ENV can drop the warning
  } catch {
    // No `process`: treated as production, so the warning never shows there.
  }
  if (production) return;
  warnedUnpaired = true;
  console.warn('[@tallyui/components] beforeVoid was passed without afterVoid. When the core refuses a void after beforeVoid has run, only afterVoid(leg, false) reports it: pass afterVoid to reverse what beforeVoid wrote.');
}
