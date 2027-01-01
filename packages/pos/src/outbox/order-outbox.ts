import type { CommandError, CommandServerRefs, OrderCreateEnvelope, OrderUpdateEnvelope, ServerCapabilities } from '@tallyui/core';
import { deepEqual, type RxCollection, type RxDocumentData } from 'rxdb';
import { BehaviorSubject, type Observable, type Subscription } from 'rxjs';
import { outboxLogger } from './logger';
import type { LogSyncRecord, SyncRecordOutcome } from '../logging';
import { isTimeRefusal, toOrderCreateEnvelope, toOrderUpdateEnvelope, UnsupportedOrderVersionError, UPDATE_UNSENDABLE, UPDATE_UNSENDABLE_MESSAGE, uuidv7, replacedOrderIds, settledOnStore, storeOrderLeft, type PosOrder, type PosOrderServerFailures } from '../pos-order';
import { adminRejected } from '../pos-order/admin-rejected';
import { sendable } from '../pos-order/command';
import { freezeSentForm } from '../pos-order/finalize';
import { attentionHandled } from '../pos-order/needs-attention';
import { captureWarnedPayments, countedSessionOf, paymentsToCheck } from '../pos-order/till-payments';
import { countFresh, readFresh } from '../rxdb';
import { createBackendNotFound, type BackendNotFound } from './backend-not-found';
import type { PaymentSessions } from './payment-sessions';
import { DEFAULT_INITIAL_BACKOFF_MS, DEFAULT_MAX_BACKOFF_MS, retryDelay } from './retry-delay';
import type { CommandTransport, OutboxState } from './types';

// Pause after three 401s since the server last accepted credentials.
const AUTH_FAILURES_BEFORE_PROMPT = 3;

// Rejections that may hide an order the server already created: resending under a new command id could duplicate it,
// so requeue() leaves these for manual reconciliation. Refusals the payload alone decides on every server that sends
// them (#1925: tender_mismatch, overpaid, underpaid, invalid_quantity) fail the same way on every resend, so they stay
// too. Every REOPENABLE_CODES code is here too: a reopenable sale is sold again only as its reopened successor, never
// resent as it was. A pushed sale's refusal (WOO-ORDER-PAY) leaves its store order in place, so it is settled there
// and never resent as a create.
const NOT_REQUEUEABLE = new Set(['idempotency_mismatch', 'coupon_invalid', 'total_mismatch', 'unknown_variant',
  'tender_mismatch', 'overpaid', 'underpaid', 'invalid_quantity',
  'store_order_paid', 'store_order_changed', 'store_refused', 'store_order_gone']);

// The server does not store these refusals, so the same command applies once the store is fixed (ADR-038, #1741).
const SAME_COMMAND_CODES = new Set(['store_configuration', 'unsupported_currency', 'unsupported_tax_mode']);

/** Whether the outbox resends a rejection with this code. */
export function isRequeueable(code: string | undefined): boolean {
  return !NOT_REQUEUEABLE.has(code ?? '');
}

/**
 * Whether `requeue()` will send this order again. A rejected order: its code is requeueable, except that a reopened
 * sale (`storeOrderId`) refused with `reopen_required` or `revision_conflict` needs a fresh reopen, not a resend
 * (ADR-090 gate 5). A pending order the outbox could not build as an update (`UPDATE_UNSENDABLE`): yes, it is tried again.
 * An order with a `storeSettlement` (#1101): never; the till is settling its store order instead.
 * An admin-rejected sale (`adminRejected`): never; the rejection is a person's decision about that sale (desk, 4 Dec 2026).
 */
export function isRequeueableOrder(order: Pick<PosOrder, 'syncStatus' | 'storeOrderId' | 'error' | 'storeSettlement'>): boolean {
  if (order.storeSettlement !== undefined) return false;
  return order.syncStatus === 'pending' ? order.error?.code === UPDATE_UNSENDABLE
    : order.syncStatus === 'rejected' && isRequeueable(order.error?.code)
      && !adminRejected(order)
      && !(order.storeOrderId !== undefined && ['reopen_required', 'revision_conflict'].includes(order.error?.code ?? ''));
}

// The store's message in the refusal log is cut to this many characters, the cap connectors use for a foreign 426 message.
const REFUSAL_LOG_MESSAGE_MAX = 200;

/** An order's sync record, keyed by its durable `id` (a requeue can change its commandId). */
const syncRecordOf = (orderId: string, outcome: SyncRecordOutcome): LogSyncRecord =>
  ({ collection: 'pos_orders', recordId: orderId, outcome });

// After this many consecutive failures the store answered (not offline) with the same head order and
// no progress, the queue is probed one order at a time, so an order the store can't take holds up only
// itself. With the default backoff the first probe goes after about 30 s: sales keep flowing within minutes.
export const ISOLATE_AFTER_ATTEMPTS = 5;

// An order the store has kept failing (server-answered) for this much answered time, offline gaps left out,
// is flagged in OutboxState.stuck. It stays pending and keeps retrying.
export const STUCK_AFTER_MS = 15 * 60_000;

// An advertised order.create max the outbox can use: a positive safe integer, else unknown.
const validMax = (max: unknown) => (typeof max === 'number' && Number.isSafeInteger(max) && max > 0 ? max : undefined);

