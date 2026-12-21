import { useSyncExternalStore } from 'react';
import type { SaleStage } from '@tallyui/pos';

type Arm = Readonly<{ orderId: string; legId: string | null; tried: boolean }>;
// The arm survives a pane remount and lives only as long as the tender stage.
const arms = new WeakMap<SaleStage, Arm>();
// A check still waiting across a ledger unmount must see any refusal since its press.
const refusals = new WeakMap<SaleStage, number>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };

export function setCompleteArm(stage: SaleStage, orderId: string, legId: string | null, tried = false): void {
  arms.set(stage, { orderId, legId, tried });
  listeners.forEach((notify) => notify());
}

export function readCompleteArm(stage: SaleStage, orderId: string): Arm | undefined {
  const arm = arms.get(stage);
  return arm?.orderId === orderId ? arm : undefined;
}

export function cancelRefusals(stage: SaleStage): number {
  return refusals.get(stage) ?? 0;
}

export function refuseCancel(stage: SaleStage, orderId: string): void {
  refusals.set(stage, cancelRefusals(stage) + 1);
  if (readCompleteArm(stage, orderId)?.legId != null) setCompleteArm(stage, orderId, null);
}

export function useCompleteArm(stage: SaleStage, orderId: string): Arm | undefined {
  return useSyncExternalStore(subscribe, () => readCompleteArm(stage, orderId), () => undefined);
}
