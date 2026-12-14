import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { deepEqual } from 'rxdb';
import { errorKind, SignInError } from '@tallyui/core';
import type { StoreSettings, StoreSettingsChoice, StoreSettingsChoices, TaxRounding } from '@tallyui/core';
import { resolveStoreSettings } from './resolve-store-settings';
import type { ResolveStoreSettingsOptions } from './resolve-store-settings';

export type StoreSettingsState =
  | { state: 'loading' }
  | { state: 'ready'; settings: StoreSettings; choice?: StoreSettingsChoice;
      /** Only while `hold` is true: a newer accepted result (ready with other settings or choice, `choose` or `unsupported`) is held back; `settings` are still the held ones. Absent when not held and once released. */
      heldBack?: true;
      /** Re-reads the store's settings and tax rounding in place, for a "sync" button; the till stays `ready` meanwhile. A call while one runs is ignored. */
      refresh: () => void;
      /** True while a refresh runs; `settings` are still the ones in hand. */
      refreshing?: boolean;
      /** Why the last refresh failed; `settings` are the ones from before it. Cleared when the next refresh starts. */
      refreshError?: unknown }
  | { state: 'choose'; choices: StoreSettingsChoices; initial?: StoreSettingsChoice; choose: (choice: StoreSettingsChoice) => void }
  | { state: 'error'; error: unknown; retry: () => void; nextRetryAt?: number }
  | { state: 'unsupported' };

// One object, so re-entering loading while already loading doesn't re-render.
const LOADING: StoreSettingsState = { state: 'loading' };

export class StoreCapabilitiesUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('Store capabilities unavailable', { cause });
    this.name = 'StoreCapabilitiesUnavailableError';
  }
}

// Exponential retry for unknown rounding: 5 seconds, doubling up to 5 minutes.
const INITIAL_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;

// The store's taxRounding (#324): the context's capabilities, else one read of the connector's.
function readTaxRounding({ connector, context }: ResolveStoreSettingsOptions): Promise<TaxRounding | undefined> {
  if (context.capabilities) return Promise.resolve(context.capabilities.taxRounding);
  if (!connector.storeSettings || !connector.capabilities) return Promise.resolve(undefined);
  const read = connector.capabilities;
  return Promise.resolve().then(() => read(context)).then(
    (capabilities) => {
      if (!capabilities) throw new StoreCapabilitiesUnavailableError();
      return capabilities.taxRounding;
    },
    (cause) => {
      // The till must fix its own credentials or software; retrying cannot help.
      if (errorKind(cause) === 'till' || (cause instanceof SignInError && cause.code === 'invalid_credentials')) throw cause;
      throw new StoreCapabilitiesUnavailableError(cause);
    },
  );
}

/**
 * Resolves the store settings on mount, and again when `connector` or `context` changes by
 * identity (a store switch), so memoise both; the last request wins. `loadChoice` and
 * `saveChoice` are read when a request starts, so inline functions don't trigger a re-resolve.
 * The ready settings carry the store's `taxRounding` from the capabilities, so `taxProviderProps` passes it on (#324).
 * The capabilities are read beside the settings, before `ready`, so each resolve emits the settings once, with the
 * rounding already known: no later change of `settings` holds a sale.
 * The settings it returns as `ready` are passed to `connector.adoptStoreSettings` in the commit that first returns them (a layout effect),
 * so an event never sees the index ahead of the returned settings; a result it drops never is adopted.
 * With `hold: true` (for example while a sale is open), it keeps returning, and the connector keeps, the settings it showed when the hold began;
 * the hold lasts through any change of `context`, while requests for the new context still run.
 * It ends only when `hold` is false or the connector instance changes, so a host switching stores sets `hold: false` itself.
 * On release it returns and adopts the newest accepted result for the current context once.
 * `heldBack: true` marks a newer accepted result held back, for a host notice such as "Store settings changed; this applies after the current sale".
 * Unknown rounding keeps settings unresolved and retries by itself; show "Can't reach the store's settings yet. Retrying…" while `nextRetryAt` is set.
 * A till-class or invalid-credentials sign-in error is not retried by itself, so the app prompts to sign in or update the till.
 * An app shows a sign-in prompt when the `error` state's error is a `ConnectorUnauthorizedError` with `code: 'unauthorized'`
 * or a `SignInError` with `code: 'invalid_credentials'`, and an update prompt for `code: 'till_update_required'`.
 *
 * ```tsx
 * // Pass hold: true while a sale is open on the current settings.
 * const store = useStoreSettings({ connector, context, loadChoice, saveChoice });
 * if (store.state === 'choose')
 *   return <StoreSettingsChoiceScreen choices={store.choices} initial={store.initial} onSubmit={store.choose} />;
 * if (store.state !== 'ready') return <Loading />; // or an error with store.retry, or the app's own config when unsupported
 * // Use store.refresh for a sync button.
 * const syncContext = withPricingContext(context, store.settings); // for the replication
 * return <TaxProvider {...taxProviderProps(store.settings)}>{children}</TaxProvider>;
 * ```
 */
