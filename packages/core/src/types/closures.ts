import type { SyncContext } from './connector';

/** A manager's sign-in for one approval (ADR-082, ADR-093): sent straight to the store; never logged, kept or put in an error. */
export interface ApproverCredentials { username: string; password: string }

/** A correction the store appended to a closure (ADR-032, ADR-093), money in integer minor units. */
export type Correction = {
  id: number; type: 'late_sale' | 'late_refund' | 'late_movement' | 'recount'; created_at: string;
  actor: { id: string; name: string }; approver: { id: string; name: string } | null; reason: string;
  figures: { expected_delta?: Record<string, number>; cash_delta?: number; sales_delta?: number; refunds_delta?: number;
    counted?: Record<string, number>; variance?: Record<string, number> };
};

/** A Z closure as the store holds it (ADR-093), money in minor units. A figure the store withholds from this user is absent, never 0. */
export interface StoreClosure {
  id: string; number: number; registerId: string; sessionId: string; storeId?: string; reason: string; businessDay?: string;
  openedAt: string; closedAt: string;
  /** The user who closed the till, shaped like `Correction.actor`. Absent when the store did not say, never anonymous; `name` is absent when the store withholds or lacks it (ADR-093 item 7). */
  closedBy?: { id: string; name?: string };
  /** The till's opening float in minor units: `counted` is the cash counted in, `expected` what the till expected (as WCPOS v2 shows, counted else expected).
   * Each half is absent when the store did not give it; the whole field is absent when neither is (a blind user's row has no float). */
  openingFloat?: { counted?: number; expected?: number };
  /** The cashier's count note as `countNoteOf` cleans it (#1218). Absent when the closure has none or the store withholds it; a blind user's row has no breakdowns. */
  countNote?: string;
  printedAt?: string; printCount: number; lastPrintedAt?: string;
  expected?: Record<string, number>; tillExpected?: Record<string, number>; counted?: Record<string, number>; variance?: Record<string, number>;
  periodSalesTotalMinor?: number; periodRefundsTotalMinor?: number; perpetualSalesTotalMinor?: number; perpetualRefundsTotalMinor?: number;
  unsyncedCount: number; unsyncedTotalMinor?: number; correctionsCount?: number; corrections?: Correction[];
  /** Every money figure is left out, a correction's too, never converted: the closure's store works in another currency than the till's
   * (`other`), or that cannot be told (`unknown`). Absent: the money is the till's, or the connector does not say. */
  currencyMismatch?: 'other' | 'unknown';
  /** Why the two `perpetual*` totals are left out of a report whose own money is given. `other`: a report they add up is in another currency than the
   * till's. `unknown`: that cannot be told. `too_many`: the register has too many reports to check them all (Woo: 1,000); it does not say that
   * currencies differ. `missing_report`: a report they add up is not in the store's list of this register's reports, because its number was
   * skipped or this user may not see it. Absent when they are given, when this user may not see them, and when `currencyMismatch` says it already. */
  runningTotalsMismatch?: 'other' | 'unknown' | 'too_many' | 'missing_report';
}

/** The store's Z closures (ADR-093): online, read-through. Reads reject with `ConnectorUnauthorizedError` for a 401 or 403. */
export interface ClosureReads {
  /** Newest first. `hasMore` is true when the page came back full. */
  list(context: SyncContext, query?: { registerId?: string; after?: string; before?: string; page?: number; perPage?: number }): Promise<{ items: StoreClosure[]; hasMore: boolean }>;
  /** One closure with its `corrections`; `null` when the store has none by that id. */
  get(context: SyncContext, id: string): Promise<StoreClosure | null>;
  last(context: SyncContext, registerId: string): Promise<StoreClosure | null>;
  /** Appends a recount (`counted` names every tender, `cash` included). Replay-safe by `correctionId`. `closure` is absent when this user may not read closures.
   * `approval_locked` when the store refuses further approval attempts for that name for now (a lockout after failed attempts, or an attempt it cannot count); `invalid` when the store refuses the body (id, counted or reason). */
  recount(context: SyncContext, id: string, input: { correctionId: string; counted: Record<string, number>; reason: string; approval?: ApproverCredentials }): Promise<{ closure?: StoreClosure } | { refused: 'approval_required' | 'approval_invalid' | 'approval_forbidden' | 'approval_locked' | 'invalid' | 'not_found' }>;
  /** Records one print and returns the closure; `forbidden` when this user may not print closures. */
  markPrinted(context: SyncContext, id: string): Promise<StoreClosure | { refused: 'forbidden' | 'not_found' }>;
}
