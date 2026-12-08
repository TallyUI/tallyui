import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { CustomerServiceError, type Customer } from '@tallyui/core';

/** v2's SEARCH_SELECT_PAGE_SIZE (monorepo packages/core/src/query/search-select.ts:28): customers per page in CustomerDropdown and CustomerPicker; a page shorter than this is the last one. */
export const CUSTOMER_PAGE_SIZE = 50;

/** v2's onEndReachedThreshold={0.1}: the list is within a tenth of its visible height of the end. */
export function nearListEnd({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>): boolean {
  return contentSize.height - (contentOffset.y + layoutMeasurement.height) <= 0.1 * layoutMeasurement.height;
}

/** #1881: a list whose content is within a tenth of its view's height of filling it (nearListEnd's 0.1 rule at offset 0) can never scroll to its end. */
export function fillsView(contentHeight: number, viewHeight: number): boolean {
  return viewHeight > 0 && contentHeight > 0 && contentHeight - viewHeight <= 0.1 * viewHeight;
}

/** #1881, as FlatList does: the ScrollView handlers that call onEndReached once per content height while the content does not fill the view.
 *  `ready` is false while there are no rows or a page is loading. */
export function useFillView(onEndReached: (() => void) | undefined, ready: boolean): {
  onLayout: (event: LayoutChangeEvent) => void; onContentSizeChange: (width: number, height: number) => void;
} {
  const latest = useRef({ onEndReached, ready });
  latest.current = { onEndReached, ready };
  const sizes = useRef({ view: 0, content: 0, asked: -1 });
  const check = useCallback(() => {
    const { view, content, asked } = sizes.current;
    const { onEndReached: ask } = latest.current;
    // Content that overflows re-arms the check, so a later list of the same height (a new search) asks again.
    if (view > 0 && content > 0 && !fillsView(content, view)) { sizes.current.asked = -1; return; }
    if (!ask || !latest.current.ready || !fillsView(content, view) || content === asked) return;
    sizes.current.asked = content;
    ask();
  }, []);
  useEffect(() => { if (ready) check(); }, [ready, check]);
  const onLayout = useCallback((event: LayoutChangeEvent) => { sizes.current.view = event.nativeEvent.layout.height; check(); }, [check]);
  const onContentSizeChange = useCallback((_width: number, height: number) => { sizes.current.content = height; check(); }, [check]);
  return { onLayout, onContentSizeChange };
}

export function useCustomerPages(options: {
  search: (query: string, page?: number) => Promise<Customer[]>;
  browse?: (page?: number) => Promise<Customer[]>;
  query: string;
  online: boolean;
  debounceMs: number;
  /** false: a blank query sends nothing and lists no rows (CustomerDropdown while closed). */
  active: boolean;
  /** The cashier's text for a failed request (the caller's customerErrorText). */
  describe: (error: unknown) => string;
  /** Errors that are not a CustomerServiceError, as the components' onError. */
  onError?: (error: unknown) => void;
}): {
  customers: Customer[]; clear: () => void; error: string | null; setError: (error: string | null) => void;
  noResults: boolean; more: () => Promise<void>;
} {
  const { query, online, debounceMs, active, browse } = options;
  const canBrowse = browse !== undefined;
  const latest = useRef(options);
  latest.current = options;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The shown error came from a page request here, not from the caller's setError (the picker's create flow shares the line).
  const ownError = useRef(false);
  const [noResults, setNoResults] = useState(false);
  // The shown rows' paging: their generation (any newer first page makes older pages stale), query, last page loaded
  // (0 until the first page resolves), whether there is no more, and v2's latch (one later page in flight).
  const paging = useRef({ gen: 0, query: '', page: 0, done: false, busy: false });

  // The first page: a search debounced, a blank query's browse at once (while active, when given), else nothing; a stale
  // response dropped; nothing sent offline.
  useEffect(() => {
    paging.current = { gen: paging.current.gen + 1, query, page: 0, done: false, busy: false };
    const page = paging.current;
    const stale = () => paging.current.gen !== page.gen;
    ownError.current = false;
    setError(null);
    setNoResults(false);
    const blank = !query.trim();
    if (!online || (blank && (!canBrowse || !active))) { setCustomers([]); return; }
    const timer = setTimeout(async () => {
      try {
        const results = await (blank ? latest.current.browse?.() ?? [] : latest.current.search(query));
        if (stale()) return;
        setCustomers(results);
        setNoResults(!blank && results.length === 0);
        page.page = 1;
        page.done = results.length < CUSTOMER_PAGE_SIZE;
      } catch (error) {
        if (stale()) return;
        ownError.current = true;
        setError(latest.current.describe(error));
        if (!(error instanceof CustomerServiceError)) latest.current.onError?.(error);
      }
    }, blank ? 0 : debounceMs);
    return () => { clearTimeout(timer); paging.current.gen++; };
  }, [query, online, debounceMs, active, canBrowse]);

  // v2's next page at the end of the list: the next page for the query the rows came from, one request at a time, never
  // offline; rows are kept by customer id.
  const more = async () => {
    const page = paging.current;
    if (!online || !active || page.page < 1 || page.done || page.busy) return;
    page.busy = true;
    const next = page.page + 1;
    try {
      const results = await (page.query.trim() ? latest.current.search(page.query, next) : latest.current.browse?.(next) ?? []);
      if (paging.current.gen !== page.gen) return;
      if (ownError.current) { ownError.current = false; setError(null); }
      const held = new Set(customers.map((customer) => customer.id));
      const fresh = results.filter((customer) => !held.has(customer.id));
      if (fresh.length > 0) setCustomers((rows) => [...rows, ...fresh]);
      page.page = next;
      if (results.length < CUSTOMER_PAGE_SIZE) page.done = true;
      if (!fresh.length) page.done = true;
    } catch (error) {
      if (paging.current.gen !== page.gen) return;
      ownError.current = true;
      setError(latest.current.describe(error));
      if (!(error instanceof CustomerServiceError)) latest.current.onError?.(error);
    } finally { page.busy = false; }
  };
  return { customers, clear: () => setCustomers([]), error,
    setError: (next: string | null) => { ownError.current = false; setError(next); },
    noResults, more };
}
