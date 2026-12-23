import { useSyncExternalStore } from 'react';
import type { SaleStage, TenderState } from '@tallyui/pos';

type TakenEntry = Readonly<{ orderId: string; paymentId: string; units: TenderState['pickedUnits'] }>;
// A payment recorded after its pane unmounted: the pane shown next for that tender stage clears the entry it was made with.
const notes = new WeakMap<SaleStage, TakenEntry>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };

function readTakenEntry(stage: SaleStage, orderId: string): TakenEntry | undefined {
  const note = notes.get(stage);
  return note?.orderId === orderId ? note : undefined;
}

export function leaveTakenEntry(stage: SaleStage, note: TakenEntry): void {
  notes.set(stage, note);
  listeners.forEach((notify) => notify());
}

/** Reads the note and removes it, so one pane acts on it once. */
export function takeTakenEntry(stage: SaleStage, orderId: string): TakenEntry | undefined {
  const note = readTakenEntry(stage, orderId);
  if (note) notes.delete(stage);
  return note;
}

export function useTakenEntry(stage: SaleStage, orderId: string): TakenEntry | undefined {
  return useSyncExternalStore(subscribe, () => readTakenEntry(stage, orderId), () => undefined);
}
