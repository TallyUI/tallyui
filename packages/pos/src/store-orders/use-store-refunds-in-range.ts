import { useEffect, useMemo, useState } from 'react';
import { StoreRefundsUnsupportedError } from '@tallyui/core';
import type { ListRefundsQuery, StoreOrder, StoreRefund, StoreRefundOrphan, StoreRefundPage, SyncContext, TallyConnector } from '@tallyui/core';
import type { DayRange, ReportRefund } from '../reports/types';
import { refundRowAmount } from '../reports/refund-rows';
import { orderFiltersQuery } from '../sale/order-filters-query';
import type { OrderDownloadProgress } from './use-store-orders-in-range';

export interface StoreRefundsRangeQuery {
  /** The report's store days, inclusive. */
  range: DayRange;
  /** IANA zone of the store, or 'device' (as SalesFiguresInput.timezone). */
  timezone: string;
  /** The report's currency (StoreOrder.currency). A refund in any other currency is never counted. */
  currency: string;
  /** Set fields restrict the report; a refund counts only when its order carries the same value for every set field. */
  scope?: { storeId?: string; cashierId?: string; registerId?: string; createdVia?: string };
}
export interface OtherCurrencyRefunds { currency: string; count: number; amountMinor: number }
export interface StoreRefundsInRange {
  /**
   * The report's refunds as report rows, with any whose amount cannot be counted, unless the date of such a bad row
   * cannot be read either: that one is in `unreadable`, not here. undefined when the store has no dated refunds: the
   * report then uses its orders' embedded refunds.
   */
  refunds: ReportRefund[] | undefined;
  orphans: StoreRefundOrphan[];
  /** Rows that could not be read, and bad rows that could not be placed. Pass it to `salesFigures` as `unreadableRefunds`. */
  unreadable: number;
  /** Distinct ids of refunds' orders the connector could not read, in the order reported. Absent when none. */
  unreadableOrders?: string[];
  unscoped: StoreRefund[];
  otherCurrency: OtherCurrencyRefunds[];
  progress: OrderDownloadProgress | null;
  error: unknown | null;
  complete: boolean;
}

/** The most `ListRefundsQuery.perPage` allows. */
const PER_PAGE = 100;
/** The error a read ends with when a page says `hasMore: true` but adds no new refund or orphan id. */
const STALLED = 'listRefunds answered hasMore: true with a page that added no new refund';
/** How long a read without a scope waits for a page's order numbers: 15 s covers a slow store on a poor till connection. */
const ORDER_NUMBERS_WAIT_MS = 15_000;
const SCOPE_FIELDS = ['storeId', 'cashierId', 'registerId', 'createdVia'] as const;

type Sorted = Pick<StoreRefundsInRange, 'orphans' | 'unscoped' | 'otherCurrency' | 'unreadable' | 'unreadableOrders'> & { refunds: ReportRefund[] };
type Read = Sorted & {
  connector: TallyConnector;
  context: SyncContext;
  key: string;
  /** Distinct refund and orphan ids plus unreadable rows reported by the connector. */
  downloaded: number;
  total: number | null;
} & ({ status: 'reading' | 'complete' | 'unsupported' } | { status: 'error'; error: unknown });

const EMPTY = { orphans: [], unscoped: [], otherCurrency: [], unreadable: 0 };
const IDLE: StoreRefundsInRange = { ...EMPTY, refunds: undefined, progress: null, error: null, complete: false };
const NO_DATED: StoreRefundsInRange = { ...IDLE, complete: true };
const STARTING: StoreRefundsInRange = { ...EMPTY, refunds: [], progress: { downloaded: 0, total: null }, error: null, complete: false };

/** Whether `at` reads as an instant. Follows `businessDayOf`, which throws on any other value. */
const readsAsInstant = (at: unknown) =>
  typeof at === 'string' && !Number.isNaN(new Date(at.endsWith('Z') ? at : `${at}Z`).getTime());

/** The looked-up orders, or none when the lookup throws, rejects, gives no array or runs out of time (`onLate`). */
function ordersWithinWait(run: () => Promise<StoreOrder[]>, onLate: () => void): Promise<StoreOrder[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<StoreOrder[]>((resolve) => {
    timer = setTimeout(() => { onLate(); resolve([]); }, ORDER_NUMBERS_WAIT_MS);
  });
  // The async call turns a throw at once into a rejection.
  const lookup = (async () => run())().then((orders) => (Array.isArray(orders) ? orders : []), () => []);
  return Promise.race([lookup, expiry]).finally(() => clearTimeout(timer));
}

/** Calls `listRefunds` page after page, one at a time, until a page has `hasMore: false` or `live()` turns false. */
async function readPages(
  connector: TallyConnector,
  context: SyncContext,
  dateRange: ListRefundsQuery['dateRange'],
  live: () => boolean,
  onPage: (page: StoreRefundPage, first: boolean) => Promise<void>,
): Promise<void> {
  for (let page = 1; ; page++) {
    // Yield first so a read abandoned before its call (StrictMode's double effect) calls nothing.
    await Promise.resolve();
    if (!live()) return;
    const result = await connector.listRefunds!(context, { page, perPage: PER_PAGE, dateRange });
    if (!live()) return;
    await onPage(result, page === 1);
    if (!live() || !result.hasMore) return;
  }
}

