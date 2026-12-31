import { Subject } from 'rxjs';
import type { RxCollection } from 'rxdb';

/**
 * U3 (b): sale ids held by mounted useSale hooks in this tab (single instance), each with its holder count. `useSale` counts them;
 * its live-draft restore and `reopenRefusedOrder` read them. In its own module so reopen.ts need not import use-sale.ts.
 */
export const mountedSales = new Map<string, number>();
/** Fires when a sale id starts or stops being in `mountedSales`, or a last write starts or ends: nothing need be written to the drafts then, so the parked list hears of it here. */
export const mountedSalesChanged = new Subject<void>();

// An attempt can outlive the till, and its save can outlive the attempt's timeout. Another till must wait for both.
const completions = new Map<string, Set<{ owner: object; promise: Promise<void>; sessionId?: string; heldUntil: number }>>();

/** `hold`: the register session the sale belongs to, and for how long (ms) it may keep that session from being counted or closed. */
export function registerCompletion(id: string, owner: object, promise: Promise<void>, hold?: { sessionId: string | undefined; ms: number }) {
  let running = completions.get(id);
  if (!running) completions.set(id, running = new Set());
  const entry = { owner, promise, sessionId: hold?.sessionId, heldUntil: performance.now() + (hold?.ms ?? 0) }; // never a wall clock: it can be set back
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

/** Whether any till, also one that has left the screen, is still completing a sale of this session within its limit (#3490). */
export function completionHoldsSession(sessionId: string) {
  return Array.from(completions.values()).some(running => Array.from(running).some(entry => entry.sessionId === sessionId && performance.now() < entry.heldUntil));
}

/** Ends the hold `owner`'s completions of this sale have on their session: the order is stored, so a close gains nothing by waiting. They go on running. */
export function endCompletionHold(id: string, owner: object) {
  for (const entry of completions.get(id) ?? []) if (entry.owner === owner) entry.heldUntil = 0;
}

const lastWrites = new Set<{ id: string; promise: Promise<void> }>();

export function registerLastWrite(id: string, promise: Promise<void>) {
  const entry = { id, promise };
  lastWrites.add(entry);
  mountedSalesChanged.next();
  const forget = () => { lastWrites.delete(entry); mountedSalesChanged.next(); };
  void promise.then(forget, forget);
}

export const runningLastWrites = () => Array.from(lastWrites, entry => entry.promise);
export const lastWriteRuns = (id: string) => Array.from(lastWrites).some(entry => entry.id === id);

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

// Open copies a till's start-up check has named, by sale id and the copy's `open.at`: each once per page load (#2898).
export const toldCopies = new Set<string>();

// Sales a stored order finished while a copy stayed open.
export const seenFinished = new Set<string>();

// Finished sales, and sales left by newSale(), whose live or open parked copy may still be stored, per drafts collection. The app may have parked its own copy, so
// this one is never restored or resumed: the same sale could then be paid twice.
// Keyed by name: a database closed and opened again in the page has the same copies under new collection objects.
const leftSales = new Map<string, Set<string>>();
const leftKey = (drafts: RxCollection) => JSON.stringify([drafts.database.name, drafts.name]);
export const sameDrafts = (a: RxCollection, b: RxCollection) => leftKey(a) === leftKey(b);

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
