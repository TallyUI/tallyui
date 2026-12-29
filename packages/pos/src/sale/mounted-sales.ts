import type { RxCollection } from 'rxdb';

/**
 * U3 (b): sale ids held by mounted useSale hooks in this tab (single instance), each with its holder count. `useSale` counts them;
 * its live-draft restore and `reopenRefusedOrder` read them. In its own module so reopen.ts need not import use-sale.ts.
 */
export const mountedSales = new Map<string, number>();

// An attempt can outlive the till, and its save can outlive the attempt's timeout. Another till must wait for both.
const completions = new Map<string, Set<{ owner: object; promise: Promise<void> }>>();

export function registerCompletion(id: string, owner: object, promise: Promise<void>) {
  let running = completions.get(id);
  if (!running) completions.set(id, running = new Set());
  const entry = { owner, promise };
  running.add(entry);
  const forget = () => {
    running.delete(entry);
    if (!running.size) completions.delete(id);
  };
  void promise.then(forget, forget);
}

export function runningCompletions(id: string, except?: object) {
  return Array.from(completions.get(id) ?? []).filter(entry => entry.owner !== except).map(entry => entry.promise);
}

const lastWrites = new Set<Promise<void>>();

export function registerLastWrite(promise: Promise<void>) {
  lastWrites.add(promise);
  const forget = () => lastWrites.delete(promise);
  void promise.then(forget, forget);
}

export const runningLastWrites = () => Array.from(lastWrites);

// Sale ids the register said a stored order already finished, for this run of the app.
export const finishedCopies = new Set<string>();

// Keep late answers for this run: a restore may already have read the draft, even in another hook.
export const lateTaken = new Set<string>();
export const lateTakenKey = (orderId: string, paymentId: string) => JSON.stringify([orderId, paymentId]);

/**
 * Stored payment id -> the id of the cart payment it was made from, so a copy of the sale can tell its own pre-filled payment from another
 * one of the same amount. `complete()` writes it for every sale except a store order. It lives as long as the app runs.
 */
export const paymentMadeFrom = new Map<string, string>();

// Sale ids put in the cart by resume() in this run of the app.
export const resumedSales = new Set<string>();

// Sales a stored order finished while a copy stayed open.
export const seenFinished = new Set<string>();

// Sales left by newSale() whose live copy may still be stored, per drafts collection. The app may have parked its own copy, so
// this one is never restored or resumed: the same sale could then be paid twice.
// Keyed by name: a database closed and opened again in the page has the same copies under new collection objects.
const leftSales = new Map<string, Set<string>>();
const leftKey = (drafts: RxCollection) => JSON.stringify([drafts.database.name, drafts.name]);

export function markLeft(drafts: RxCollection, id: string) {
  const key = leftKey(drafts), ids = leftSales.get(key);
  if (ids) ids.add(id);
  else leftSales.set(key, new Set([id]));
}
export function unmarkLeft(drafts: RxCollection, id: string) {
  const key = leftKey(drafts), ids = leftSales.get(key);
  if (ids?.delete(id) && !ids.size) leftSales.delete(key);
}
export const isLeft = (drafts: RxCollection, id: string) => leftSales.get(leftKey(drafts))?.has(id) === true;
export const leftSalesOf = (drafts: RxCollection) => Array.from(leftSales.get(leftKey(drafts)) ?? []);
