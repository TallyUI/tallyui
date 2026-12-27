/**
 * The till's identity and counters: one RxDB local document, `register`. Port provenance
 * (ADR-032 amendment 1): WCPOS `next` `3b5331b5c`.
 *
 * The host is whatever carries local documents: `register_sessions`, created with
 * `addRegisterSessionCollection` (a Tally database has no database-level local documents). WCPOS
 * keys its buckets by site UUID plus a numeric WooCommerce store id; TallyUI keys them by one
 * neutral `storeKey` the app derives (for example the connector id plus the base URL). WCPOS's
 * module-level snapshots (`getRegisterSnapshot`, `getRegisterId`, `getCurrentBoundRegisterId`)
 * are not ported: callers pass the host and read the document explicitly.
 */
import type { RegisterCommandResult, RegisterInfo } from '@tallyui/core';
import type { RxLocalDocumentMutation } from 'rxdb';
import { map } from 'rxjs';
import type { Closure } from './schemas';

export type RegisterHost = RxLocalDocumentMutation<any>;

export type RegisterCounters = {
  last_closure_number: number;
  perpetual_sales_total_minor: number;
  perpetual_refunds_total_minor: number;
  counters_started_at?: string | null;
};

/**
 * One register's counters, plus the closure being written: the draft is reserved here, in the
 * same atomic write as its number, and `applied` once its period is in the perpetual totals.
 */
export type RegisterBucket = Partial<RegisterCounters> & {
  commands_since?: string;
  closure_reservation?: { row: Closure; applied: boolean };
  /** Closure ids the orphan-stamp sweep has already checked (ADR-032, the #158 follow-ups): a
   *  local-document field, so bounding the sweep needs no schema bump. */
  swept_closure_ids?: string[];
};

export interface RegisterStore {
  sale_counter: number;
  registers?: Record<string, RegisterBucket>;
  /** The register (drawer) this till is bound to in this store. */
  register_id?: string | null;
  register_name?: string | null;
}

export interface RegisterDocument {
  id: string;
  name: string;
  /** The caller's platform, for example `'ios'` or `'web'`. */
  platform: string;
  created_at: string;
  /** Keyed by `storeKey`. */
  stores: Record<string, RegisterStore>;
}

const REGISTER = 'register';
// Matches register_sessions/closures in schemas.ts and register_commands in register-commands.ts.
const MAX_REGISTER_ID_LENGTH = 36;