export interface OrderOutboxOptions {
  collection: RxCollection<PosOrder>;
  transport: CommandTransport<OrderCreateEnvelope | OrderUpdateEnvelope>;
  deviceId: string;
  /** The till's open register session, read when an applied answer lands (to-check part B): a leg the store answered `payment_capture_uncertain` whose session is another one is carried to it (`PosOrder.toCheckSessionId`). Absent, or no open session, carries nothing. */
  openSessionId?: () => string | undefined | Promise<string | undefined>;
  getMaxOrderCreateVersion?: () => number | undefined | Promise<number | undefined>;
  /** The store's `customLineFacts` trait (ADR-099), read beside the max on a first send; absent means none. */
  getCustomLineFacts?: () => ServerCapabilities['customLineFacts'] | undefined;
  refreshCapabilities?: () => Promise<void>;
  batchSize?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
  now?: () => number;
  /** Tests only: overrides ISOLATE_AFTER_ATTEMPTS. */
  isolateAfterAttempts?: number;
  /** Tests only: overrides STUCK_AFTER_MS. */
  stuckAfterMs?: number;
  /** Counts 404s toward OutboxState.backendMissing; pass the register outbox's too, so either one's 404s show one notice. */
  backendNotFound?: BackendNotFound;
  /** Lets a payment taken in another session than its sale's name that session, to a store that declares `paymentSession`. Give the
   * register outbox the same one. Absent: only order.create 17 names it. */
  paymentSessions?: PaymentSessions;
  /** WOO-ORDER-PAY 3d: the route for a sale finalized onto a store order the order-pay leg pushed. Absent: no sale is pushed. */
  orderPay?: {
    /** Every pushed record id, read fresh for each batch. A rejection holds the outbox: nothing is sent. */
    pushedRecordIds(): Promise<readonly string[]>;
    /** Records one pending pushed row's payments on its store order; never sends an order.create.
     * `forbidden`: the store answered 403, which never proves the login, whatever its code. */
    settlePushed(order: PosOrder): Promise<
      | { status: 'applied'; serverRefs: CommandServerRefs }
      | { status: 'rejected'; error: CommandError; forbidden?: true }
      | { status: 'retry'; reason: string; local?: true; displayId?: string; forbidden?: true }>;
    /** Called once a pushed row has left pending, so the leg can clear its link. */
    pushedSettled(order: PosOrder): Promise<void>;
    /** Called while this outbox carries the route; the returned function lets go. */
    attach(): () => void;
  };
}

export interface OrderOutbox {
  /** Sends pending orders until empty or retrying. Concurrent calls share one run; a call that comes while a run is
   * writing its last results starts one more and waits for it. Do not await it inside `pushedSettled`: it would wait
   * for its own run. Do not call it on every parked state: that sends without a pause. */
  flush(): Promise<void>;
  /** Requeues rejected orders (SAME_COMMAND_CODES keep their commandId and clear the attention mark; others get a new id),
   * or clears a pending update's unsendable mark, then flushes.
   * A sale refused only for its time goes with the time of this call (`sendAt`); its `createdAt` stays.
   * Orders isRequeueableOrder refuses are left alone. Resolves to the number requeued. */
  requeue(orderIds?: string[]): Promise<number>;
  /** Removes the rejected order `orderId` from the collection, after any running flush ends. Resolves to true when
   * removed; false, with nothing changed, when the id is unknown, the order is not rejected, or the store created its
   * order before refusing it (`storeOrderLeft`, #1101). */
  discard(orderId: string): Promise<boolean>;
  /** Watches for pending orders and sends them. */
  start(): void;
  /** Stops watching and retrying. */
  stop(): void;
  state$: Observable<OutboxState>;
}

// The hook's record() awaits this so a recorded order is in state.pending before it resolves (vendurepos/app#470).
const stateRefreshers = new WeakMap<OrderOutbox, () => Promise<void>>();
/** Recounts and publishes the outbox's state; internal to @tallyui/pos (not exported from the package). */
export const refreshOutboxState = (outbox: OrderOutbox): Promise<void> => stateRefreshers.get(outbox)?.() ?? Promise.resolve();

