/**
 * A register (till) in the store's register directory (v2 parity A4). Platform-neutral: each connector maps its own
 * register model onto it. Money is integer minor units of the store's currency.
 * The cash variance threshold is not here: it is the store's (ADR-082, `capabilities.registerApproval`).
 */
export interface RegisterInfo {
  /** The platform's register id. */
  id: string;
  /** The register's display name, as the cashier picks it. */
  name: string;
  /** The platform's id of the store the register belongs to; absent when the platform names none. */
  storeId?: string;
  /** The cash the drawer should open with; absent when the store sets none. */
  defaultFloatMinor?: number;
  /** When the register is due to close: a local store time, `HH:MM` on a 24-hour clock; absent when the store sets none. */
  expectedCloseTime?: string;
  /**
   * The register's last closure number and running totals at the store, in minor units: a floor for the till's own
   * (`bindRegister` in @tallyui/pos); absent when the store does not say. The two totals are both there or both absent;
   * absent: the store's running totals are not known to be in the till's currency (`registerTotals` may tell).
   */
  counters?: { lastClosureNumber: number; perpetualSalesTotalMinor?: number; perpetualRefundsTotalMinor?: number };
  /**
   * The register's money (`defaultFloatMinor`, the totals of `counters`) is left out, never converted: its store works in another
   * currency than the till's (`other`), or that cannot be told (`unknown`). Absent: the money is the till's, or the
   * connector does not say.
   */
  currencyMismatch?: 'other' | 'unknown';
}