export function mintUuid(): string {
  const id = globalThis.crypto?.randomUUID?.();
  if (id) return id;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function readRegister(host: RegisterHost): Promise<RegisterDocument | null> {
  return ((await host.getLocal<RegisterDocument>(REGISTER))?.toJSON(true).data as RegisterDocument | undefined) ?? null;
}

/** Reads the register document, minting it on first use; concurrent callers get the same one. */
export async function ensureRegister(host: RegisterHost, platform: string): Promise<RegisterDocument> {
  const existing = await readRegister(host);
  if (existing) return existing;
  const id = mintUuid().toLowerCase();
  const data: RegisterDocument = {
    id,
    name: `Register ${id.slice(-4).toUpperCase()}`,
    platform,
    created_at: new Date().toISOString(),
    stores: {},
  };
  try {
    await host.insertLocal(REGISTER, data);
    return data;
  } catch (error) {
    const winner = await readRegister(host);
    if (winner) return winner;
    throw error;
  }
}

export function observeRegister$(host: RegisterHost) {
  return host
    .getLocal$<RegisterDocument>(REGISTER)
    .pipe(map((doc) => (doc?.toJSON(true).data as RegisterDocument | undefined) ?? null));
}

/** Applies `modify` to one store's bucket in a single atomic write; `undefined` leaves the document unchanged. */
async function modifyStore(
  host: RegisterHost,
  storeKey: string,
  modify: (store: RegisterStore | undefined) => RegisterStore | undefined,
) {
  const doc = await host.getLocal<RegisterDocument>(REGISTER);
  if (!doc) throw new Error('Register is not initialized');
  // RxDB can batch modifiers and return the same final document to each caller, so callers
  // capture their own result inside `modify`.
  await doc.incrementalModify((data) => {
    const store = modify(data.stores[storeKey]);
    return store ? { ...data, stores: { ...data.stores, [storeKey]: store } } : data;
  });
}

export function getBoundRegisterId(register: RegisterDocument | null, storeKey: string): string | null {
  return register?.stores?.[storeKey]?.register_id ?? null;
}

export async function readBoundRegister(host: RegisterHost, storeKey: string) {
  const register = await readRegister(host);
  const id = getBoundRegisterId(register, storeKey);
  return id ? { id, name: register?.stores[storeKey]?.register_name ?? '' } : null;
}

export class RegisterIdInvalidError extends Error {
  constructor() {
    super('register_id_invalid');
    this.name = 'RegisterIdInvalidError';
  }
}

/** The register's store works in another currency (`RegisterInfo.currencyMismatch`), so this till can't bind to it or open at it. Its message can be shown to a cashier as it is. */
export class RegisterOtherCurrencyError extends Error {
  constructor() {
    super('This register belongs to a store with another currency. Choose another register.');
    this.name = 'RegisterOtherCurrencyError';
  }
}

/**
 * Binds this till to a register. With the store's `counters` (a whole `RegisterInfo` can be passed), the register's own
 * counters are raised to them in the same write, by the rule of `adoptStoreCounters`. A row whose store has another
 * currency is refused with `RegisterOtherCurrencyError`; one whose currency is unknown gives its number only (#3335).
 */
export async function bindRegister(host: RegisterHost, storeKey: string,
  register: { id: string | null; name: string | null; counters?: Partial<StoreCounters>; currencyMismatch?: RegisterInfo['currencyMismatch'] }) {
  if (typeof register.id === 'string' && (register.id.length === 0 || register.id.length > MAX_REGISTER_ID_LENGTH)) {
    throw new RegisterIdInvalidError();
  }
  if (register.currencyMismatch === 'other') throw new RegisterOtherCurrencyError();
  const counters = register.currencyMismatch ? { lastClosureNumber: register.counters?.lastClosureNumber } : register.counters;
  return modifyStore(host, storeKey, (store) => {
    const bound = { ...(store ?? { sale_counter: 0 }), register_id: register.id, register_name: register.name };
    return (register.id === null ? undefined : raiseCounters(bound, register.id, [counters])) ?? bound;
  });
}

export function unbindRegister(host: RegisterHost, storeKey: string) {
  return modifyStore(host, storeKey, (store) => store && { ...store, register_id: null, register_name: null });
}

export async function nextSaleCounter(host: RegisterHost, storeKey: string): Promise<number> {
  let counter = 0;
  await modifyStore(host, storeKey, (store) => {
    counter = (store?.sale_counter ?? 0) + 1;
    return { ...(store ?? {}), sale_counter: counter };
  });
  return counter;
}

function withRegister(store: RegisterStore | undefined, registerId: string, bucket: RegisterBucket): RegisterStore {
  const base = store ?? { sale_counter: 0 };
  return { ...base, registers: { ...base.registers, [registerId]: bucket } };
}

/** Records when this register first enabled commands, once, in an atomic write. */
export async function markCommandsSince(host: RegisterHost, storeKey: string, registerId: string, now: string): Promise<string> {
  let since = now;
  await modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    since = register.commands_since ?? now;
    if (register.commands_since !== undefined) return undefined;
    return withRegister(store, registerId, { ...register, commands_since: since });
  });
  return since;
}

/**
 * Mints the register's next closure number. Given the closure draft, it reserves the draft with
 * its number and perpetual totals in the same atomic write, and a retry of the same draft gets the
 * same number back. A different draft is refused while an earlier one is reserved but not yet
 * applied (`closure_write_incomplete`).
 */
