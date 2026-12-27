/**
 * The closures list's pure selectors (ADR-032): a requested scope clamped to the local history
 * window, and its rows within that scope, newest first. Port provenance (ADR-032 amendment 1):
 * WCPOS `next` `3b5331b5c` `use-closure-rows.ts` — `ClosureScope`, `clampClosureScope` and
 * `selectClosureRows`. The paging hook is ported in `use-closure-rows.ts`.
 */
import { countNoteOf, type StoreClosure } from '@tallyui/core';
import { businessDayOf } from './session-store';
import type { Closure } from './schemas';

export type ClosureScope = {
  from: string;
  to: string;
  registerId: string;
  storeKey?: string;
  cashier?: string;
};

/**
 * WCPOS's `HISTORY_DAYS` (`@wcpos/sync-core`) bounds how far back local report history reaches
 * without a server aggregation call. Its value is 92 (wcpos/roadmap#332, "the 92-day reach").
 */
const DEFAULT_HISTORY_DAYS = 92;

/** `day` minus `days` calendar days, both `yyyy-MM-dd`: calendar arithmetic, not a zone conversion. */
function daysBefore(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - days);
  return at.toISOString().slice(0, 10);
}

/** Clamps a requested scope's `from`/`to` to `today` and to `historyDays` before it. */
export function clampClosureScope(
  scope: ClosureScope,
  today: string,
  historyDays = DEFAULT_HISTORY_DAYS,
): ClosureScope {
  const min = daysBefore(today, historyDays);
  const clamp = (day: string) => (day < min ? min : day > today ? today : day);
  return { ...scope, from: clamp(scope.from), to: clamp(scope.to) };
}

/**
 * Rows within `scope`, newest business day first, then newest `closed_at`. A row with no
 * `business_day` (a legacy or remote row) gets one from `opened_at` in `timezone`, reusing a2's
 * `businessDayOf` rather than duplicating it. Register and cashier are optional filters; the
 * store is not — a row's `store_key` must equal `scope.storeKey` (both `null` when neither is
 * set), as WCPOS always compared `store_id`. A closure with no `store_key` (absent or `null`)
 * counts as this store's (#665), as `register-adoption.ts` does when it renumbers.
 */
export function selectClosureRows(rows: readonly Closure[], scope: ClosureScope, timezone: string) {
  return rows
    .map((row) => ({
      ...row,
      business_day: row.business_day || businessDayOf(row.opened_at, timezone),
    }))
    .filter(
      (row) =>
        row.business_day >= scope.from &&
        row.business_day <= scope.to &&
        (!scope.registerId || row.register_id === scope.registerId) &&
        (row.store_key ?? scope.storeKey ?? null) === (scope.storeKey ?? null) &&
        (scope.cashier === undefined || row.closed_by === scope.cashier),
    )
    .sort((a, b) => b.business_day.localeCompare(a.business_day) || b.closed_at.localeCompare(a.closed_at));
}

/** One closure as the Closures room lists it: the store's shape, its business day, and whether the store still lacks it. */
export interface ClosureListRow {
  closure: StoreClosure;
  /** `yyyy-MM-dd`: the closure's business day, else its opening day in store time. */
  day: string;
  /** Closed on this device and the store has not applied it yet. */
  unsynced: boolean;
}

/** A local closure in the store's shape (ADR-093 `StoreClosure`). */
export function storeClosureOf(row: Closure): StoreClosure {
  const countNote = countNoteOf(row.breakdowns?.variance_note);
  return {
    id: row.server_closure_id ?? row.id, number: row.number, registerId: row.register_id, sessionId: row.session_id,
    reason: 'end_of_day', // Local closures carry no reason; the Woo connector's default (closures.ts:64).
    ...(row.business_day && { businessDay: row.business_day }),
    openedAt: row.opened_at, closedAt: row.closed_at,
    ...(row.closed_by && { closedBy: { id: row.closed_by } }),
    ...(countNote !== undefined && { countNote }),
    ...(typeof row.printed_at === 'string' && { printedAt: row.printed_at }), printCount: row.print_count,
    expected: row.expected, tillExpected: row.till_expected, counted: row.counted, variance: row.variance,
    periodSalesTotalMinor: row.period_sales_total_minor, periodRefundsTotalMinor: row.period_refunds_total_minor,
    perpetualSalesTotalMinor: row.perpetual_sales_total_minor, perpetualRefundsTotalMinor: row.perpetual_refunds_total_minor,
    unsyncedCount: row.unsynced_count, unsyncedTotalMinor: row.unsynced_total_minor,
    ...(typeof row.corrections_count === 'number' && { correctionsCount: row.corrections_count }),
  };
}

/** v2's merge (use-closure-rows.ts:241-258) within `scope`, excluding store rows that name a different `storeId` when set, and the till's own copies of those unless still pending. */
export function mergeClosureRows({ server, local, pendingIds, scope, timezone, storeId }: {
  server: readonly StoreClosure[];
  local: readonly Closure[];
  /** Local closure ids (`Closure.id`) whose `closure.submit` the store has not applied. */
  pendingIds: ReadonlySet<string>;
  storeId?: string;
  scope: ClosureScope;
  timezone: string;
}): ClosureListRow[] {
  const scoped = selectClosureRows(local, scope, timezone);
  const byId = new Map<string, ClosureListRow>();
  const elsewhere = new Set<string>();
  for (const closure of server) {
    if (storeId !== undefined && closure.storeId !== undefined && closure.storeId !== storeId) {
      elsewhere.add(closure.id);
      continue;
    }
    byId.set(closure.id, { closure, day: closure.businessDay || businessDayOf(closure.openedAt, timezone), unsynced: false });
  }
  for (const row of scoped) {
    const key = row.server_closure_id ?? row.id;
    const pending = pendingIds.has(row.id);
    if (elsewhere.has(key) && !pending) continue;
    const listed = byId.get(key);
    if (!listed || pending) {
      byId.set(key, { closure: storeClosureOf(row), day: row.business_day, unsynced: pending });
    } else {
      const printedAt = row.printed_at ?? listed.closure.printedAt;
      byId.set(key, { ...listed, unsynced: false, closure: { ...listed.closure,
        printCount: Math.max(listed.closure.printCount, row.print_count), ...(typeof printedAt === 'string' && { printedAt }),
      } });
    }
  }
  return [...byId.values()].filter(({ closure, day }) => scope.from <= day && day <= scope.to &&
    (!scope.registerId || closure.registerId === scope.registerId) &&
    (scope.cashier === undefined || closure.closedBy?.id === scope.cashier))
    .sort((left, right) => right.day.localeCompare(left.day) || right.closure.closedAt.localeCompare(left.closure.closedAt));
}