/**
 * Every refund a store made in the report's store days, read online page by page from `listRefunds` (ADR-081
 * decision 7), as `useStoreOrdersInRange` reads orders (decision 6). Nothing is stored or cached.
 *
 * - Idle (`refunds: undefined`, `complete: false`, nothing called) without `connector`, `context` or `query`.
 * - No `connector.listRefunds`, or a page rejecting with `StoreRefundsUnsupportedError`: `refunds: undefined`,
 *   `complete: true`, so `salesFigures` uses the orders' embedded refunds.
 * - The read's `dateRange` is the store days' UTC bounds (`orderFiltersQuery`). While reading, `progress` is
 *   `{ downloaded, total }`: distinct refund and orphan ids plus connector-reported unreadables, and page 1's `total` or `null`.
 * - One id set covers refunds and orphans. The first copy stays. Page 1, a page that adds a new id, and a last page with
 *   no refund and no orphan row at all each add their whole `unreadable`. A last page with rows but no new id adds only
 *   what it reports above the sum the pages before it added: up to that sum its unreadables may be repeats too. Bad rows
 *   counted here (below) are not in that sum. A `hasMore: true` page that adds no new id stops the read with an `Error`,
 *   its unreadables not counted.
 * - Each fresh refund is sorted into exactly one place, so none is in two of `refunds`, `unscoped`, `otherCurrency`
 *   and `orphans`. When `getOrders` exists, each page fetches its not-yet-asked parent orders for their numbers.
 *   An order the connector reports as unreadable appears in `unreadableOrders` and is treated like a missing order.
 *   Without a set `scope` field, an order not returned leaves only its number out. With a set field,
 *   an order not returned (or no `getOrders`) makes the refund `unscoped`. An order with a different value in any set
 *   field puts it outside the report, in no list; else an order missing a set field makes it `unscoped`. Then a
 *   refund in `query.currency` is counted in `refunds`, in the store's order; any other goes to `otherCurrency`, one
 *   row per currency, sorted by code. `orphans` are kept as they come. Only `refunds` is ever summed.
 * - A fresh row whose amount `refundRowAmount` cannot count is sorted the same way. One of this report stays in
 *   `refunds` with its amount and kind as sent, so `salesFigures` names it in `uncountedRefunds` and sums nothing.
 *   One outside the report is in no list. One that would be `unscoped` or `otherCurrency`, or whose `refundedAt` cannot
 *   be read as an instant, only adds to `unreadable`.
 * - A page with `hasMore: false`, its orders resolved, finishes: `complete: true`, `progress: null`. Reporting an
 *   unreadable order lets the read continue. In an unscoped read a `getOrders` that throws, rejects, answers anything
 *   but an array or takes longer than 15 seconds costs only the page's order numbers: every refund is still counted.
 *   After one that took too long, the read's later pages do not ask for theirs. A scoped read waits for `getOrders`
 *   however long it takes and stops when it throws or rejects, as for any other `listRefunds` rejection. `error`
 *   holds the rejection, `progress` is `null` and what was counted stays.
 * - Pass `refunds` to `salesFigures` only once `complete` is `true`. While `progress` is set the list is partial.
 *   After an `error` it is partial and `complete` stays `false`: the report shows the error and gives no refund
 *   figure. It does not fall back to the embedded basis, so it never passes `undefined` for a failed read. With a
 *   report `compare` period, `query.range` spans both periods. `unscoped`, `otherCurrency`, `orphans` and
 *   `unreadable` then count the whole read, and `unreadableOrders` covers both periods.
 * - A `query` that differs by value, or a new `connector` or `context`, abandons the read and starts again from
 *   page 1, showing none of the old rows; an equal new object changes nothing. Unmounting abandons the read.
 *
 * Offset paging over a live store can repeat a row, which is dropped, or push a row past a page boundary mid-read,
 * which is then missed until the next read.
 */