export async function mintClosureNumber(
  host: RegisterHost,
  storeKey: string,
  registerId: string,
  closure?: Closure,
): Promise<number> {
  let number = 0;
  await modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    const reservation = register.closure_reservation;
    if (closure && reservation?.row.id === closure.id && !!reservation.row.number_retried === !!closure.number_retried) {
      number = reservation.row.number;
      return undefined;
    }
    if (closure && reservation && reservation.row.id !== closure.id && !reservation.applied) {
      throw new Error('closure_write_incomplete');
    }
    number = (register.last_closure_number ?? 0) + 1;
    // A re-mint of a closure whose period was already applied to the register must not
    // add it again: the register totals already carry it.
    const applied = closure && reservation?.row.id === closure.id && reservation.applied ? reservation.row : null;
    const sales = closure
      ? (register.perpetual_sales_total_minor ?? 0) - (applied?.period_sales_total_minor ?? 0) + closure.period_sales_total_minor
      : 0;
    const refunds = closure
      ? (register.perpetual_refunds_total_minor ?? 0) - (applied?.period_refunds_total_minor ?? 0) + closure.period_refunds_total_minor
      : 0;
    const next = closure
      ? {
          row: { ...closure, number, perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunds },
          applied: !!applied || !!closure.number_retried,
        }
      : reservation;
    return withRegister(store, registerId, {
      ...register,
      last_closure_number: number,
      ...(next ? { closure_reservation: next } : {}),
      // An applied period follows the closure row it came from.
      ...(applied ? { perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunds } : {}),
    });
  });
  return number;
}

export type StoreCounters = NonNullable<RegisterCommandResult['counters']>;
const STORE_COUNTERS = [['last_closure_number', 'lastClosureNumber'], ['perpetual_sales_total_minor', 'perpetualSalesTotalMinor'],
  ['perpetual_refunds_total_minor', 'perpetualRefundsTotalMinor']] as const;

/** The store with the register's counters raised to `counters`; `undefined` when nothing rises. */
function raiseCounters(store: RegisterStore | undefined, registerId: string,
  counters: ReadonlyArray<Partial<StoreCounters> | undefined>): RegisterStore | undefined {
  const register = store?.registers?.[registerId] ?? {};
  const raised: Partial<RegisterCounters> = {};
  for (const [local, remote] of STORE_COUNTERS) for (const entry of counters) {
    const value: unknown = entry?.[remote];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > (raised[local] ?? register[local] ?? 0)) raised[local] = value;
  }
  return Object.keys(raised).length ? withRegister(store, registerId, { ...register, ...raised }) : undefined;
}

/**
 * Raises the register's counters to the store's (`RegisterCommandResult.counters`, #651), each field on its own: the
 * store's figure is a floor, so a counter only rises, and one the till is ahead on (closures not yet sent) stays. A field
 * that isn't a safe non-negative integer is ignored. A reserved closure keeps its number and totals.
 *
 * A host calls it at start-up and on reconnect for the register already bound, with its row from `listRegisters`:
 * `adoptStoreCounters(host, storeKey, row.id, [row.counters])`. Unlike `bindRegister` it never touches the binding, so it
 * cannot undo a pick made while the list was loading.
 */
export function adoptStoreCounters(host: RegisterHost, storeKey: string, registerId: string,
  counters: ReadonlyArray<Partial<StoreCounters> | undefined>) {
  return modifyStore(host, storeKey, (store) => raiseCounters(store, registerId, counters));
}

/**
 * Records the closures renumbered after a refusal (#655), in number order: the register's last number and totals are
 * set outright to the last one's, the store's counter plus this till's unsent closures (no max: on a refusal the
 * store's counter is the truth), and a reservation holding one of them takes its new row, keeping `applied`. Each
 * field is set, not added, so a repeat changes nothing. With `numbersOnly` (the store gave no totals, #3335) the totals
 * are never lowered: a store total taken over since the last report stays.
 */
