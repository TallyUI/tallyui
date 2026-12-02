import type { StoreClosure } from '@tallyui/core';

/** The Closures room's tablet breakpoint, as v2's useIsPhone. */
export const WIDE_MIN_WIDTH = 768;

/** One store Z closure as the Closures room lists it. The host stamps `day` and the names. */
export interface ClosureRow {
  closure: StoreClosure;
  /** The closure's business day, `YYYY-MM-DD`: `closure.businessDay`, else its opening day in store time. */
  day: string;
  registerName?: string;
  closerName?: string;
  /** Host-stamped opening cash in minor units: counted float, else expected. Absent means unknown. */
  openingFloatMinor?: number;
  /** Closed on this device and not yet on the store. */
  unsynced?: boolean;
  /** Offline and not cached: the row is shown dimmed and cannot be opened. */
  unavailable?: boolean;
}

/** An open or counting till in the room's scope (rendered by SessionCard). */
export interface OpenSessionRow {
  id: string; registerName: string; openedAt: string; openedByName?: string;
  /** The opener's cashier id; the cashier filter matches it. */
  openedBy?: string;
  sales?: number; expectedMinor?: number; status: 'open' | 'counting';
  /** Host-stamped counted opening float in minor units. Absent means unknown. */
  countedFloatMinor?: number;
  /** Host-stamped expected opening float in minor units. Absent means unknown. */
  expectedFloatMinor?: number;
}