export function useStoreSettings(options: ResolveStoreSettingsOptions & { hold?: boolean }): StoreSettingsState {
  const { connector, context } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const requestRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retryDelayRef = useRef(INITIAL_RETRY_MS);
  const [entry, setEntry] = useState({ value: LOADING as StoreSettingsState, connector, context });
  const shownRef = useRef(entry);
  const adoptedRef = useRef<{ connector: typeof connector; settings: StoreSettings } | undefined>(undefined);

  // `from`, when given, is the request that created the `choose`/`retry` calling this: a call
  // arriving after a store switch made that request stale is ignored, so it can't apply an old
  // pick to the new store. `known`, when given, is the rounding that request already read, so
  // a pick doesn't read it again.
  const resolve = useCallback((choice?: StoreSettingsChoice, from?: number, known?: Promise<TaxRounding | undefined>, previous?: Extract<StoreSettingsState, { state: 'ready' }>, options?: ResolveStoreSettingsOptions) => {
    if (from !== undefined && from !== requestRef.current) return;
    const requestOptions = options ?? optionsRef.current;
    const { connector, context } = requestOptions;
    const setState = (value: StoreSettingsState) => setEntry({ value, connector, context });
    clearTimeout(retryTimerRef.current);
    const request = ++requestRef.current;
    const current = () => request === requestRef.current;
    const ready = (value: Omit<Extract<StoreSettingsState, { state: 'ready' }>, 'state' | 'refresh'>) => {
      const next: Extract<StoreSettingsState, { state: 'ready' }> = { state: 'ready', ...value, refresh: () => resolve(value.choice, request, undefined, next, requestOptions) };
      return next;
    };
    if (previous) {
      const { refreshError: _error, ...refreshing } = previous;
      setState({ ...refreshing, refreshing: true });
    } else setState(LOADING);
    const rounding = known ?? readTaxRounding(requestOptions);
    Promise.all([resolveStoreSettings(requestOptions, choice), rounding]).then(
      ([result, taxRounding]) => {
        if (!current()) return;
        if (!previous) retryDelayRef.current = INITIAL_RETRY_MS;
        if (result.status === 'ready') {
          const adopted = taxRounding ? { ...result.settings, taxRounding } : result.settings;
          setState(ready({ settings: adopted, choice: result.choice }));
        } else if (result.status === 'choose')
          setState({ state: 'choose', choices: result.choices, initial: result.initial, choose: (pick) => resolve(pick, request, rounding, undefined, requestOptions) });
        else setState({ state: 'unsupported' });
      },
      // A retry keeps the choice that failed: a new pick is saved only once it resolves.
      (error: unknown) => {
        if (!current()) return;
        if (previous) {
          setState(ready({ settings: previous.settings, choice: previous.choice, refreshError: error }));
          return;
        }
        const retry = () => resolve(choice, request, undefined, undefined, requestOptions);
        if (error instanceof StoreCapabilitiesUnavailableError) {
          const delay = retryDelayRef.current;
          const nextRetryAt = Date.now() + delay;
          retryDelayRef.current = Math.min(delay * 2, MAX_RETRY_MS);
          retryTimerRef.current = setTimeout(retry, delay);
          setState({ state: 'error', error, retry, nextRetryAt });
        } else setState({ state: 'error', error, retry });
      },
    );
  }, []);

  useEffect(() => {
    resolve();
    // Discards the in-flight result on a store switch or unmount.
    return () => {
      clearTimeout(retryTimerRef.current);
      retryDelayRef.current = INITIAL_RETRY_MS;
      requestRef.current += 1;
    };
  }, [connector, context, resolve]);

  const shown = shownRef.current;
  const returned = useMemo(() => {
    const latest = entry.connector === connector && entry.context === context ? entry.value : LOADING;
    if (!options.hold || shown.value.state !== 'ready' || shown.connector !== connector) return latest;
    if (latest.state === 'ready') {
      const { settings, choice } = shown.value;
      const differs = !deepEqual(latest.settings, settings) || !deepEqual(latest.choice, choice);
      return { ...latest, settings, choice, ...(differs && { heldBack: true as const }) };
    }
    const { refreshing: _refreshing, heldBack: _heldBack, ...held } = shown.value;
    return latest.state === 'choose' || latest.state === 'unsupported' ? { ...held, heldBack: true as const } : held;
  }, [entry, connector, context, options.hold, shown]);
  useLayoutEffect(() => {
    const committed = shownRef.current;
    if (committed.connector !== connector || committed.context !== context || committed.value.state !== returned.state ||
      (returned.state === 'ready' && committed.value.state === 'ready' && committed.value.settings !== returned.settings)) {
      shownRef.current = { value: returned, connector, context };
    }
    if (returned.state === 'ready' && (adoptedRef.current?.connector !== connector || adoptedRef.current.settings !== returned.settings)) {
      adoptedRef.current = { connector, settings: returned.settings };
      connector.adoptStoreSettings?.(returned.settings);
    }
  });
  return returned;
}
