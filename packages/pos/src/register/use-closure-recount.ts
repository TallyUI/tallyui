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
  const inFlight = useRef<Promise<RecountResult> | null>(null);
  const [busy, setBusy] = useState(false);
  const closures = connector?.closures;
  if (!closures || !context) return { busy, recount: undefined };

  return { busy, recount(closureId, input) {
    if (inFlight.current) return inFlight.current;
    // Never keep credentials (ADR-082/093): a refused attempt wrote nothing; replaying a written one returns that record.
    const nextKey = JSON.stringify([closureId, Object.entries(input.counted).sort(), input.reason]);
    if (key.current !== nextKey) {
      id.current = mintUuid().toLowerCase();
      key.current = nextKey;
    }
    setBusy(true);
    inFlight.current = (async () => {
      const result = await closures.recount(context, closureId, { ...input, correctionId: id.current });
      if (!('refused' in result)) key.current = null;
      return result;
    })().finally(() => {
      inFlight.current = null;
      setBusy(false);
    });
    return inFlight.current;
  } };
}
