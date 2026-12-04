import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConnectorUnauthorizedError, type Correction, type StoreClosure, type SyncContext, type TallyConnector } from '@tallyui/core';
import { clampClosureScope, mergeClosureRows, selectClosureRows, type ClosureListRow, type ClosureScope } from './closure-rows';
import type { Closure } from './schemas';

export type ClosureRowsStatus = 'loading' | 'ready' | 'unavailable' | 'denied' | 'error';
export interface ClosureRowsOptions {
  connector: TallyConnector | null;
  context: SyncContext | null;
  /** The requested scope: clamped to `today` and the 92-day history when the store's closures are read. */
  scope: ClosureScope;
  /** The store's own id (`StoreClosure.storeId`); when set, the store's closures for another store are not listed. */
  storeId?: string;
  /** Today in store time, `yyyy-MM-dd`. */
  today: string;
  timezone: string;
  /** This device's closures (the local closures collection). */
  local: readonly Closure[];
  /** Local closure ids whose `closure.submit` the store has not applied; default none. */
  pendingIds?: ReadonlySet<string>;
  /** The register this device is bound to; scopes the local-only list. */
  boundRegisterId?: string | null;
  online: boolean;
}
export interface ClosureRows {
  /** The scope the rows are for, after the clamp or the local-only narrowing. */
  scope: ClosureScope;
  rows: ClosureListRow[];
  status: ClosureRowsStatus;
  /** Another store page can be read (and no page fill for a cashier filter or `storeId` is running). */
  hasMore: boolean;
  /** Reads the next store page; a no-op offline, without closures, while loading, after `denied` or when nothing is left. */
  loadMore: () => Promise<void>;
  /** After `error`: reads the failed page again (the same function as `loadMore`). */
  retry: () => Promise<void>;
  /** Offline: ids of listed closures this device does not hold, which cannot be opened. */
  unavailableIds: ReadonlySet<string>;
  /** Reads one closure (`closures.get`) and replaces it in the store's pages, appending it when absent; failures are ignored.
   * Call the latest `refreshRow`: one from a render before a reset (a scope, source or online change) is ignored. */
  refreshRow: (id: string) => Promise<void>;
}

const PAGE_SIZE = 50; // v2 :198: matches the REST list default.
const CORRECTION_READS = 3; // v2's cap, ledger line 24.
const emptyIds = new Set<string>();
type Held = Record<string, { count: number; corrections: Correction[] | null }>;
type PageStatus = 'idle' | 'loading' | 'ready' | 'error' | 'denied';

export function useClosureRows({ connector, context, scope, today, timezone, local, pendingIds = emptyIds,
  boundRegisterId, storeId, online }: ClosureRowsOptions): ClosureRows {
  const reads = connector?.closures;
  const needsServer = !!reads && !!context;
  const effective = needsServer ? clampClosureScope(scope, today) : {
    from: today, to: today, registerId: boundRegisterId ?? 'unbound', storeKey: scope.storeKey, cashier: scope.cashier,
  };
  const key = JSON.stringify({ ...effective, storeId });
  const source = useMemo(() => ({ key, connector, context }), [key, connector, context]);
  const initial = { source, key, gen: {} as object, rows: [] as StoreClosure[], next: 1, target: 0, more: true,
    status: 'idle' as PageStatus, held: {} as Held };
  const [page, setPage] = useState(initial);
  const [wasOnline, setWasOnline] = useState(online);
  if (wasOnline !== online) setWasOnline(online);
  if (source !== page.source) setPage(initial);
  else if (online && !wasOnline) {
    setPage({ ...initial, held: Object.fromEntries(Object.entries(page.held).filter(([, answer]) => answer.corrections !== null)) });
  }

  const { gen } = page;
  const rows = mergeClosureRows({ server: page.rows, local, pendingIds, scope: effective, timezone, storeId });
  const fillPage = (effective.cashier !== undefined || storeId !== undefined) && rows.length < page.target && page.more && page.status === 'ready';
  const { from: after, to: before, registerId } = effective;
  const loadMore = useCallback(async () => {
    if (!online || !needsServer || !page.more || page.status === 'loading' || page.status === 'denied') return;
    const target = fillPage ? page.target : rows.length + PAGE_SIZE;
    const requested = page.next;
    setPage(current => current.gen !== gen ? current : { ...current, target, status: 'loading' });
    try {
      const { items, hasMore } = await reads.list(context, {
        registerId: registerId || undefined, after, before, page: requested, perPage: PAGE_SIZE,
      });
      setPage(current => current.gen !== gen ? current : {
        ...current, rows: [...current.rows, ...items], next: requested + 1, more: hasMore, status: 'ready',
      });
    } catch (error) {
      const status = error instanceof ConnectorUnauthorizedError ? 'denied' : 'error';
      setPage(current => current.gen !== gen ? current : { ...current, status });
    }
  }, [online, needsServer, page.more, page.status, page.target, page.next, fillPage, rows.length, gen, reads, context, registerId, after, before]);
  useEffect(() => {
    if (needsServer && (page.status === 'idle' || fillPage)) void loadMore();
  }, [needsServer, page.status, fillPage, loadMore]);

  const inFlight = useMemo(() => ({ gen, keys: new Set<string>() }), [gen]);
  useEffect(() => {
    if (!needsServer || !online) return;
    for (const { closure } of rows) {
      if (inFlight.keys.size >= CORRECTION_READS) break;
      const { id, correctionsCount: count } = closure;
      const readKey = `${id}:${count}`;
      if (!count || count <= (closure.corrections?.length ?? 0) ||
        page.held[id]?.count === count || inFlight.keys.has(readKey)) continue;
      inFlight.keys.add(readKey);
      void (async () => {
        let corrections: Correction[] | null;
        try {
          corrections = (await reads.get(context, id))?.corrections ?? [];
        } catch {
          corrections = null;
        }
        inFlight.keys.delete(readKey);
        setPage(current => current.gen !== inFlight.gen ? current : {
          ...current, held: { ...current.held, [id]: { count, corrections } },
        });
      })();
    }
  }, [needsServer, online, rows, page.held, reads, context, inFlight]);

  const refreshRow = async (id: string) => {
    if (!needsServer) return;
    try {
      const detail = await reads.get(context, id);
      if (!detail) return;
      setPage(current => current.gen !== gen ? current : {
        ...current, rows: current.rows.some(row => row.id === id)
          ? current.rows.map(row => row.id === id ? detail : row) : [...current.rows, detail],
      });
    } catch {
      return;
    }
  };
  const unavailableIds = new Set<string>();
  if (!online) {
    const localIds = new Set(selectClosureRows(local, effective, timezone).map(row => row.server_closure_id ?? row.id));
    for (const { closure } of rows) if (!localIds.has(closure.id)) unavailableIds.add(closure.id);
  }
  const correctedRows = rows.map(row => {
    const answer = page.held[row.closure.id];
    return answer && answer.count === row.closure.correctionsCount && answer.corrections
      ? { ...row, closure: { ...row.closure, corrections: answer.corrections } } : row;
  });
  return {
    scope: effective, rows: correctedRows,
    status: !needsServer ? 'ready' : !online ? 'unavailable' : page.status === 'idle' || fillPage ? 'loading' : page.status,
    hasMore: needsServer && page.more && page.status === 'ready' && !fillPage,
    loadMore, retry: loadMore, unavailableIds, refreshRow,
  };
}
