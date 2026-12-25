import type * as store from './session-store';

// The close in flight per register, which a second close joins; its listeners re-render `closing`.
export const closingByRegister = new Map<string, ReturnType<typeof store.writeClosure>>();
const closingListeners = new Set<() => void>();
export const notifyClosing = () => closingListeners.forEach((listener) => listener());
export const subscribeClosing = (listener: () => void) => {
  closingListeners.add(listener);
  return () => { closingListeners.delete(listener); };
};

/** A `closeSession` for this register is in flight, in any hook instance. */
export function isRegisterClosing(registerId: string): boolean {
  return closingByRegister.has(registerId);
}

export const REGISTER_CLOSING = 'The register is closing. Wait for the close to finish, then try again.';
const holds = new Map<string, Set<Promise<unknown>>>();

export async function holdClose<T>(registerId: string, run: () => Promise<T>): Promise<T> {
  if (isRegisterClosing(registerId)) throw new Error(REGISTER_CLOSING);
  const pending = holds.get(registerId) ?? new Set<Promise<unknown>>();
  const task = Promise.resolve().then(run);
  pending.add(task);
  holds.set(registerId, pending);
  try { return await task; }
  finally {
    pending.delete(task);
    if (!pending.size) holds.delete(registerId);
  }
}

export function waitForHolds(registerId: string) {
  const pending = holds.get(registerId);
  return pending && Promise.allSettled(pending);
}