export function useStoreRefundsInRange(
  connector: TallyConnector | null,
  context: SyncContext | null,
  query: StoreRefundsRangeQuery | null,
): StoreRefundsInRange {
  const key = query ? JSON.stringify(query) : null;
  const [read, setRead] = useState<Read | null>(null);

  useEffect(() => {
    if (!connector?.listRefunds || !context || key === null) return;
    const q = JSON.parse(key) as StoreRefundsRangeQuery;
    const scope = SCOPE_FIELDS.filter((field) => q.scope?.[field] !== undefined);
    let live = true;
    const seen = new Set<string>();
    const asked = new Set<string>();
    const unreadableOrders = new Set<string>();
    const onUnreadable = (id: string) => { unreadableOrders.add(id); };
    const orders = new Map<string, StoreOrder>();
    /** Whether an unscoped lookup ran out of time: later pages then go without their order numbers. */
    let numbersLate = false;
    /** What the pages so far added to `unreadable`, without the bad rows counted here. */
    let reported = 0;
    let current: Read = { connector, context, key, ...EMPTY, refunds: [], downloaded: 0, total: null, status: 'reading' };
    const take = (row: { id: string }) => !seen.has(row.id) && seen.add(row.id).has(row.id);
    const dateRange = orderFiltersQuery({ dateRange: q.range }, q.timezone).dateRange;
    readPages(connector, context, dateRange, () => live, async (page, first) => {
      const fresh = page.refunds.filter(take);
      const orphans = page.orphans.filter(take);
      if (page.hasMore && fresh.length + orphans.length === 0) throw new Error(STALLED);
      if (connector.getOrders) {
        const ids = [...new Set(fresh.map((refund) => refund.orderId))].filter((id) => !asked.has(id));
        ids.forEach((id) => asked.add(id));
        if (ids.length && !numbersLate) {
          const lookup = () => connector.getOrders!(context, ids, { onUnreadable });
          for (const order of await (scope.length ? lookup() : ordersWithinWait(lookup, () => { numbersLate = true; }))) orders.set(order.id, order);
        }
        if (!live) return;
      }
      const refunds = [...current.refunds];
      const unscoped = [...current.unscoped];
      const other = new Map(current.otherCurrency.map((row) => [row.currency, row]));
      const repeats = !first && fresh.length + orphans.length === 0 && page.refunds.length + page.orphans.length > 0;
      const pageUnreadable = Math.max(0, (page.unreadable ?? 0) - (repeats ? reported : 0));
      reported += pageUnreadable;
      let unreadable = current.unreadable + pageUnreadable;
      for (const refund of fresh) {
        const amountMinor = refundRowAmount(refund);
        const order = orders.get(refund.orderId);
        if (scope.length) {
          if (order && scope.some((field) => order[field] !== undefined && order[field] !== q.scope![field])) continue;
          if (!order || scope.some((field) => order[field] === undefined)) {
            if (amountMinor === undefined) unreadable += 1;
            else unscoped.push(refund);
            continue;
          }
        }
        if (refund.currency === q.currency && (amountMinor !== undefined || readsAsInstant(refund.refundedAt))) {
          refunds.push({ id: refund.id, orderId: refund.orderId, at: refund.refundedAt, amountMinor: amountMinor ?? refund.amountMinor,
            ...(refund.kind !== undefined ? { kind: refund.kind } : {}),
            ...(typeof order?.reference === 'string' && order.reference !== '' ? { orderReference: order.reference } : {}),
            ...(typeof refund.reason === 'string' && refund.reason.trim() ? { reason: refund.reason } : {}) });
          continue;
        }
        if (amountMinor === undefined) { unreadable += 1; continue; }
        const row = other.get(refund.currency) ?? { currency: refund.currency, count: 0, amountMinor: 0 };
        other.set(refund.currency, { ...row, count: row.count + (refund.kind ? 0 : 1), amountMinor: row.amountMinor + amountMinor });
      }
      current = {
        ...current, refunds, unscoped, orphans: [...current.orphans, ...orphans],
        otherCurrency: [...other.values()].sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)),
        unreadable, downloaded: current.downloaded + fresh.length + orphans.length + pageUnreadable,
        total: first ? (page.total ?? null) : current.total,
        status: page.hasMore ? 'reading' : 'complete',
      };
      setRead({ ...current, unreadableOrders: [...unreadableOrders] });
    }).catch((error: unknown) => {
      if (!live) return;
      current = error instanceof StoreRefundsUnsupportedError ? { ...current, status: 'unsupported' } : { ...current, status: 'error', error };
      setRead({ ...current, unreadableOrders: [...unreadableOrders] });
    });
    // Abandons the read in flight on a new connector, context or query value, or on unmount, and clears its published
    // value so a switch back cannot show it; the memo's check covers the render before this cleanup runs.
    return () => {
      live = false;
      setRead(null);
    };
  }, [connector, context, key]);

  return useMemo(() => {
    if (!connector || !context || key === null) return IDLE;
    if (!connector.listRefunds) return NO_DATED;
    // A read for another connector, context or query is stale: the current one is only starting.
    if (!read || read.connector !== connector || read.context !== context || read.key !== key) return STARTING;
    if (read.status === 'unsupported') return NO_DATED;
    const { refunds, orphans, unreadable, unreadableOrders, unscoped, otherCurrency, downloaded, total } = read;
    const progress = read.status === 'reading' ? { downloaded, total } : null;
    const error = read.status === 'error' ? read.error : null;
    return { refunds, orphans, unreadable, unscoped, otherCurrency, progress, error, complete: read.status === 'complete',
      ...(unreadableOrders?.length ? { unreadableOrders } : {}) };
  }, [connector, context, key, read]);
}
