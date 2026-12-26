import { replicateRxCollection, type RxReplicationState } from 'rxdb/plugins/replication';
import { errorToPlainJson, newRxError, toArray, type RxCollection, type RxError } from 'rxdb';
import {
  BehaviorSubject, EMPTY, filter, firstValueFrom, fromEvent, merge, Subject, timer, type Observable, type Subscription,
} from 'rxjs';

import { errorKind, type ReplicationAdapter, type SyncContext, type SyncNotice } from '@tallyui/core';

import type { ConnectivitySnapshot, ConnectivityTracker } from './connectivity';

/** The longest backoff between pull retries, and a store error's wait: 5 minutes. */
export const MAX_RETRY_TIME_MS = 5 * 60 * 1000;

/**
 * The longest wait an error's `retryAfterMs` can ask for: 1 hour. `setTimeout`
 * fires at once past about 24.8 days and a NaN wait crashes RxDB's loop, so only
 * a finite `retryAfterMs >= 0` counts, and never beyond this.
 */
export const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

// A timer can fire a few milliseconds early against Date.now(): a store retry
// this close to its time is on time, not an early call to hold back.
const TIMER_SLACK_MS = 10;

declare const __DEV__: boolean | undefined;
/**
 * React Native's __DEV__, else NODE_ENV (a bundler replaces the literal `process.env.NODE_ENV`); false where neither
 * exists. Read at each start so that a test can switch it.
 */
const isDev = () => {
  if (typeof __DEV__ !== 'undefined') return Boolean(__DEV__);
  try { return process.env.NODE_ENV !== 'production'; } catch { return false; }
};

// The collection each adapter object replicates into while live (#307). One connector instance
// replicating into two databases at once is the static-export misuse: a shared reconcile feed.
const liveInto = new WeakMap<object, RxCollection<any>>();
const warned = new WeakSet<object>();

/** Development only: warns once per adapter started on a second collection while the first is live. Never throws. */
function watchShared(adapter: object, collection: RxCollection<any>): () => void {
  if (!isDev()) return () => {};
  const live = liveInto.get(adapter);
  if (!live) liveInto.set(adapter, collection);
  else if (live !== collection && !warned.has(adapter)) {
    warned.add(adapter);
    console.warn('TallyUI: one connector instance is replicating into two databases. Build a connector per store session '
      + '(createXConnector()); a shared instance can leak queued reconcile work across stores.');
  }
  return () => { if (liveInto.get(adapter) === collection) liveInto.delete(adapter); };
}

export interface StartReplicationOptions<RxDocType, CheckpointType = any> {
  collection: RxCollection<RxDocType>;
  adapter: ReplicationAdapter<RxDocType, CheckpointType>;
  context: SyncContext;
  /** Keep syncing after initial pull (default: true) */
  live?: boolean;
  /** Retry interval in ms on error (default: 5000) */
  retryTime?: number;
  /** Start immediately (default: true) */
  autoStart?: boolean;
  /** The backoff's ceiling and a store error's wait, in ms (default: MAX_RETRY_TIME_MS); tests shorten it. */
  maxRetryTimeMs?: number;
  /**
   * While the connectivity tracker says `offline`, the longest wait between pull retries after a transient failure,
   * in ms (default: `retryTime`), so a link that comes back is noticed within this, not the 5 min ceiling (PLAN 34c).
   */
  linkProbeMs?: number;
  /**
   * Fed with every pull and push outcome. While its update-required latch is set, the pull returns empty pages and a
   * push waits, neither calling the adapter (v2 sends nothing once latched). `resetUpdateRequired()` re-probes: the
   * pull asks the store again and a held push goes. `resume()` keeps the latch, and the reset keeps a sign-in hold.
   */
  connectivity?: ConnectivityTracker;
  /**
   * The pull page size, overriding adapter.pull.batchSize (for example the sync cadence profile's pullBatchSize).
   * RxDB fixes it when the replication starts.
   */
  pullBatchSize?: number;
  /** The reset generation (`resetCollection`); default 0. From 1 the identifier ends `-g${generation}`, a fresh checkpoint. Read it with `replicationGeneration(collection)` before every start of a collection that was ever reset. */
  generation?: number;
}

/** RxDB's replication state plus the pull notice and a way to restart after a till error. */
export type TallyReplicationState<RxDocType, CheckpointType = any> = RxReplicationState<RxDocType, CheckpointType> & {
  /** A notice while a till or store error stops the pull; `undefined` otherwise. */
  notice$: Observable<SyncNotice | undefined>;
  /**
   * Clears the notice, the gates and the backoff, ends the retry waits that have begun, and pulls again from the stored
   * checkpoint. Call it after a sign-in or when someone presses retry, never from an `error$` or `notice$` subscriber:
   * each call asks the store at once and nothing limits how often.
   * A pull already on its way that then fails was asked before this, so its failure counts for nothing here (the
   * connectivity tracker still hears of it) and the store is asked once more. An update-required latch stays.
   */
  resume(): Promise<void>;
};