export function createOrderOutbox(options: OrderOutboxOptions): OrderOutbox {
  const { collection, transport, deviceId, orderPay, paymentSessions } = options;
  // A reopened sale goes as order.update, never order.create (ADR-090 decision 4).
  const toEnvelope = (order: PosOrder, attempt: number, maxVersion: number, customLineFacts?: ServerCapabilities['customLineFacts'],
    sessions?: ReadonlySet<string>) =>
    order.storeOrderId !== undefined ? toOrderUpdateEnvelope(order, deviceId, attempt, { maxVersion, customLineFacts })
      : toOrderCreateEnvelope(order, deviceId, attempt, { maxVersion, customLineFacts, paymentSessions: sessions });
  /** The sessions other than the sale's own that the payments of these new sales were taken in. */
  const otherSessionsOf = (orders: readonly PosOrder[]) => new Set(orders.filter((order) => order.storeOrderId === undefined)
    .flatMap((order) => order.payments.flatMap(({ sessionId, sentWithoutSession }) =>
      !sentWithoutSession && sendable(sessionId, 36) && sessionId !== (order.sessionId ?? order.lateSessionId) ? [sessionId] : [])));
  const batchSize = Math.min(options.batchSize ?? 10, 10);
  const initialBackoff = options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
  const maxBackoff = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const state$ = new BehaviorSubject<OutboxState>({ pending: 0, sending: false });
  const backendNotFound = options.backendNotFound ?? createBackendNotFound();
  let missingSubscription: Subscription | undefined; // stop() lets go of the (maybe shared) tracker; start() and flush() take it up again
  const watchBackendMissing = () => missingSubscription ??= backendNotFound.backendMissing$.subscribe((backendMissing) => {
    if (backendMissing !== state$.value.backendMissing) state$.next({ ...state$.value, backendMissing });
  });
  watchBackendMissing();
  let detach = orderPay?.attach();
  const attempts = new Map<string, number>();
  let backoff = initialBackoff;
  let unauthorizedSinceAccepted = 0;
  let pushedUnauthorizedSinceAccepted = 0;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: Subscription | undefined;
  let stopped = false;
  let insertedDuringRun = false;
  let stoppedDuringRun = false;
  const isolateAfter = options.isolateAfterAttempts ?? ISOLATE_AFTER_ATTEMPTS;
  const stuckAfter = options.stuckAfterMs ?? STUCK_AFTER_MS;
  // Each order's stuck clock and isolation are mirrored onto its stored `serverFailures` and restored when an outbox
  // starts. In memory only, so a restart starts them again: `head`, its failure count, and an unfinished walk (whose
  // failed probes are stored as isolated). `head` counts server-answered failures of batches
  // led by one order. At `isolateAfter` a walk starts: one probe (an order sent alone) per backoff interval,
  // through the whole pending queue, oldest first, each order once. When the store takes a probe it is up:
  // the orders whose probes failed are isolated and batching resumes. When no order is left to probe, the
  // store is down: nothing is isolated, and batching resumes with its backoff.
  let head: { id: string; count: number } | undefined;
  let walk: { failed: Map<string, { orderId: string; reason: string }> } | undefined;
  // Isolated orders are left out of batches and retried alone, each on its own backoff, while pending
  // under their commandId.
  const isolated = new Map<string, { backoff: number; nextAt: number; reason: string }>();
  // Each order's stuck clock counts only answered time. It starts at the order's first server-answered failure (in
  // a batch, as a probe or alone; `timeout` counts, like a 503). An offline (`network`) failure pauses clocks except
  // those answered or failed locally this run. The next store answer, of any kind and for any order, resumes them all,
  // moving `since` on by the offline gap: a pause is about the connection. So `since` is when the clock would have
  // started had there been no offline gaps: now minus its answered time (while paused, as of the pause). Progress,
  // or the order leaving pending, clears it. `firstFailedAt` is the wall-clock time of the clock's first answered
  // failure; a pause never moves it, and a clock restored from stored `serverFailures` has none (it is memory only).
  // A local pushed failure starts or resumes only that sale's clock. It says nothing about the connection.
  const clocks = new Map<string, { since: number; firstFailedAt?: number; pausedAt?: number; seq: number; reason: string;
    pushed?: { displayId?: string } }>();
  let failureSeq = 0; // numbers failures, so `stuck` can name the latest reason
  // Timer runs alternate between the batch turn (the batch, or the walk's probe) and the isolated turn (one due
  // isolated order); a turn with nothing to send gives way to the other, so neither side can starve the other.
  let turn: 'batch' | 'isolated' = 'batch';
  let canSendInserts = false;
  let runProgressed = false;
  let pushedUnauthorized = false;
  let loginProven = false;
  // Set while a run's last writes are awaited. A flush() then asks for one more run, `next`, and waits for it.
  let finishing: { requested: boolean; next?: Promise<void> } | undefined;
  let restored = false;

  // Leave out the offline gap. A device clock set back during it makes the gap negative, which keeps
  // the answered time exact, since `now` moved back too.
  function resumeClocks(only?: string) {
    const at = now();
    for (const [id, clock] of clocks) if ((only === undefined || id === only) && clock.pausedAt !== undefined) {
      clock.since += at - clock.pausedAt;
      clock.pausedAt = undefined;
    }
  }

  function stuckState(): OutboxState['stuck'] {
    const stuck = [...clocks].filter(([, clock]) => (clock.pausedAt ?? now()) - clock.since >= stuckAfter);
    if (!stuck.length) return undefined;
    return { commandIds: stuck.map(([id]) => id), since: Math.min(...stuck.map(([, clock]) => clock.since)),
      ...(stuck.every(([, clock]) => clock.firstFailedAt !== undefined)
        ? { firstFailedAt: Math.min(...stuck.map(([, clock]) => clock.firstFailedAt!)) } : {}),
      reason: stuck.reduce((latest, entry) => (entry[1].seq > latest[1].seq ? entry : latest))[1].reason,
      orders: stuck.map(([commandId, { since, firstFailedAt, reason, pushed }]) => ({ commandId, since, reason,
        ...(pushed === undefined ? {} : { pushed }),
        ...(firstFailedAt === undefined ? {} : { firstFailedAt }) })) };
  }

  // An isolated order is due once its backoff has passed, or when the clock was set back further than any backoff.
  function isDue(id: string) {
    const entry = isolated.get(id);
    return !!entry && (entry.nextAt <= now() || entry.nextAt - now() > maxBackoff);
  }

  // An order's stored serverFailures: its clock, and whether it failed alone (isolated, or a failed probe).
  function failuresOf(commandId: string): PosOrderServerFailures | undefined {
    const clock = clocks.get(commandId);
    return clock && { since: clock.since, reason: clock.reason.slice(0, 64),
      isolated: isolated.has(commandId) || !!walk?.failed.has(commandId) };
  }

  // Writes each clocked pending order's serverFailures when the stored value would change. The writes that clear a
  // clock (applied, rejected, downgraded, requeued) remove the field, so every stored field has a clock here.
  async function mirror() {
    if (!clocks.size) return;
    for (const order of await readFresh(collection, { selector: { syncStatus: 'pending', commandId: { $in: [...clocks.keys()] } } })) {
      const value = failuresOf(order.commandId);
      if (!value || deepEqual(value, order.serverFailures)) continue;
      await (await collection.findOne(order.id).exec())?.incrementalModify((data) => {
        if (data.syncStatus === 'pending' && data.commandId === order.commandId) data.serverFailures = value;
        return data;
      });
    }
  }

  // Before the first send: each pending order's stored clock, paused until the store next answers (so the time the
  // till was off counts as answered: never a later flag than before), and its isolation, due at once.
  async function restore() {
    for (const { commandId, serverFailures } of await readFresh(collection, { selector: { syncStatus: 'pending',
      serverFailures: { $exists: true } }, sort: [{ createdAt: 'asc' }] })) if (serverFailures) {
      const { since, reason } = serverFailures;
      clocks.set(commandId, { since, pausedAt: now(), seq: ++failureSeq, reason });
      if (serverFailures.isolated) isolated.set(commandId, { backoff: initialBackoff, nextAt: now(), reason });
    }
    restored = true;
  }

  // An update that changed only serverFailures is the outbox's own mirror write: nothing new to send.
  const bare = ({ serverFailures, _rev, _meta, ...data }: RxDocumentData<PosOrder>) => data;
  const failuresOnly = (before: RxDocumentData<PosOrder>, after: RxDocumentData<PosOrder>) =>
    !deepEqual(before.serverFailures, after.serverFailures) && deepEqual(bare(before), bare(after));
  // The outbox's own write of an order's sent form (#300): the form frozen, and sentVersion stored on a first send.
  // Not new work (medusapos/app#160). A changed sentVersion (a downgrade) is not this write.
  const recordsSentForm = (before: RxDocumentData<PosOrder>, after: RxDocumentData<PosOrder>) =>
    deepEqual(bare({ ...freezeSentForm(before), sentVersion: before.sentVersion ?? after.sentVersion } as RxDocumentData<PosOrder>), bare(after));

  // Every read bypasses the query cache. RxDB 17 fixed RxDB 16.21.1's bug 4 (rxdb#7067);
  // readFresh, countFresh and watchFresh remain correct public API.
  // Retiring them is a separate decision.
  async function updateState(patch: Partial<OutboxState> = {}) {
    const pending = await countFresh(collection, { syncStatus: 'pending' });
    const refused = await readFresh(collection, { selector: { syncStatus: 'rejected' } });
    const successors = refused.length ? await readFresh(collection, { selector: { saleId: { $in: refused.map((order) => order.id) } } }) : [];
    const replaced = replacedOrderIds([...refused, ...successors]);
    // A refusal settled on the store (#1101) or marked handled for its current command no longer counts.
    const rejected = refused.filter((order) => !replaced.has(order.id) && !settledOnStore(order) && !attentionHandled(order)).length;
    state$.next({ ...state$.value, ...patch, pending, rejected, stuck: stuckState() });
  }

  function isolate(id: string, reason: string, retryAfterMs = 0) {
    const entry = isolated.get(id) ?? { backoff: initialBackoff };
    const delay = retryDelay(entry.backoff, retryAfterMs, maxBackoff, random);
    isolated.set(id, { reason, backoff: Math.min(entry.backoff * 2, maxBackoff), nextAt: now() + delay });
  }

  // A failure the store answered (not offline). Returns undefined when the run goes on at once, or the
  // floor for the retry: the store's Retry-After, or an isolated order's own backoff.
  function serverFailed(orders: PosOrder[], alone: 'probe' | 'isolated' | undefined, reason: string, retryAfterMs?: number, needsAdminId?: string) {
    const at = now();
    for (const { commandId } of orders) clocks.set(commandId, { ...(clocks.get(commandId) ?? { since: at, firstFailedAt: at }), seq: ++failureSeq,
      pushed: undefined, reason: needsAdminId === undefined || commandId === needsAdminId ? reason : 'status_409' });
    const id = orders[0].commandId;
    if (alone === 'isolated') {
      isolate(id, reason, retryAfterMs);
      // Once the store took something this run it is up, and the run goes on, unless it asked to wait
      // (Retry-After, 429). Otherwise it may be down: one request per backoff interval.
      if (runProgressed && retryAfterMs === undefined && reason !== 'status_429') return undefined;
      return Math.max(retryAfterMs ?? 0, isolated.get(id)!.nextAt - now());
    }
    if (alone === 'probe') walk?.failed.set(id, { orderId: orders[0].id,
      reason: needsAdminId === undefined || id === needsAdminId ? reason : 'status_409' });
    else {
      head = { id, count: head?.id === id ? head.count + 1 : 1 };
      if (head.count >= isolateAfter) walk ??= { failed: new Map() };
    }
    return retryAfterMs ?? 0;
  }

  // `wait` arms the timer for an isolated order's own backoff, leaving the outbox's backoff alone.
  function scheduleRetry(reason: string, retryAfterMs = 0, wait?: number) {
    state$.next({ ...state$.value, lastRetryReason: reason });
    if (stopped) { stoppedDuringRun = true; return; }
    const delay = wait ?? retryDelay(backoff, retryAfterMs, maxBackoff, random);
    if (wait === undefined) backoff = Math.min(backoff * 2, maxBackoff);
    canSendInserts = wait !== undefined;
    timer = setTimeout(() => { timer = undefined; flush().catch(() => {}); }, delay);
    state$.next({ ...state$.value, sending: false, nextAttemptAt: now() + delay });
  }

  // A failed refresh is logged; the caller reads whatever capabilities are cached.
  async function refreshCapabilities() {
    try { await options.refreshCapabilities?.(); } catch (cause) { outboxLogger.warn('Failed to refresh capabilities', { cause }); }
  }

  async function run() {
    stoppedDuringRun = false;
    runProgressed = false;
    pushedUnauthorized = false;
    loginProven = false;
    const sentAlone = new Set<string>();
    const handed = new Set<string>();
    const notified = new Set<string>();
    const answeredOrLocal = new Set<string>();
    function pauseClocks() {
      for (const [id, clock] of clocks) if (!answeredOrLocal.has(id)) clock.pausedAt ??= now();
    }
    let pushedRetry: string | undefined;
    // The sessions this pass's batch names: their closing reports wait until the batch is answered or is not sent.
    let naming: Awaited<ReturnType<PaymentSessions['name']>> | undefined;
    while (!stopped) try {
      // Cleared before this pass reads anything: a change after a read needs another pass.
      insertedDuringRun = false;
      let pushed: readonly string[] = [];
      if (orderPay) {
        try { pushed = await orderPay.pushedRecordIds(); }
        catch {
          outboxLogger.warn('Failed to read order-pay links');
          return scheduleRetry('order_pay_links');
        }
      }
      const ordinary = pushed.length ? { id: { $nin: [...pushed] } } : {};
      const unsendable = await readFresh(collection, { selector: { syncStatus: 'pending', ...ordinary, 'error.code': UPDATE_UNSENDABLE } });
      const holds = new Map<string, string>();
      for (const order of unsendable) if (order.storeOrderId !== undefined
        && (!holds.has(order.storeOrderId) || order.createdAt < holds.get(order.storeOrderId)!)) holds.set(order.storeOrderId, order.createdAt);
      const hold = holds.size ? { $or: [
        { storeOrderId: { $exists: false } },
        { storeOrderId: { $nin: [...holds.keys()] } },
        ...[...holds].map(([storeOrderId, createdAt]) => ({ storeOrderId, createdAt: { $lt: createdAt } })),
      ] } : {};
      if (!restored) await restore();
      await updateState({ sending: true, nextAttemptAt: undefined });
      if (orderPay && pushed.length) {
        const id = { $in: [...pushed] };
        const pending = await readFresh(collection, { selector: { id, syncStatus: 'pending' }, sort: [{ createdAt: 'asc' }] });
        for (const order of pending) {
          if (stopped) break;
          if (handed.has(order.id)) continue;
          handed.add(order.id);
          let result: Awaited<ReturnType<typeof orderPay.settlePushed>>;
          try { result = await orderPay.settlePushed(order); }
          catch { result = { status: 'retry', reason: 'order_pay_pushed', local: true }; }
          // A failure on the till itself says nothing about the store.
          if (result.status !== 'retry' || !result.local) backendNotFound.recordReach(result.status === 'retry'
            && (result.reason === 'network' || result.reason === 'unauthorized') ? result.reason : 'answered', now());
          const forbidden = result.status !== 'applied' && result.forbidden;
          if (!forbidden && (result.status !== 'retry' || (!result.local && !result.reason.startsWith('status_')
            && !['unauthorized', 'network', 'timeout', 'bad_body', 'payment_methods_unknown'].includes(result.reason)))) {
            loginProven = true;
            pushedUnauthorizedSinceAccepted = 0;
            if (state$.value.authRequired && unauthorizedSinceAccepted < AUTH_FAILURES_BEFORE_PROMPT) {
              state$.next({ ...state$.value, authRequired: false });
            }
          }
          if (result.status === 'retry') {
            const { reason, local, displayId } = result;
            if (!local && reason === 'unauthorized') pushedUnauthorized = true;
            pushedRetry = reason;
            const clock = clocks.get(order.commandId);
            const storeOrder = displayId === undefined ? {} : { displayId };
            if (reason === 'network') {
              if (clock) clock.pushed = storeOrder;
              pauseClocks();
              continue;
            }
            answeredOrLocal.add(order.commandId);
            resumeClocks(local ? order.commandId : undefined);
            const at = now();
            clocks.set(order.commandId, { ...(clock ?? { since: at, firstFailedAt: at }), seq: ++failureSeq, reason, pushed: storeOrder });
            continue;
          }
          resumeClocks();
          const updatedAt = new Date(now()).toISOString();
          let changed = false;
          await (await collection.findOne(order.id).exec())?.incrementalModify((data) => {
            changed = !data._deleted && data.syncStatus === 'pending' && data.commandId === order.commandId;
            if (!changed) return data;
            delete data.serverFailures;
            return Object.assign(data, result.status === 'rejected'
              ? { syncStatus: 'rejected' as const, error: result.error, updatedAt }
              : { syncStatus: 'applied' as const, serverRefs: result.serverRefs, updatedAt });
          });
          if (!changed) continue;
          if (result.status === 'rejected') {
            const { code } = result.error;
            const message = result.error.message.slice(0, REFUSAL_LOG_MESSAGE_MAX);
            outboxLogger[code === 'unsupported_version' ? 'error' : 'warn']('Order refused by the store',
              { orderId: order.id, code, message }, { syncRecord: { ...syncRecordOf(order.id, 'failed'),
                ...(code ? { code } : {}), ...(message ? { reason: message } : {}) } });
          } else {
            outboxLogger.info('Order accepted by the store', { orderId: order.id }, { syncRecord: syncRecordOf(order.id, 'ok') });
          }
          attempts.delete(order.commandId);
          isolated.delete(order.commandId);
          clocks.delete(order.commandId);
          backoff = initialBackoff;
          await updateState({ lastRetryReason: undefined });
        }
        const settled = await readFresh(collection, { selector: { id, syncStatus: { $ne: 'pending' } } });
        for (const order of settled) {
          if (stopped) break;
          if (notified.has(order.id)) continue;
          notified.add(order.id);
          try { await orderPay.pushedSettled(order); }
          catch { outboxLogger.warn('Failed to clear order-pay link', { orderId: order.id }); }
        }
      }
      // An order no longer pending under its commandId leaves the isolated set and loses its stuck clock.
      const tracked = [...new Set([...isolated.keys(), ...clocks.keys()])];
      const held = tracked.length ? await readFresh(collection, { selector: { syncStatus: 'pending', commandId: { $in: tracked },
        ...(pushed.length && hold.$or ? { $or: [...hold.$or, { id: { $in: [...pushed] } }] } : hold) },
        sort: [{ createdAt: 'asc' }] }) : [];
      for (const id of tracked) {
        const order = held.find(row => row.commandId === id);
        if (!order || pushed.includes(order.id)) isolated.delete(id);
        if (!order) clocks.delete(id);
      }
      // During a walk, the oldest pending order neither probed nor isolated, alone. A sale rung up during
      // a walk triggers its next probe: still one request per sale. None left: the store is down.
      let probe: PosOrder | undefined;
      if (walk) {
        [probe] = await readFresh(collection, { selector: { syncStatus: 'pending', ...ordinary, ...hold,
          commandId: { $nin: [...isolated.keys(), ...walk.failed.keys()] } }, sort: [{ createdAt: 'asc' }], limit: 1 });
        if (!probe) { walk = undefined; head = undefined; }
      }
      // The isolated turn: an isolated order whose backoff is due, alone (once per run), the one due longest, so
      // isolated orders take turns too. The batch turn: the probe, else a batch without the isolated orders.
      // Whichever turn is next goes, unless it has nothing.
      const [due] = held.filter((order) => isDue(order.commandId) && !sentAlone.has(order.commandId))
        .sort((a, b) => isolated.get(a.commandId)!.nextAt - isolated.get(b.commandId)!.nextAt);
      let orders = turn === 'isolated' && due ? [due] : probe ? [probe] : await readFresh(collection, {
        selector: { syncStatus: 'pending', ...ordinary, ...hold, ...(isolated.size ? { commandId: { $nin: [...isolated.keys()] } } : {}) },
        sort: [{ createdAt: 'asc' }], limit: batchSize,
      });
      if (!orders.length && due) orders = [due];
      // The leg may have stored a link and finalized its sale since this pass began.
      if (orderPay && orders.length && !stopped) {
        try {
          const latest = await orderPay.pushedRecordIds();
          if (orders.some(order => latest.includes(order.id))) continue;
        } catch {
          outboxLogger.warn('Failed to read order-pay links');
          return scheduleRetry('order_pay_links');
        }
      }
      if (!orders.length || stopped) {
        if (!stopped && !isolated.size && loginProven) {
          unauthorizedSinceAccepted = 0;
          if (state$.value.authRequired) state$.next({ ...state$.value, authRequired: false });
        }
        if (!stopped && !isolated.size && pushedRetry !== undefined) {
          if (insertedDuringRun) continue;
          scheduleRetry(pushedRetry);
          canSendInserts = true;
          return;
        }
        if (stopped || !isolated.size) { stoppedDuringRun ||= stopped; return; }
        if (insertedDuringRun) continue;
        const next = [...isolated.values()].sort((a, b) => a.nextAt - b.nextAt)[0];
        return scheduleRetry(next.reason, 0, Math.min(maxBackoff, Math.max(initialBackoff, next.nextAt - now())));
      }
      const alone = due && orders[0] === due ? 'isolated' : probe ? 'probe' : undefined;
      if (alone === 'isolated') sentAlone.add(orders[0].commandId);
      turn = alone === 'isolated' ? 'batch' : 'isolated';
      // An order goes out, on every attempt, at the version it first went out at: a retry's bytes never change, even
      // after the store upgrades (#286). A first send takes the server's max, read once per batch; unknown is 3.
      // One exception: whether a payment names another session (`paymentSessions`) is asked again for every attempt, because the
      // store may have taken that session's closing report since. The command id and the version stay.
      const firstSend = orders.some((order) => order.sentVersion === undefined);
      const readMax = firstSend ? validMax(await Promise.resolve().then(() => options.getMaxOrderCreateVersion?.())
        .catch((cause) => { outboxLogger.warn('Failed to read capabilities', { cause }); })) : undefined;
      const serverMax = readMax || 3;
      const customLineFacts = firstSend ? options.getCustomLineFacts?.() : undefined;
      const localOrders = new Map<string, PosOrder>();
      if (paymentSessions?.isDeclared()) {
        const others = otherSessionsOf(orders);
        if (others.size) naming = await paymentSessions.name(others);
        if (stopped) continue;
      }
      const built = orders.map((order): { order: PosOrder; unsendable: unknown }
        | { order: PosOrder; frozen: PosOrder; attempt: number; envelope: OrderCreateEnvelope | OrderUpdateEnvelope } => {
        const frozen = freezeSentForm(order);
        const attempt = (attempts.get(order.commandId) ?? 0) + 1;
        let envelope: OrderCreateEnvelope | OrderUpdateEnvelope;
        try {
          envelope = toEnvelope(frozen, attempt, order.sentVersion ?? serverMax, customLineFacts, naming?.sessions);
        } catch (cause) {
          if (order.storeOrderId !== undefined && (!(cause instanceof UnsupportedOrderVersionError)
            || order.sentVersion !== undefined || readMax !== undefined)) return { order, unsendable: cause };
          // Content that cannot downgrade goes at its required version: the server's refusal rejects it.
          if (!(cause instanceof UnsupportedOrderVersionError)) throw cause;
          let max = cause.needed >= 5 ? cause.needed : 3;
          // Including the first build above, try at most three times, only while the needed version rises.
          for (let build = 2; ; build++) {
            try { envelope = toEnvelope(frozen, attempt, max, customLineFacts, naming?.sessions); break; }
            catch (error) {
              if (build < 3 && error instanceof UnsupportedOrderVersionError && error.needed > max) {
                max = error.needed; continue;
              }
              if (order.storeOrderId !== undefined) return { order, unsendable: error };
              throw error;
            }
          }
        }
        return { order, frozen, attempt, envelope };
      });
      for (const entry of built) if ('unsendable' in entry) {
        const { storeOrderId, createdAt } = entry.order;
        if (!holds.has(storeOrderId!) || createdAt < holds.get(storeOrderId!)!) holds.set(storeOrderId!, createdAt);
      }
      for (const entry of built) if ('unsendable' in entry) {
        const { order, unsendable: cause } = entry;
        await (await collection.findOne(order.id).exec())?.incrementalModify((data) =>
          data.syncStatus === 'pending' && data.commandId === order.commandId
            ? { ...data, error: { code: UPDATE_UNSENDABLE, message: UPDATE_UNSENDABLE_MESSAGE } } : data);
        outboxLogger.warn('Order update cannot be built; held until a person acts', { orderId: order.id, storeOrderId: order.storeOrderId, cause });
      }
      const batch = await Promise.all(built.filter((entry) => 'envelope' in entry)
        .filter(({ order }) => !(order.storeOrderId !== undefined && holds.has(order.storeOrderId) && order.createdAt >= holds.get(order.storeOrderId)!))
        .map(async ({ order, frozen, attempt, envelope }) => {
        attempts.set(order.commandId, attempt);
        // Bounds apply when frozen: persist older tills' sent forms before sending (Front desk, 2026-09-29). A first
        // send's version is stored, awaited, before the batch request leaves, so a crash in between keeps it.
        if (frozen !== order || order.sentVersion === undefined) {
          await (await collection.findOne(order.id).exec())?.incrementalModify((data) =>
            ({ ...freezeSentForm(data), sentVersion: data.sentVersion ?? (envelope.type === 'order.update' ? envelope.payload.createVersion : envelope.version) }));
        }
        localOrders.set(envelope.id, frozen);
        return envelope;
      }));
      if (!batch.length) continue;
      orders = orders.filter((order) => localOrders.has(order.commandId));
      let outcome = await transport.send(batch, { local: { orders: localOrders } });
      naming?.done();
      // A 404 answers the whole batch (the route is missing); any other answer resets the count. Offline changes nothing.
      backendNotFound.record(outcome, now());
      if (outcome.kind !== 'retry' || outcome.reason !== 'network') {
        for (const order of orders) answeredOrLocal.add(order.commandId);
        resumeClocks();
      }
      let batchMax: number | undefined;
      let capabilitiesRefreshed = false;
      if (outcome.kind === 'retry') {
        let floor = outcome.retryAfterMs;
        if (outcome.reason === 'network') {
          // Offline ends a walk, isolating nothing. The
          // failure count stands, so the next failure the store answers walks again. A `timeout` (sent, but
          // no answer in time) is not offline: it counts like a 503 and never pauses a clock.
          pauseClocks();
          walk = undefined;
        } else if ((floor = serverFailed(orders, alone, outcome.reason, outcome.retryAfterMs, outcome.needsAdmin?.id)) === undefined) continue;
        return scheduleRetry(outcome.reason, floor);
      }
      if (outcome.kind === 'unauthorized') {
        if (stopped) return scheduleRetry('unauthorized');
        unauthorizedSinceAccepted++;
        if (unauthorizedSinceAccepted < AUTH_FAILURES_BEFORE_PROMPT) return scheduleRetry('unauthorized');
        state$.next({ ...state$.value, authRequired: true, lastRetryReason: 'unauthorized',
          sending: false, nextAttemptAt: undefined });
        return;
      }
      // A 403 can mean the store refused the login itself.
      if (outcome.kind !== 'refused' || outcome.status !== 403) {
        loginProven = true;
        pushedUnauthorizedSinceAccepted = 0;
      }
      if (outcome.kind === 'refused' && outcome.status === 400 && options.getMaxOrderCreateVersion) {
        const match = /^Invalid commands\[(\d+)\]\.version$/.exec(outcome.reason);
        if (match) {
          await refreshCapabilities();
          const max = validMax(await options.getMaxOrderCreateVersion());
          if (max !== undefined && max < batch[Number(match[1])]?.version) {
            batchMax = max;
            capabilitiesRefreshed = true;
            const message = outcome.reason;
            // Validation refused the whole batch before processing: only orders above the cap need changes.
            outcome = { kind: 'results', results: batch.filter((command) => command.version > max).map((command) => ({
              id: command.id, status: 'rejected', error: { code: 'unsupported_version', message, data: { orderCreate: max } },
            })) };
          }
        }
      }
      if (outcome.kind === 'refused') {
        unauthorizedSinceAccepted = 0;
        state$.next({ ...state$.value, refused: { status: outcome.status, reason: outcome.reason },
          authRequired: outcome.status === 403 && pushedUnauthorizedSinceAccepted >= AUTH_FAILURES_BEFORE_PROMPT,
          lastRetryReason: 'refused', sending: false, nextAttemptAt: undefined });
        if (pushedRetry !== undefined) return scheduleRetry('refused');
        return;
      }
      unauthorizedSinceAccepted = 0;
      state$.next({ ...state$.value, authRequired: false, refused: undefined });
      let progressed = false;
      let downgraded = false;
      for (const order of orders) {
        const result = outcome.results.find((entry) => entry.id === order.commandId);
        if (!result) continue;
        // A primary-key lookup straight on the storage instance: skips the query cache (like
        // readFresh, but without its full index scan here) and excludes a deleted document as not
        // found. The commandId check catches an order requeued while this one was in flight.
        const [stored] = await collection.storageInstance.findDocumentsById([order.id], false);
        if (stored?.syncStatus !== 'pending' || stored.commandId !== order.commandId) continue;
        const current = await collection.findOne(order.id).exec();
        if (!current) continue;
        let error = result.error;
        if (stored.storeOrderId === undefined && result.status === 'rejected' && error?.code === 'unsupported_version' && options.getMaxOrderCreateVersion) {
          if (!capabilitiesRefreshed) {
            await refreshCapabilities();
            // The rejection's own advertised max wins; otherwise ask the store's capabilities.
            batchMax = validMax(validMax(error.data?.orderCreate) ?? await options.getMaxOrderCreateVersion());
            capabilitiesRefreshed = true;
          }
          const max = batchMax;
          const from = batch.find((command) => command.id === order.commandId)!.version;
          if (max !== undefined && max < (stored.sentVersion ?? from)) {
            try {
              const to = toOrderCreateEnvelope(stored, deviceId, 1, { maxVersion: max, customLineFacts }).version;
              // Each downgrade strictly lowers sentVersion and stays within the store's cap; sentVersion runs 17 down to 1,
              // so an order downgrades at most 16 times. A pick that doesn't is terminal, never a resend at a version the store refused.
              if (to <= max && to < (stored.sentVersion ?? from)) {
                let changed = false;
                await current.incrementalModify((data) => {
                  changed = data.syncStatus === 'pending' && data.commandId === order.commandId && max < (data.sentVersion ?? from)
                    && to < (data.sentVersion ?? from);
                  if (changed) { data.sentVersion = to; data.downgradedFrom ??= from; delete data.serverFailures; }
                  return data;
                });
                if (changed) {
                  outboxLogger.warn('Sent an order at a lower order.create version', { orderId: order.id, from, to });
                  progressed = downgraded = true;
                  clocks.delete(order.commandId);
                }
                continue;
              }
              error = { code: 'unsupported_version', message: `order.create ${to} is the lowest this order can go; the store takes ${max}` };
            } catch (cause) {
              if (!(cause instanceof UnsupportedOrderVersionError)) throw cause;
              error = { code: 'unsupported_version', message: cause.message };
            }
          }
        }
        // Every refusal goes to the sync log once, with the store's code and message (the orders list shows the cashier
        // only the code's sentence, #269); unsupported_version stays an error.
        // Each refusal and each apply also carries the order's sync record, so a Logs screen can tell which orders are
        // stuck: the latest outcome per order rules (`deriveStuckRecords`, #656).
        if (result.status === 'rejected') {
          const message = error?.message?.slice(0, REFUSAL_LOG_MESSAGE_MAX);
          outboxLogger[error?.code === 'unsupported_version' ? 'error' : 'warn']('Order refused by the store',
            { orderId: order.id, code: error?.code, message },
            { syncRecord: { ...syncRecordOf(order.id, 'failed'), ...(error?.code ? { code: error.code } : {}),
              ...(message ? { reason: message } : {}) } });
        }
        const updatedAt = new Date(now()).toISOString();
        const open = result.status === 'applied' && result.warnings?.length && options.openSessionId
          ? await Promise.resolve().then(options.openSessionId).catch(() => undefined) : undefined;
        // Progress removes the stored serverFailures in the write that marks the order applied or rejected.
        await current.incrementalModify((data) => {
          const before = captureWarnedPayments(data).failed;
          delete data.serverFailures;
          Object.assign(data, result.status === 'rejected'
            ? { syncStatus: 'rejected' as const, error, updatedAt }
            : { syncStatus: 'applied' as const, serverRefs: result.serverRefs,
              ...(result.warnings ? { warnings: result.warnings } : {}), updatedAt });
          if ([...captureWarnedPayments(data).failed].some(id => !before.has(id))) data.captureChangedAt = updatedAt;
          if (typeof open === 'string' && open && data.toCheckSessionId === undefined && paymentsToCheck(data).some((leg) => {
            const session = countedSessionOf(data, leg);
            // One sent without a session is on no session's list, so the open one takes it.
            return !!leg.sentWithoutSession || (typeof session === 'string' && session !== open);
          })) data.toCheckSessionId = open;
          return data;
        });
        if (result.status !== 'rejected') {
          outboxLogger.info('Order accepted by the store', { orderId: order.id }, { syncRecord: syncRecordOf(order.id, 'ok') });
        }
        attempts.delete(order.commandId);
        isolated.delete(order.commandId);
        clocks.delete(order.commandId);
        progressed = true;
        await updateState();
      }
      if (!progressed) {
        const floor = serverFailed(orders, alone, 'no_progress');
        if (floor === undefined) continue;
        return scheduleRetry('no_progress', floor);
      }
      runProgressed = true;
      if (alone !== 'isolated') head = undefined;
      if (walk && alone === 'probe') {
        // The store took a probe, so it is up: the orders whose probes failed are isolated, and batching resumes.
        // Each is logged once, as pending: it stays queued and retries alone, so it is stuck but not refused (#656).
        for (const [id, { orderId, reason }] of walk.failed) {
          isolate(id, reason);
          outboxLogger.warn('Order isolated: the store keeps failing it', { orderId, reason },
            { syncRecord: { ...syncRecordOf(orderId, 'pending'), reason } });
        }
        walk = undefined;
      }
      backoff = initialBackoff;
      state$.next({ ...state$.value, lastRetryReason: downgraded ? 'downgraded' : undefined });
    } catch (error) {
      scheduleRetry('error: ' + (error instanceof Error ? error.message : String(error)));
      return;
    } finally {
      naming?.done();
      naming = undefined;
    }
    stoppedDuringRun = true;
  }

  function flush(): Promise<void> {
    if (running && finishing) {
      const end = finishing;
      end.requested = true;
      return running.then(() => end.next);
    }
    return flushIfIdle();
  }

  // Our own writes can trigger collection events. During a run those go through insertedDuringRun alone.
  function flushIfIdle(): Promise<void> {
    if (running) return running;
    stopped = false;
    clearTimeout(timer);
    timer = undefined;
    running = Promise.resolve().then(run).finally(async () => {
      finishing = { requested: false };
      if (!stopped && pushedUnauthorized && !loginProven) {
        pushedUnauthorizedSinceAccepted++;
        if (pushedUnauthorizedSinceAccepted === AUTH_FAILURES_BEFORE_PROMPT) state$.next({ ...state$.value, authRequired: true });
      }
      try { await mirror(); } catch (cause) { outboxLogger.warn('Failed to store server failures', { cause }); }
      try { await updateState({ sending: false }); } catch {}
      running = undefined;
      const end = finishing;
      finishing = undefined;
      // An insert goes now when only isolated or pushed orders wait.
      if (!stopped && (end.requested || (insertedDuringRun || stoppedDuringRun) && (timer === undefined || insertedDuringRun && canSendInserts))) {
        end.next = flush();
        end.next.catch(() => {});
      }
    });
    // After `running` is set: either can call flush() before it returns, and that call must join this run.
    detach ??= orderPay?.attach();
    watchBackendMissing();
    return running;
  }

  updateState().catch(() => {});
  const outbox: OrderOutbox = {
    state$,
    flush,
    async requeue(orderIds) {
      const orders = (await readFresh(collection, { selector: { $or: [{ syncStatus: 'rejected' }, { syncStatus: 'pending', 'error.code': UPDATE_UNSENDABLE }],
        ...(orderIds ? { id: { $in: orderIds } } : {}) } }))
        .filter(isRequeueableOrder);
      let count = 0;
      for (const order of orders) {
        const oldCommandId = order.commandId;
        let changed = false;
        // The modifier sees the stored state, even when findOne's cached result is stale.
        await (await collection.findOne(order.id).exec())?.incrementalModify((data) => {
          // A row discard removed is not requeued.
          changed = !data._deleted && isRequeueableOrder(data);
          if (!changed) return data;
          if (data.syncStatus === 'pending') {
            delete data.error;
            data.updatedAt = new Date(now()).toISOString();
            return data;
          }
          const keepCommand = SAME_COMMAND_CODES.has(data.error?.code ?? '');
          const retriedAt = new Date(now()).toISOString();
          if (isTimeRefusal(data.error)) data.sendAt = retriedAt;
          data.syncStatus = 'pending';
          delete data.error;
          delete data.serverFailures;
          data.updatedAt = retriedAt;
          // Resend the unstored command with its original id and version.
          if (keepCommand) {
            // A kept commandId would keep the order hidden if refused again.
            delete data.attentionHandledFor;
            return data;
          }
          // A new commandId is a new idempotency key, so the next send chooses its version afresh.
          delete data.sentVersion;
          delete data.downgradedFrom;
          // The server ledger stored the rejection under the old id; replaying it returns that rejection.
          // The create push keys on the order's id (the transport's recordId is clientOrderId), which a requeue leaves
          // unchanged; so the resend of a row whose order the store created (storeOrderLeft, #1101) carries that order's
          // clientOrderId again.
          data.commandId = uuidv7();
          return data;
        });
        // Without start() no subscription reports this change to a run that has already read its rows.
        if (changed) { count++; insertedDuringRun = true; attempts.delete(oldCommandId); }
      }
      await updateState();
      if (count && !stopped) flush().catch(() => {});
      return count;
    },
    async discard(orderId) {
      // Decide on the stored result of any send in flight.
      await running?.catch(() => {});
      // Rejected only: a pending order may already have reached the store (a timeout, a network drop after the send),
      // so removing it could hide a sale the store took; a rejected one the store refused.
      let commandId: string | undefined;
      // Check and remove in one write, as RxDB's incrementalRemove() does: the modifier sees the stored state, so a
      // requeue that won the race leaves its pending order in place.
      await (await collection.findOne(orderId).exec())?.incrementalModify((data) => {
        // The modifier runs again on a write conflict, so it decides on each run.
        // A refused sale whose order the store created (storeOrderLeft, #1101) stays: the till settles that order instead.
        commandId = data.syncStatus === 'rejected' && storeOrderLeft(data) === undefined ? data.commandId : undefined;
        if (commandId === undefined) return data;
        data._deleted = true;
        return data;
      });
      if (commandId === undefined) return false;
      attempts.delete(commandId); isolated.delete(commandId); clocks.delete(commandId); walk?.failed.delete(commandId);
      if (head?.id === commandId) head = undefined;
      await updateState();
      return true;
    },
    start() {
      // A run stopped on its way may end with no timer; this asks for one more.
      stoppedDuringRun ||= stopped;
      stopped = false;
      detach ??= orderPay?.attach();
      watchBackendMissing();
      if (!subscription) subscription = collection.$.subscribe((event) => {
        // An UPDATE without previousDocumentData counts as a change: a needless send costs a request, a skipped one a sale.
        if (event.documentData?.syncStatus === 'pending' && (event.operation === 'INSERT' || event.operation === 'UPDATE' &&
          !(event.previousDocumentData !== undefined && (failuresOnly(event.previousDocumentData, event.documentData)
            || recordsSentForm(event.previousDocumentData, event.documentData))))) {
          insertedDuringRun = true;
          flushIfIdle().catch(() => {});
        }
      });
      if (!stopped) flush().catch(() => {});
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      subscription?.unsubscribe();
      subscription = undefined;
      missingSubscription?.unsubscribe(); missingSubscription = undefined;
      detach?.(); detach = undefined;
      state$.next({ ...state$.value, nextAttemptAt: undefined });
    },
  };
  stateRefreshers.set(outbox, () => updateState());
  return outbox;
}
