import { BehaviorSubject, type Observable } from 'rxjs';
import type { OutboxState, TransportOutcome } from './types';

// Consecutive 404 answers before backendMissing tells the cashier; fewer may be a deploy blip.
const NOT_FOUND_BEFORE_NOTICE = 3;

/** Counts consecutive 404s across every outbox given it, so a missing plugin shows once, whichever outbox meets it. */
export interface BackendNotFound {
  /** A 404 counts; any other answer from the store clears; offline (`network`) changes nothing. */
  record(outcome: TransportOutcome, at: number): void;
  /** Sets only what `networkFailedAt()` and `signInNeeded()` answer, never the 404 count. For the order-pay route: its sales
   * go to the store's own order routes, so its answers say nothing about whether the plugin's route is missing. */
  recordReach(reach: 'network' | 'unauthorized' | 'answered', at: number): void;
  /** When the last recorded outcome came, if it was `network`; undefined after any other outcome and before the first. */
  networkFailedAt(): number | undefined;
  /** Whether the last recorded outcome was `unauthorized`, whatever its age; false after any other outcome and before the first. */
  signInNeeded(): boolean;
  backendMissing$: Observable<OutboxState['backendMissing']>;
}

export function createBackendNotFound(): BackendNotFound {
  let count = 0;
  let since = 0; // when the first of the consecutive 404s arrived
  let networkFailedAt: number | undefined;
  let signInNeeded = false;
  const backendMissing$ = new BehaviorSubject<OutboxState['backendMissing']>(undefined);
  const recordReach: BackendNotFound['recordReach'] = (reach, at) => {
    networkFailedAt = reach === 'network' ? at : undefined;
    signInNeeded = reach === 'unauthorized';
  };
  return {
    backendMissing$,
    recordReach,
    networkFailedAt: () => networkFailedAt,
    signInNeeded: () => signInNeeded,
    record(outcome, at) {
      const offline = outcome.kind === 'retry' && outcome.reason === 'network';
      recordReach(offline ? 'network' : outcome.kind === 'unauthorized' ? 'unauthorized' : 'answered', at);
      if (offline) return;
      if (outcome.kind === 'retry' && outcome.reason === 'status_404') { if (count++ === 0) since = at; } else count = 0;
      const missing = count >= NOT_FOUND_BEFORE_NOTICE;
      if (missing !== !!backendMissing$.value) backendMissing$.next(missing ? { since } : undefined);
    },
  };
}
