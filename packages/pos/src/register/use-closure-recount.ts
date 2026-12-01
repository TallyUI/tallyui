import { useRef, useState } from 'react';
import type { ApproverCredentials, ClosureReads, SyncContext, TallyConnector } from '@tallyui/core';
import { mintUuid } from './register-document';

export type RecountResult = Awaited<ReturnType<ClosureReads['recount']>>;
export interface ClosureRecount {
  /** Sends one recount; undefined without closures or context (ADR-093 decision 1: the app hides recount). */
  recount?: (closureId: string, input: { counted: Record<string, number>; reason: string; approval?: ApproverCredentials }) => Promise<RecountResult>;
  /** A recount is in flight. */
  busy: boolean;
}

/** Send an online recount with a correction id that survives a refusal or a lost response. */
export function useClosureRecount(connector: TallyConnector | null, context: SyncContext | null): ClosureRecount {
  const key = useRef<string | null>(null);
  const id = useRef('');
  const inFlight = useRef<{ key: string; promise: Promise<RecountResult> } | null>(null);
  const [busy, setBusy] = useState(false);
  const closures = connector?.closures;
  if (!closures || !context) return { busy, recount: undefined };

  return { busy, recount(closureId, input) {
    // Never keep credentials (ADR-082/093): a refused attempt wrote nothing; replaying a written one returns that record.
    const nextKey = JSON.stringify([closureId, Object.entries(input.counted).sort(), input.reason]);
    if (inFlight.current) {
      // The shared promise's request carried the first call's approval; a new approval is sent only after it settles.
      if (inFlight.current.key === nextKey) return inFlight.current.promise;
      // The sheet disables Save while busy; this only guards against a lost UI guard.
      return Promise.reject(new Error('A recount is already in flight'));
    }
    if (key.current !== nextKey) {
      id.current = mintUuid().toLowerCase();
      key.current = nextKey;
    }
    setBusy(true);
    const promise = (async () => {
      const result = await closures.recount(context, closureId, { ...input, correctionId: id.current });
      if (!('refused' in result)) key.current = null;
      return result;
    })().finally(() => {
      inFlight.current = null;
      setBusy(false);
    });
    inFlight.current = { key: nextKey, promise };
    return promise;
  } };
}