/** A valid `retryAfterMs` on the error (a finite number >= 0), else 0. */
export function retryAfter(error: unknown): number {
  const value = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** The subjects of RxDB's protocol state the handlers read, and its error feed (17.5 types/replication-protocol.d.ts 200-219). */
type ProtocolEvents = { paused: BehaviorSubject<boolean>; canceled: BehaviorSubject<boolean>; error: Subject<RxError> };

/**
 * Resolves once `ready()` holds or the replication is cancelled, waking on a pause change, the cancel and `wake$`.
 * The protocol's own `canceled` is set before a cancel awaits anything (17.5 replication-protocol/index.js 216), and
 * completes after, hence the check first and the default value.
 */
async function hold(events: ProtocolEvents, ready: () => boolean, wake$: Observable<unknown> = EMPTY) {
  const done = () => events.canceled.getValue() || ready();
  if (done()) return;
  await firstValueFrom(merge(events.paused, events.canceled, wake$).pipe(filter(done)), { defaultValue: undefined });
}

/**
 * RxDB's own retry wait (17.5 plugins/replication/replication-helper.js 51-65): `ms`, cut short by the browser's
 * `online` event while it is offline, and here also by a cancel and by `ends$`.
 */
function retryWait(events: ProtocolEvents, ms: number, ends$: Observable<unknown>) {
  if (events.canceled.getValue()) return Promise.resolve();
  const offline = typeof window === 'object' && typeof window.addEventListener === 'function' && !navigator.onLine;
  const end$ = merge(timer(ms), events.canceled.pipe(filter(Boolean)), offline ? fromEvent(window, 'online') : EMPTY, ends$);
  return firstValueFrom(end$, { defaultValue: undefined });
}

/** The notice for a till or store error, with the error's string `software`, `minVersion` and `fix`. */
function noticeFor(error: unknown, fixedBy: 'till' | 'store'): SyncNotice {
  const fields = error as Record<string, unknown>;
  const notice: SyncNotice = { code: fields.code as string, since: Date.now(), fixedBy };
  for (const key of ['software', 'minVersion', 'fix'] as const) {
    if (typeof fields[key] === 'string') notice[key] = fields[key] as string;
  }
  return notice;
}

/**
 * Start RxDB replication for a single collection using a ReplicationAdapter.
 *
 * Returns the RxReplicationState which exposes observables for monitoring
 * and methods like cancel(), awaitInSync(), reSync().
 */
export function startReplication<RxDocType, CheckpointType = any>({
  collection,
  adapter,
  context,
  live = true,
  retryTime = 5000,
  autoStart = true,
  maxRetryTimeMs = MAX_RETRY_TIME_MS,
  linkProbeMs = retryTime,
  connectivity,
  pullBatchSize,
  generation = 0,
}: StartReplicationOptions<RxDocType, CheckpointType>): TallyReplicationState<RxDocType, CheckpointType> {
  // Pull errors fall in three classes by who can fix them (errorKind):
  // - till (sign in again): one notice and an empty page (RxDB stores no
  //   checkpoint for it), so it costs one request. Then a hold until resume():
  //   the pull returns empty pages without calling the adapter, a push waits in
  //   its handler, and stream$ documents are dropped. Never RxDB's pause(): a
  //   pause before a push page reaches the handler drops it unsent, and the
  //   pages queued behind it store the up checkpoint past its rows (17.5
  //   plugins/replication/index.js 240, 269; upstream.js 211, 287; #645).
  // - store (the owner fixes it elsewhere): one notice, then a retry after the
  //   store delay. An earlier call fails with the stored error without calling
  //   the adapter, with retryTime set to the time left, so the retry comes
  //   exactly then. The first success clears the notice.
  // - transient: a retry after a doubling delay, or retryAfterMs if longer.
  // A store or transient failure goes on error$ and waits in the pull handler
  // (below), where a wake can end the wait: RxDB's own reads retryTime once, as
  // it begins (17.5 plugins/replication/index.js 184, replication-helper.js 51).
  let state: RxReplicationState<RxDocType, CheckpointType> | undefined;
  const notice$ = new BehaviorSubject<SyncNotice | undefined>(undefined);
  let failures = 0;
  // True while a pull answer is recorded: the offline it ends needs no link-up pull (the pull just ran).
  let answering = false;
  const tillHeld$ = new BehaviorSubject(false);
  let storeError: unknown;
  let storeRetryAt = 0;
  // Raised by resume(). A pull that fails in a later round than it was asked in failed with the sign-in before it.
  let round = 0;
  // Ends the retry waits: `resume` all of them, `link` (a link or latch change) all but a pull's store wait.
  const wake$ = new Subject<'resume' | 'link'>();
  const setRetryTime = (ms: number) => {
    if (state) state.retryTime = ms;
  };
  const pullOnce = async (checkpoint: CheckpointType | undefined, batchSize: number, asked: number) => {
    if (tillHeld$.getValue()) return { documents: [], checkpoint };
    // Latched: an empty page, no request, and no pause. A pause while a push is in flight makes RxDB drop that push's
    // answer and send its rows again after the restart (17.5 replication-protocol/upstream.js), a doubled write.
    if (connectivity?.current().updateRequired) return { documents: [], checkpoint };
    const wait = storeRetryAt - Date.now();
    if (wait > TIMER_SLACK_MS) {
      setRetryTime(wait);
      throw storeError;
    }
    try {
      const result = await adapter.pull.handler(checkpoint, batchSize, context);
      answering = true;
      try { connectivity?.recordSuccess(); } finally { answering = false; }
      failures = 0;
      storeError = undefined;
      storeRetryAt = 0;
      if (notice$.getValue()?.fixedBy === 'store') notice$.next(undefined);
      setRetryTime(retryTime);
      return result;
    } catch (error) {
      connectivity?.recordFailure(error);
      if (round !== asked) throw error;
      const kind = errorKind(error);
      if (kind === 'transient') {
        let backoff = Math.min(retryTime * 2 ** failures++, maxRetryTimeMs);
        if (connectivity?.current().state === 'offline') backoff = Math.min(backoff, linkProbeMs);
        setRetryTime(Math.min(Math.max(backoff, retryAfter(error)), MAX_RETRY_AFTER_MS));
        throw error;
      }
      // The hold goes on before the notice goes out: a notice$ subscriber may call resume() at once, and that must clear it.
      if (kind === 'till') {
        tillHeld$.next(true);
      } else {
        const delay = Math.min(Math.max(maxRetryTimeMs, retryAfter(error)), MAX_RETRY_AFTER_MS);
        storeError = error;
        storeRetryAt = Date.now() + delay;
        setRetryTime(delay);
      }
      const code = (error as { code: string }).code;
      const current = notice$.getValue();
      // One notice per cause: a repeat keeps the first `since`; another cause replaces it.
      if (current?.code !== code || current.fixedBy !== kind) notice$.next(noticeFor(error, kind));
      // Thrown for a store error, and for a till one that a subscriber answered with resume(): pullHandler asks again.
      if (kind === 'store' || round !== asked) throw error;
      return { documents: [], checkpoint };
    }
  };
  // Retries here, as the push does. A direct call, with no replication running, rejects instead.
  const pullHandler = async (checkpoint: CheckpointType | undefined, batchSize: number) => {
    for (;;) {
      const events = state?.internalReplicationState?.events as ProtocolEvents | undefined;
      // An empty page stores no checkpoint, and RxDB's start() re-syncs after a pause (index.js 110).
      if (events?.canceled.getValue() || events?.paused.getValue()) return { documents: [], checkpoint };
      const asked = round;
      try {
        return await pullOnce(checkpoint, batchSize, asked);
      } catch (error) {
        if (round !== asked) continue;
        if (!events) throw error;
        // RxDB's own pull error (index.js 178-183), on the feed its error$ forwards (index.js 281).
        const errors = toArray(error as Error).map(errorToPlainJson);
        events.error.next(newRxError('RC_PULL', { checkpoint, errors, direction: 'pull' }));
        const storeWait = storeRetryAt > Date.now();
        await retryWait(events, state!.retryTime ?? retryTime, wake$.pipe(filter(by => by === 'resume' || !storeWait)));
      }
    }
  };
  // A schema bump drops the documents (createTallyDatabase), so it must also
  // reset the checkpoint: RxDB migrates the old checkpoint with the collection.
  // A new identifier is a fresh meta instance, so the pull starts from nothing
  // (and a combined adapter seeds as on a fresh install). The old meta instance
  // is left orphaned: a few rows, and removing it is out of scope. Version 0
  // keeps the original identifier, so existing installs never resync. A reset
  // (resetCollection) appends `-g${generation}` from generation 1 the same way.
  const { version } = collection.schema;
  const replication = replicateRxCollection({
    collection,
    replicationIdentifier: `${context.connectorId}-${collection.name}${version > 0 ? `-v${version}` : ''}${generation > 0 ? `-g${generation}` : ''}`,
    pull: {
      handler: pullHandler,
      stream$: adapter.pull.stream$?.pipe(filter(event => event === 'RESYNC' || !tillHeld$.getValue())),
      batchSize: pullBatchSize ?? adapter.pull.batchSize,
    },
    push: adapter.push
      ? {
          // A push is held, never thrown or dropped, while latched, held for sign-in or paused: before the send, and
          // after it until the pause ends. RxDB 17.5 drops a paused push's answer (plugins/replication/index.js 269, upstream.js
          // 287), so its rows go twice. And the pages queued behind it (upstream.js 90-100) then find no rows and
          // store the up checkpoint anyway (upstream.js 211), so those rows never go. A failed push is retried
          // here, never thrown: RxDB's own retry wait (index.js 266) ends unsent if paused by then, with the same
          // loss. Only a cancel ends a hold, with nothing sent.
          handler: async (rows) => {
            const events = state!.internalReplicationState!.events as ProtocolEvents;
            const isHeld = () => tillHeld$.getValue() || Boolean(connectivity?.current().updateRequired);
            const release$ = connectivity ? merge(connectivity.snapshot$, tillHeld$) : tillHeld$;
            for (;;) {
              await hold(events, () => !isHeld() && !events.paused.getValue(), release$);
              if (events.canceled.getValue()) return [];
              const sent = await adapter.push!.handler(rows, context).then(conflicts => ({ conflicts }), (error: unknown) => {
                connectivity?.recordFailure(error);
                // RxDB's own push error (index.js 260-265), on the feed its error$ forwards (index.js 281).
                const errors = toArray(error as Error).map(errorToPlainJson);
                events.error.next(newRxError('RC_PUSH', { pushRows: rows, errors, direction: 'push' }));
              });
              if (sent) {
                connectivity?.recordSuccess();
                await hold(events, () => !events.paused.getValue());
                return sent.conflicts;
              }
              await retryWait(events, state!.retryTime ?? retryTime, wake$);
            }
          },
          batchSize: adapter.push.batchSize,
        }
      : undefined,
    live,
    retryTime,
    autoStart,
  });
  state = replication;
  // Cancelled or, for a one-shot replication, completed: RxDB cancels it either way.
  const release = watchShared(adapter, collection);
  // The re-probe (v2: a fresh engine re-probes the store, so only it clears the latch; apps/main/lib/create-app-engine.ts):
  // when the latch is reset, pull again from the checkpoint and re-run the push.
  let latched = Boolean(connectivity?.current().updateRequired);
  let wasOffline = connectivity?.current().state === 'offline';
  const isLinkDown = (snapshot?: Pick<ConnectivitySnapshot, 'state' | 'failingSince'>) =>
    snapshot?.state === 'offline' && snapshot.failingSince === null;
  let wasLinkDown = isLinkDown(connectivity?.current());
  // Not while paused: an upstream pass run while paused sends nothing yet stores its checkpoint (upstream.js 211,
  // 287), and RxDB's start() re-syncs after a pause anyway (plugins/replication/index.js 110).
  // A fresh link-down or a link-up while offline probes the store; its answer can end offline, and failures retry within linkProbeMs while offline.
  const probe: Subscription | undefined = connectivity?.snapshot$.subscribe(({ updateRequired, state, failingSince }) => {
    const linkDown = isLinkDown({ state, failingSince });
    const probeDown = !wasLinkDown && linkDown;
    if ((latched || probeDown || (wasOffline && state === 'online' && !answering)) && !updateRequired && !tillHeld$.getValue() && !replication.isPaused()) {
      if (probeDown) {
        failures = 0;
        setRetryTime(retryTime);
      }
      wake$.next('link');
      replication.reSync();
    }
    latched = updateRequired !== null;
    wasOffline = state === 'offline';
    wasLinkDown = linkDown;
  });
  const linkProbe: Subscription | undefined = connectivity?.linkUp$.subscribe(() => {
    if (!connectivity.current().updateRequired && !tillHeld$.getValue() && !replication.isPaused()) {
      failures = 0;
      setRetryTime(retryTime);
      wake$.next('link');
      replication.reSync();
    }
  });
  replication.canceled$.subscribe((canceled) => {
    if (!canceled) return;
    release();
    probe?.unsubscribe();
    linkProbe?.unsubscribe();
  });
  const resume = async () => {
    round += 1;
    notice$.next(undefined);
    tillHeld$.next(false);
    storeError = undefined;
    storeRetryAt = 0;
    failures = 0;
    replication.retryTime = retryTime;
    // Before start(): RxDB queues it, and a one-shot start() still running ends only after the pull (index.js 308-312).
    wake$.next('resume');
    await replication.start();
  };
  return Object.assign(replication, { notice$: notice$.asObservable(), resume });
}
