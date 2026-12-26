import type * as store from './session-store';

// By register id, then by database: two cashiers' databases on one device can share a store register (#3326). The database is the
// RxDB object that holds the orders, not its name: a reopened database must not join a close that hangs in the old one.
export type ByRegister<T> = Map<string, Map<object, T>>;
type Database = object | null | undefined;
const NO_DATABASE = {}; // The key for cash work, and an opening until it fails, of a hook with neither `orders` nor `sessions`.
export const entryOf = <T>(map: ByRegister<T>, registerId: string, database: Database) => map.get(registerId)?.get(database ?? NO_DATABASE);
/** Returns the removal: of this entry only, and of the register once it has no entry left. */
export function setEntry<T>(map: ByRegister<T>, registerId: string, database: Database, entry: T) {
  const key = database ?? NO_DATABASE, entries = map.get(registerId) ?? new Map<object, T>();
  map.set(registerId, entries.set(key, entry));
  return () => {
    if (entries.get(key) === entry) entries.delete(key);
    if (!entries.size && map.get(registerId) === entries) map.delete(registerId);
  };
}

// The close in flight per register and database, which a second close joins; its listeners re-render `closing`.
export const closingByRegister: ByRegister<ReturnType<typeof store.writeClosure>> = new Map();
const closingListeners = new Set<() => void>();
export const notifyClosing = () => closingListeners.forEach((listener) => listener());
export const subscribeClosing = (listener: () => void) => {
  closingListeners.add(listener);
  return () => { closingListeners.delete(listener); };
};

/** A `closeSession` for this register is in flight in this database, in any hook instance. Without a database, one in any
 * database counts: a caller that does not know its database is refused rather than let through. */
export function isRegisterClosing(registerId: string, database?: Database): boolean {
  return database ? entryOf(closingByRegister, registerId, database) !== undefined : closingByRegister.has(registerId);
}

export const REGISTER_CLOSING = 'The register is closing. Wait for the close to finish, then try again.';
const holds: ByRegister<Set<Promise<unknown>>> = new Map();

export async function holdClose<T>(registerId: string, database: Database, run: () => Promise<T>): Promise<T> {
  if (isRegisterClosing(registerId, database)) throw new Error(REGISTER_CLOSING);
  const pending = entryOf(holds, registerId, database) ?? new Set<Promise<unknown>>();
  const task = Promise.resolve().then(run);
  pending.add(task);
  const remove = setEntry(holds, registerId, database, pending);
  try { return await task; }
  finally {
    pending.delete(task);
    if (!pending.size) remove();
  }
}

/** Settles once the cash work a close in this database waits for has ended, whatever its outcome; `undefined` when there is none.
 * Work held without a database counts for every database, and without a database work held in any counts, as in `isRegisterClosing`. */
export function waitForHolds(registerId: string, database: Database) {
  const pending = [...(holds.get(registerId) ?? [])].flatMap(([key, work]) => (!database || key === database || key === NO_DATABASE ? [...work] : []));
  return pending.length ? Promise.allSettled(pending) : undefined;
}
