import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StoreClosure, SyncContext, TallyConnector } from '@tallyui/core';

export type StoreClosureTarget = { id: string } | { last: string } | null;
export interface StoreClosureState {
  /** The closure with its corrections; null until the current target's first read settles, when the store has none, or without closures. A refetch of the same target keeps the last closure until it settles. */
  closure: StoreClosure | null;
  loading: boolean;
  /** What the last read rejected with; undefined after a read that resolved. */
  error: unknown;
  /** Re-reads the target; resolves when that read has settled or been superseded, never rejects. */
  refetch: () => Promise<void>;
}

/** Read a closure with its corrections. Only the current connector, context and target may supply the result. */
export function useStoreClosure(connector: TallyConnector | null, context: SyncContext | null, target: StoreClosureTarget): StoreClosureState {
  const key = !target ? '' : 'id' in target
    ? target.id && `id:${target.id}`
    : target.last && `last:${target.last}`;
  const source = useMemo(() => ({ connector, context, key }), [connector, context, key]);
  const currentSource = useRef(source);
  const mounted = useRef(false);
  const sequence = useRef(0);
  const supersede = useRef<(() => void) | null>(null);
  const [read, setRead] = useState<(Omit<StoreClosureState, 'refetch'> & { source: typeof source }) | null>(null);

  const refetch = useCallback(async () => {
    if (!mounted.current) return;
    const source = currentSource.current;
    const { connector, context, key } = source;
    const closures = connector?.closures;
    if (!closures || !context || !key) return;
    const current = ++sequence.current;
    supersede.current?.();
    const superseded = new Promise<void>(resolve => { supersede.current = resolve; });
    setRead(previous => ({ source, loading: true, error: previous?.source === source ? previous.error : undefined,
      closure: previous?.source === source ? previous.closure : null }));
    const request = (async () => {
      try {
        const byId = key.startsWith('id:');
        const id = byId ? key.slice(3) : (await closures.last(context, key.slice(5)))?.id;
        if (sequence.current !== current) return;
        const closure = id === undefined ? null : await closures.get(context, id);
        if (sequence.current === current) setRead({ source, closure, loading: false, error: undefined });
      } catch (error) {
        if (sequence.current === current) setRead(previous => ({ source, closure: previous?.closure ?? null, loading: false, error }));
      } finally {
        if (sequence.current === current) supersede.current = null;
      }
    })();
    await Promise.race([request, superseded]);
  }, []);

  useLayoutEffect(() => {
    currentSource.current = source;
    mounted.current = true;
    void refetch();
    return () => {
      mounted.current = false;
      sequence.current = sequence.current + 1;
      supersede.current?.();
      supersede.current = null;
    };
  }, [source, refetch]);
  const latest = read?.source === source ? read : null;
  const loading = !!(connector?.closures && context && key) && (latest?.loading ?? true);
  return { closure: latest?.closure ?? null, loading, error: latest?.error, refetch };
}