export function renumberClosures(host: RegisterHost, storeKey: string, registerId: string, rows: Closure[], numbersOnly = false) {
  const last = rows[rows.length - 1];
  return modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    const reservation = register.closure_reservation;
    const row = rows.find(({ id }) => id === reservation?.row.id);
    const total = (key: 'perpetual_sales_total_minor' | 'perpetual_refunds_total_minor') =>
      numbersOnly ? Math.max(register[key] ?? 0, last[key]) : last[key];
    return withRegister(store, registerId, {
      ...register,
      last_closure_number: last.number,
      perpetual_sales_total_minor: total('perpetual_sales_total_minor'),
      perpetual_refunds_total_minor: total('perpetual_refunds_total_minor'),
      ...(reservation && row ? { closure_reservation: { ...reservation, row } } : {}),
    });
  });
}

/**
 * Sets the register's perpetual refunds to the store's figure from its newest applied closure answer (rule R), so it
 * lowers as well as raises: besides a number refusal (`renumberClosures`), the one exception to "never lowered".
 * Nothing is written when the register's last number isn't `lastClosureNumber` (a mint has started since, or the till
 * is behind), when a reserved closure is not yet applied, or when the figure is already the store's. Every other
 * field stays, sales included, so a repeat changes nothing.
 */
export function settleStoreRefunds(host: RegisterHost, storeKey: string, registerId: string,
  { lastClosureNumber, perpetualRefundsTotalMinor }: Required<Pick<StoreCounters, 'lastClosureNumber' | 'perpetualRefundsTotalMinor'>>) {
  return modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    if (register.last_closure_number !== lastClosureNumber || register.closure_reservation?.applied === false
      || register.perpetual_refunds_total_minor === perpetualRefundsTotalMinor) return undefined;
    return withRegister(store, registerId, { ...register, perpetual_refunds_total_minor: perpetualRefundsTotalMinor });
  });
}

/**
 * Adds a closed period to the register's perpetual totals. With `closureId`, it applies that
 * reserved closure once: the totals become the reservation's, and a repeat does nothing.
 */
export function advancePerpetual(
  host: RegisterHost,
  storeKey: string,
  registerId: string,
  period: { salesMinor: number; refundsMinor: number; closureId?: string },
) {
  return modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    const reservation = register.closure_reservation;
    if (period.closureId && (!reservation || reservation.row.id !== period.closureId || reservation.applied)) {
      return undefined;
    }
    const sales = register.perpetual_sales_total_minor ?? 0;
    const refunds = register.perpetual_refunds_total_minor ?? 0;
    return withRegister(store, registerId, {
      ...register,
      ...(period.closureId && reservation ? { closure_reservation: { ...reservation, applied: true } } : {}),
      perpetual_sales_total_minor: period.closureId && reservation
        ? Math.max(sales, reservation.row.perpetual_sales_total_minor)
        : sales + period.salesMinor,
      perpetual_refunds_total_minor: period.closureId && reservation
        ? Math.max(refunds, reservation.row.perpetual_refunds_total_minor)
        : refunds + period.refundsMinor,
      counters_started_at: register.counters_started_at ?? new Date().toISOString(),
    });
  });
}

/**
 * Adds closure ids to the register's swept set (ADR-032, the #158 follow-ups), once each: the
 * orphan-stamp sweep's bound, so a closure already checked costs the sweep no `pos_orders` query.
 */
export function markClosuresSwept(host: RegisterHost, storeKey: string, registerId: string, closureIds: readonly string[]) {
  return modifyStore(host, storeKey, (store) => {
    const register = store?.registers?.[registerId] ?? {};
    const swept = new Set(register.swept_closure_ids);
    closureIds.forEach((closureId) => swept.add(closureId));
    return withRegister(store, registerId, { ...register, swept_closure_ids: [...swept] });
  });
}
