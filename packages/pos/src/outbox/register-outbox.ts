import type { CommandResult, RegisterCommandEnvelope } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import { BehaviorSubject, type Observable, type Subscription } from 'rxjs';
import { UPDATE_UNSENDABLE, type PosOrder } from '../pos-order';
import { registerCommandsLogger, type RegisterCommand } from '../register/register-commands';
import type { Closure } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { visitingOrders } from '../register/visiting-orders';
import { countFresh, readFresh } from '../rxdb';
import { createBackendNotFound, type BackendNotFound } from './backend-not-found';
import { STUCK_AFTER_MS } from './order-outbox';
import type { PaymentSessions } from './payment-sessions';
import { DEFAULT_INITIAL_BACKOFF_MS, DEFAULT_MAX_BACKOFF_MS, retryDelay } from './retry-delay';
import { safeErrorMessage, safeErrorString } from './safe-error';
import type { CommandTransport, OutboxState } from './types';

/** Local, final refusal written by dropRegisterCommands (#2510): the host gave up on the command; the store never sees it. */
export const REGISTER_COMMAND_DROPPED = 'register_command_dropped';

/** Final rejections that do not stop their register's ledger (ADR-078): the commands behind them are still sent. */
export const NON_BLOCKING_REJECTIONS: ReadonlySet<string> = new Set(['register_session_superseded', 'register_session_abandoned', REGISTER_COMMAND_DROPPED]);

/** Refused approvals (ADR-082 decision 6). Like NON_BLOCKING_REJECTIONS they do not stop their register's ledger,
 * but its next `register.closure.submit` and every command after it wait: the store numbers closures in order. */
export const CLOSURE_HOLDING_REJECTIONS: ReadonlySet<string> = new Set(['register_approval_required', 'register_approval_invalid']);

// How long a closing report waits for its session's sales (`closureWaitsForSales`), counted only while the store can be
// reached. A report sent too early makes the store's figures wrong; one never sent is worse, so after this it goes as it is.
const CLOSURE_WAIT_MS = 30 * 60_000;
// How often the wait is counted. One look adds at most two of these: a till that slept all night has not waited all night.
const CLOSURE_WAIT_TICK_MS = 60_000;
// The order outbox tries at least once a minute, so an older network failure no longer says that the store is out of reach.
const CLOSURE_WAIT_OFFLINE_MS = 5 * 60_000;
// How long the wait may stand still because the store cannot be reached or wants a sign-in. A till that is really offline
// sends nothing whatever this says; the limit is for a store where only the sales' requests fail, which looks the same from here.
// Once it is over, a report often leaves first when the connection is back, before its sales.
// From this age a report also goes after CLOSURE_WAIT_MS on both clocks together without a gap of 30 minutes or more.
// A device never awake for 30 minutes between such gaps falls back to the two full limits.
const CLOSURE_WAIT_STANDSTILL_MS = 24 * 60 * 60_000;

const isClosure = (command: RegisterCommand) => command.type === 'register.closure.submit';

function isNonBlocking(command: RegisterCommand, abandoned: ReadonlySet<string>): boolean {
  return NON_BLOCKING_REJECTIONS.has(command.error?.code ?? '') ||
    CLOSURE_HOLDING_REJECTIONS.has(command.error?.code ?? '') ||
    (command.error?.code === 'register_session_already_open' &&
      typeof command.payload.sessionId === 'string' && abandoned.has(command.payload.sessionId));
}
/** Whether the refused commands ahead of a command in its register's ledger hold it back; a refused approval holds only a closing. */
function isHeldBack(closing: boolean, refusedAhead: readonly RegisterCommand[], abandoned: ReadonlySet<string>): boolean {
  return refusedAhead.some((row) => !isNonBlocking(row, abandoned) || (closing && CLOSURE_HOLDING_REJECTIONS.has(row.error?.code ?? '')));
}
/** Where a closing stands with the store: `waiting` to be sent, or `refused`, itself or held back behind a refused command.
 * `undefined` once the store has it, and for a session closed before the till sent its registers to the store. */
export function closureSending(closure: Pick<Closure, 'id' | 'session_id' | 'register_id'>, rows: readonly RegisterCommand[],
  sessions: readonly { id: string; status: string }[]): 'waiting' | 'refused' | undefined {
  const ledger = rows.filter((row) => row.registerId === closure.register_id);
  const own = ledger.find((row) => row.key === `closure.submit:${closure.id}`);
  if (own?.syncStatus === 'applied') return undefined;
  if (own?.syncStatus === 'rejected') return 'refused';
  // Without a row of its own yet, it will come after every row there is.
  if (!own && !ledger.some((row) => row.key === `session.open:${closure.session_id}`)) return undefined;
  const refusedAhead = ledger.filter((row) => row.syncStatus === 'rejected' && (!own || row.seq < own.seq));
  const abandoned = new Set(sessions.filter((session) => session.status === 'abandoned').map((session) => session.id));
  return isHeldBack(true, refusedAhead, abandoned) ? 'refused' : 'waiting';
}

/** Whether a closing report of the order's session waits for it. A refused or unsendable sale needs a person, who may come
 * tomorrow, and a sale with `countedInClosureOf` was counted by another report. */
const isHoldingSale = (order: PosOrder) => order.syncStatus === 'pending' && order.countedInClosureOf === undefined
  && order.error?.code !== UPDATE_UNSENDABLE;

// Codes the register requeue never resends (ADR-068 decision 5, ADR-078 decisions 4, 6 and 8): the store recorded
// these business conflicts, so the same id replays the refusal; superseded and abandoned are final; an already-open
// refusal has its own exits (Take over, Choose another register); idempotency_mismatch means the bytes differ.
// A refused approval replays at the store for its command id; recovery is a new command id (ADR-082 decisions 6 and 7).
const REGISTER_NOT_REQUEUEABLE: ReadonlySet<string> = new Set(['register_session_already_open',
  'register_session_closed', 'register_approval_required', 'register_approval_invalid', 'register_closure_exists',
  'register_closure_number_invalid', 'register_session_superseded', 'register_session_abandoned',
  'register_supersede_forbidden', 'idempotency_mismatch', REGISTER_COMMAND_DROPPED]);
/** Whether the register outbox's requeue() resends a rejection with this code. */
export function isRegisterRequeueable(code: string | undefined): boolean {
  return !REGISTER_NOT_REQUEUEABLE.has(code ?? '');
}

export interface RegisterOutboxOptions {
  collection: RxCollection<RegisterCommand>;
  /** The till's `register_sessions`. With it, a refused open (`register_session_already_open`) stops blocking its register
   * once its session is `abandoned` (ADR-078 decision 9). Without it, that refusal always blocks. */
  sessions?: RegisterSessionCollection;
  transport: CommandTransport<RegisterCommandEnvelope>;
  deviceId: string;
  /** Checked at the start of every run; false sends nothing. */
  isEnabled?: () => boolean;
  /** Runs before marking, so a crash resends; a throw is logged and marking continues. */
  onResult?: (command: RegisterCommand, result: CommandResult) => Promise<void> | void;
  batchSize?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
  now?: () => number;
  /** Tests only: overrides STUCK_AFTER_MS. */
  stuckAfterMs?: number;
  /** Counts 404s toward OutboxState.backendMissing; pass the order outbox's too, so either one's 404s show one notice. */
  backendNotFound?: BackendNotFound;
  /** Tells the order outbox, which is given the same one, which sessions the store has without their closing report, so that a payment
   * may name its own. Needs `sessions`; without them the answer is always "no". A closing report then also waits, at a store that
   * declares `paymentSession`, for the batch that names its session and (`closureWaitsForSales`) for the sales that could. */
  paymentSessions?: PaymentSessions;
  /** Keeps a closing report back while sales of its session wait to be sent. Leave it out for a store that works from the till's own figures. */
  closureWaitsForSales?: {
    /** The till's `pos_orders`. */
    orders: RxCollection<PosOrder>;
    /** The tracker the order outbox was given too: it tells this outbox when the store cannot be reached or wants a sign-in. */
    backendNotFound: BackendNotFound;
  };
  /** Tests only: overrides CLOSURE_WAIT_MS. */
  closureWaitMs?: number;
  /** Tests only: overrides CLOSURE_WAIT_STANDSTILL_MS. */
  closureStandstillMs?: number;
}
export interface RegisterOutbox {
  /** Sends pending commands until empty or retrying. Do not await it inside `onResult`: it would wait for its own run.
   * Do not call it on every parked state: that sends without a pause. */
  flush(): Promise<void>;
  /** Moves rejected commands (all, or those whose commandId is listed) back to pending in their ledger place, under
   * the same commandId and payload, then flushes: a refusal the store did not record is weighed again on a resend
   * of the same id (ADR-068 decision 5). Codes isRegisterRequeueable refuses are left. Resolves to the number requeued. */
  requeue(commandIds?: string[]): Promise<number>;
  start(): void;
  stop(): void;
  state$: Observable<OutboxState>;
}

function plainCommand({ key, registerId, seq, commandId, type, version, payload, createdAt, syncStatus,
  error, result, updatedAt }: RegisterCommand): RegisterCommand {
  return structuredClone({ key, registerId, seq, commandId, type, version, payload, createdAt, syncStatus,
    ...(error ? { error } : {}), ...(result ? { result } : {}), updatedAt });
}

export function createRegisterOutbox(options: RegisterOutboxOptions): RegisterOutbox {
  const { collection, sessions, transport, deviceId, closureWaitsForSales: salesWait, paymentSessions } = options;
  const size = options.batchSize;
  const batchSize = Math.max(1, Math.min(typeof size === 'number' && Number.isFinite(size) ? Math.floor(size) : 10, 10));
  const initialBackoff = options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
  const maxBackoff = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const state$ = new BehaviorSubject<OutboxState>({ pending: 0, sending: false });
  const backendNotFound = options.backendNotFound ?? salesWait?.backendNotFound ?? createBackendNotFound();
  let missingSubscription: Subscription | undefined; // stop() lets go of the (maybe shared) tracker; start() and flush() take it up again
  const watchBackendMissing = () => missingSubscription ??= backendNotFound.backendMissing$.subscribe((backendMissing) => {
    if (backendMissing !== state$.value.backendMissing) state$.next({ ...state$.value, backendMissing });
  });
  watchBackendMissing();
  const attempts = new Map<string, number>();
  let backoff = initialBackoff;
  let unauthorizedSinceAccepted = 0;
  let running: Promise<void> | undefined;
  // Set while a run's last writes are awaited. A flush() then asks for one more run, `next`, and waits for it.
  let finishing: { requested: boolean; next?: Promise<void> } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: Subscription | undefined;
  let sessionsSubscription: Subscription | undefined;
  let stopped = false;
  let insertedDuringRun = false;
  let stoppedDuringRun = false;
  const stuckAfter = options.stuckAfterMs ?? STUCK_AFTER_MS;
  // Each command's stuck clock counts only answered time, by the order outbox's rules. It starts when a batch that
  // sent the command fails with a failure the store answered (a `retry` other than `network`, where `timeout` counts
  // like a 503, or `no_progress`); a running clock keeps its `since` and takes the latest reason. A `network` failure
  // pauses every clock (`pausedAt`), and the next answer of any kind resumes them, moving `since` on by the offline
  // gap, so `since` is now minus the answered time. A clock clears when its command is no longer pending under its
  // commandId (applied or rejected), or when a blocking rejected command comes ahead of it in its ledger (it is not being
  // sent: Front desk, 2026-09-30), or when it is a held closure or comes after one, behind a refused approval in its
  // ledger (ADR-082 decision 6); commands never sent have none. Nothing is isolated: a stuck command at the head
  // of a register's ledger holds up the commands behind it, by design, since register facts apply in `seq` order.
  // In memory only: a restart starts with no clocks, and the first answered failure after it starts them afresh
  // (accepted: register commands are few, and a restart re-sends at once).
  const clocks = new Map<string, { since: number; firstFailedAt: number; pausedAt?: number; seq: number; reason: string }>();
  let failureSeq = 0; // numbers failures, so `stuck` can name the latest reason
  // The closures held for sales, by register: only a register's next closure is ever held. `at` is when its wait was last counted.
  const waiting = new Map<string, { commandId: string; sessionId: string; sales: number; at: number }>();
  // The time each closure has waited, by commandId, while the store answered and while it was out of reach; in memory only.
  const waited = new Map<string, { answered: number; standstill: number; inOneGo: number; at: number }>();
  let ticker: ReturnType<typeof setTimeout> | undefined;
  let ordersSubscription: Subscription | undefined;
  let active = false; // between the first start() or flush() and stop(): only then does a wait count
  let released = false; // a held closure has nothing more to wait for, and no run has looked since
  let updates = 0, shownUpdate = 0;
  // The sessions whose closing report the store may have: those with a closing here when this outbox started, whatever its status
  // (one still waiting may have been sent before, and its answer lost), and those whose closing was handed to the transport since.
  const reportedSessions = new Set<string>();
  let startListRead: Promise<boolean> | undefined; // whether the closings at the last start() are in `reportedSessions`
  let detachPaymentSessions: (() => void) | undefined;

  function stuckState(): OutboxState['stuck'] {
    const stuck = [...clocks].filter(([, clock]) => (clock.pausedAt ?? now()) - clock.since >= stuckAfter);
    if (!stuck.length) return undefined;
    return { commandIds: stuck.map(([id]) => id), since: Math.min(...stuck.map(([, clock]) => clock.since)),
      firstFailedAt: Math.min(...stuck.map(([, clock]) => clock.firstFailedAt)),
      reason: stuck.reduce((latest, entry) => (entry[1].seq > latest[1].seq ? entry : latest))[1].reason,
      orders: stuck.map(([commandId, { since, firstFailedAt, reason }]) => ({ commandId, since, firstFailedAt, reason })) };
  }
  function serverFailed(commands: RegisterCommand[], reason: string, needsAdminId?: string) {
    const at = now();
    for (const { commandId } of commands) clocks.set(commandId, { ...(clocks.get(commandId) ?? { since: at, firstFailedAt: at }), seq: ++failureSeq,
      reason: needsAdminId === undefined || commandId === needsAdminId ? reason : 'status_409' });
  }

  /** The pending commands of one register's ledger that its rejections let through, in order. */
  function sendableOf(ledger: RegisterCommand[], abandoned: ReadonlySet<string>): RegisterCommand[] {
    const sendable: RegisterCommand[] = [];
    const refused: RegisterCommand[] = [];
    for (const command of ledger) {
      if (command.syncStatus === 'rejected') refused.push(command);
      else if (isHeldBack(isClosure(command), refused, abandoned)) break;
      else sendable.push(command);
    }
    return sendable;
  }
  /** Either full clock releases the closure even after a gap. Since both clocks start again with the app, an old report
   * can also go after the shorter wait on both together in one go. Check for a gap even before the first tick after waking.
   * Nothing is counted for a report already let go, so after 30 minutes of failed sends an old one is held again.
   * A time ahead or unreadable (NaN) is never old. */
  function waitIsOver({ commandId, createdAt }: RegisterCommand): boolean {
    const time = now();
    const { answered, standstill, inOneGo, at } = waited.get(commandId) ?? { answered: 0, standstill: 0, inOneGo: 0, at: time };
    const waitMs = options.closureWaitMs ?? CLOSURE_WAIT_MS;
    const standstillMs = options.closureStandstillMs ?? CLOSURE_WAIT_STANDSTILL_MS;
    const old = time - Date.parse(createdAt) >= standstillMs;
    return answered >= waitMs || standstill >= standstillMs || (old && time - at < CLOSURE_WAIT_MS && inOneGo >= waitMs);
  }
  /** Marks the session for good. The promise resolves once no batch that names it is under way. */
  function markReported(sessionId: string): Promise<void> | undefined {
    reportedSessions.add(sessionId);
    return paymentSessions?.reporting(sessionId);
  }
  /** Whether the till knows that the store has this session, or gets it before its closing report, and not the report yet. */
  async function canNameSession(sessionId: string): Promise<boolean> {
    if (!sessions || !await startListRead || reportedSessions.has(sessionId)) return false;
    const [[open], [session]] = await Promise.all([
      collection.storageInstance.findDocumentsById([`session.open:${sessionId}`], false),
      sessions.storageInstance.findDocumentsById([sessionId], false),
    ]);
    if (!open || open.syncStatus === 'rejected' || !session) return false;
    if (session.status === 'open' || session.status === 'counting') return true;
    return session.status === 'closed' && (await readFresh(collection, { selector: { registerId: session.register_id, type: 'register.closure.submit' } }))
      .some(({ payload }) => payload.sessionId === sessionId);
  }
  /** Reads the closings there are, once per start(), and only then lets the order outbox ask. A failed read leaves every answer "no". */
  function attachPaymentSessions() {
    if (!paymentSessions || detachPaymentSessions) return;
    let ended = false;
    let detach: (() => void) | undefined;
    detachPaymentSessions = () => { ended = true; detach?.(); };
    startListRead = readFresh(collection, { selector: { type: 'register.closure.submit' } }).then((closings) => {
      for (const { payload } of closings) if (typeof payload.sessionId === 'string') void markReported(payload.sessionId);
      if (!ended && sessions) detach = paymentSessions.attach(canNameSession);
      return true;
    }).catch(() => false);
  }
  /** The pending sales of other sessions, or of none, that hold a payment of this one and could still name it. A sale with a
   * `storeOrderId` goes as `order.update`, which never names another session, so the report does not wait for it. */
  async function visitingSales(orders: RxCollection<PosOrder>, sessionId: string): Promise<number> {
    if (!paymentSessions?.isDeclared() || !await canNameSession(sessionId)) return 0;
    return visitingOrders(sessionId, await readFresh(orders, { selector: { otherSessionTakenAt: { $gt: '' }, syncStatus: 'pending' },
      index: 'otherSessionTakenAt' })).filter((order) => order.storeOrderId === undefined && isHoldingSale(order)).length;
  }
  /** Reads whether sales hold back `closure`, the register's next one, and keeps `waiting` right. Until a read succeeds it counts as held. */
  async function heldForSales(registerId: string, closure: RegisterCommand | undefined): Promise<boolean> {
    const sessionId = closure?.payload.sessionId;
    if (!salesWait || !closure || typeof sessionId !== 'string' || waitIsOver(closure)) {
      waiting.delete(registerId);
      return false;
    }
    let entry = waiting.get(registerId);
    // Before the read, so a sale answered during it is noticed.
    if (entry?.commandId !== closure.commandId) waiting.set(registerId, entry = { commandId: closure.commandId, sessionId, sales: 0, at: now() });
    entry.sales = (await readFresh(salesWait.orders, { selector: { sessionId, syncStatus: 'pending' } })).filter(isHoldingSale).length
      + await visitingSales(salesWait.orders, sessionId);
    if (entry.sales) waiting.set(registerId, entry);
    else waiting.delete(registerId);
    return entry.sales > 0;
  }
  /** Whether this change may end the wait for a sale of another session that holds a payment of this one. */
  function leftVisiting(sessionId: string, order: PosOrder, deleted: boolean, previous: PosOrder | undefined): boolean {
    if (!paymentSessions?.isDeclared()) return false;
    return visitingOrders(sessionId, [order]).length ? deleted || !isHoldingSale(order)
      : previous !== undefined && visitingOrders(sessionId, [previous]).length > 0;
  }
  /** A throw sends nothing either, and must not end the ticker. */
  function switchedOff(): boolean {
    try { return options.isEnabled?.() === false; } catch { return true; }
  }
  /** Offline or signed out, neither the sales nor the report can go, so that time has its own, longer clock: else the report
   * would go at the sign-in, before its sales. Switched off, nothing is tried and neither clock runs. */
  function countWaits() {
    if (!waiting.size) return;
    const at = now();
    const failedAgo = at - (salesWait?.backendNotFound.networkFailedAt() ?? -Infinity); // below 0 after a clock change
    const offline = failedAgo >= 0 && failedAgo < CLOSURE_WAIT_OFFLINE_MS;
    const clock = offline || salesWait?.backendNotFound.signInNeeded() ? 'standstill' : 'answered';
    const off = switchedOff();
    for (const entry of waiting.values()) {
      if (!off) {
        const total = waited.get(entry.commandId) ?? { answered: 0, standstill: 0, inOneGo: 0, at };
        const elapsed = Math.min(Math.max(at - entry.at, 0), 2 * CLOSURE_WAIT_TICK_MS);
        if (at - total.at >= CLOSURE_WAIT_MS) total.inOneGo = 0;
        total[clock] += elapsed;
        total.inOneGo += elapsed;
        total.at = at;
        waited.set(entry.commandId, total);
      }
      entry.at = at;
    }
  }
  function armTicker() {
    if (!active || !waiting.size) { clearTimeout(ticker); ticker = undefined; }
    else ticker ??= setTimeout(() => { ticker = undefined; countWaits(); recheckWaits(); }, CLOSURE_WAIT_TICK_MS);
  }
  /** Reads the held closures again, and runs only when one of them may go. A failed read is left to a run, which retries it,
   * but not while a sign-in is wanted: each run would send what is before the closure again. */
  function recheckWaits() {
    const failed = () => { if (!state$.value.authRequired) released = true; };
    updateState().then((unread) => { if (unread.size) failed(); }, () => { armTicker(); failed(); })
      .then(() => released && active ? flushIfIdle() : undefined).catch(() => {});
  }
  /** Time while stopped is not waited. */
  function activate() {
    stopped = false;
    if (!active) waiting.clear();
    active = true;
  }

  /** Resolves to the registers whose orders could not be read, with the error: their closures count as held. */
  async function updateState(patch: Partial<OutboxState> = {}): Promise<Map<string, unknown>> {
    const update = ++updates;
    const rejectedRows = await readFresh(collection, { selector: { syncStatus: 'rejected' } });
    const abandoned = new Set(sessions && (clocks.size || rejectedRows.some((row) => row.error?.code === 'register_session_already_open'))
      ? (await readFresh(sessions, { selector: { status: 'abandoned' } })).map((session) => session.id) : []);
    const pending = await countFresh(collection, { syncStatus: 'pending' });
    const rejected = rejectedRows.filter((row) => !isNonBlocking(row, abandoned)).length;
    // Only commands in a register's sendable prefix (pending, before its first rejected command) keep a clock.
    const sendable = new Set<string>();
    const unread = new Map<string, unknown>();
    if (clocks.size || salesWait) {
      const rows = await readFresh(collection, { selector: { syncStatus: { $in: ['pending', 'rejected'] } }, sort: [{ seq: 'asc' }, { key: 'asc' }] });
      for (const id of waited.keys()) if (!rows.some((row) => row.commandId === id && row.syncStatus === 'pending')) waited.delete(id);
      for (const registerId of new Set([...rows.map((row) => row.registerId), ...waiting.keys()])) {
        let commands = sendableOf(rows.filter((row) => row.registerId === registerId), abandoned);
        const closure = commands.find(isClosure);
        const wasHeld = waiting.has(registerId);
        let held = true;
        try { held = await heldForSales(registerId, closure); } catch (error) { unread.set(registerId, error); }
        if (held) commands = commands.slice(0, commands.indexOf(closure!));
        else if (wasHeld && closure) released = true;
        for (const { commandId } of commands) sendable.add(commandId);
      }
    }
    for (const id of clocks.keys()) if (!sendable.has(id)) clocks.delete(id);
    armTicker();
    // An answered sale updates the state beside a run: a slower, older read must not put its counts back.
    const outdated = !!salesWait && update < shownUpdate;
    if (!outdated) shownUpdate = update;
    state$.next({ ...state$.value, ...patch, ...(outdated ? {} : { pending, rejected,
      ...(salesWait ? { closureWaitsForSales: [...waiting.values()].reduce((sum, { sales }) => sum + sales, 0) || undefined } : {}) }), stuck: stuckState() });
    return unread;
  }
  function scheduleRetry(reason: string, retryAfterMs = 0) {
    state$.next({ ...state$.value, lastRetryReason: reason, stuck: stuckState() });
    if (stopped) { stoppedDuringRun = true; return; }
    const delay = retryDelay(backoff, retryAfterMs, maxBackoff, random);
    backoff = Math.min(backoff * 2, maxBackoff);
    timer = setTimeout(() => { timer = undefined; flush().catch(() => {}); }, delay);
    state$.next({ ...state$.value, sending: false, nextAttemptAt: now() + delay });
  }

  /** Ends a run that has nothing left to send: orders that could not be read are read again after the usual backoff. */
  function endRun(unread: Map<string, unknown>) {
    if (unread.size) scheduleRetry('error: ' + safeErrorMessage([...unread.values()][0]));
  }

  async function run() {
    stoppedDuringRun = false;
    countWaits();
    while (!stopped) try {
      const unread = await updateState({ sending: true, nextAttemptAt: undefined });
      insertedDuringRun = false;
      released = false;
      if (options.isEnabled?.() === false) return endRun(unread);
      const pending = await readFresh(collection, { selector: { syncStatus: 'pending' } });
      const registerIds = [...new Set(pending.map((command) => command.registerId))].sort();
      const abandoned = new Set(sessions
        ? (await readFresh(sessions, { selector: { status: 'abandoned' } })).map((session) => session.id) : []);
      let sent = false;
      for (const registerId of registerIds) {
        const ledger = await readFresh(collection, {
          selector: { registerId, syncStatus: { $in: ['pending', 'rejected'] } },
          sort: [{ seq: 'asc' }, { key: 'asc' }],
        });
        const commands: RegisterCommand[] = [];
        const sendable = sendableOf(ledger, abandoned);
        const closure = sendable.find(isClosure);
        // Orders that could not be read hold this register's closure only; the next pass reads them again.
        let held = unread.has(registerId);
        if (salesWait && !held) try { held = await heldForSales(registerId, closure); } catch (error) { unread.set(registerId, error); held = true; }
        for (const command of sendable) {
          // A held closure ends the batch, and so does the closure after one that goes: its own sales are looked at next.
          if (salesWait && isClosure(command) && (held || command !== closure)) break;
          commands.push(command);
          if (command.type === 'register.session.open' || commands.length >= batchSize) break;
        }
        if (stopped) { stoppedDuringRun = true; return; }
        if (!commands.length) continue;
        const reports = commands.flatMap((command) => isClosure(command) && typeof command.payload.sessionId === 'string'
          ? [markReported(command.payload.sessionId)] : []);
        if (reports.length && paymentSessions?.isDeclared()) {
          // A sale under way with a payment of this session goes first: at the store the report must come after it.
          await Promise.all(reports);
          if (stopped) { stoppedDuringRun = true; return; }
        }
        sent = true;
        const batch: RegisterCommandEnvelope[] = commands.map((doc) => {
          const attempt = (attempts.get(doc.commandId) ?? 0) + 1;
          attempts.set(doc.commandId, attempt);
          return { id: doc.commandId, type: doc.type, version: doc.version, payload: doc.payload,
            createdAt: doc.createdAt, deviceId, attempt };
        });
        const outcome = await transport.send(batch);
        backendNotFound.record(outcome, now());
        const at = now();
        if (outcome.kind === 'retry' && outcome.reason === 'network') for (const clock of clocks.values()) clock.pausedAt ??= at;
        else for (const clock of clocks.values()) if (clock.pausedAt !== undefined) {
          clock.since += at - clock.pausedAt;
          clock.pausedAt = undefined;
        }
        if (outcome.kind === 'retry') {
          if (outcome.reason !== 'network') serverFailed(commands, outcome.reason, outcome.needsAdmin?.id);
          return scheduleRetry(outcome.reason, outcome.retryAfterMs);
        }
        if (outcome.kind === 'unauthorized') {
          if (stopped) return scheduleRetry('unauthorized');
          unauthorizedSinceAccepted++;
          if (unauthorizedSinceAccepted < 3) return scheduleRetry('unauthorized');
          state$.next({ ...state$.value, authRequired: true, lastRetryReason: 'unauthorized',
            sending: false, nextAttemptAt: undefined });
          return;
        }
        if (outcome.kind === 'refused') {
          unauthorizedSinceAccepted = 0;
          state$.next({ ...state$.value, refused: { status: outcome.status, reason: outcome.reason },
            authRequired: false, lastRetryReason: 'refused', sending: false, nextAttemptAt: undefined });
          return;
        }
        unauthorizedSinceAccepted = 0;
        state$.next({ ...state$.value, authRequired: false, refused: undefined });
        let progressed = false;
        for (const command of commands) {
          const result = outcome.results.find((entry) => entry.id === command.commandId);
          if (!result) continue;
          // Skip the query cache and ignore a command changed while its send was in flight.
          const [stored] = await collection.storageInstance.findDocumentsById([command.key], false);
          if (stored?.syncStatus !== 'pending' || stored.commandId !== command.commandId) continue;
          const current = await collection.findOne(command.key).exec();
          if (!current) continue;
          const error = result.error && { code: result.error.code, message: result.error.message,
            ...(result.error.data ? { data: result.error.data } : {}) };
          const normalized: CommandResult = result.status === 'duplicate' && error
            ? { id: result.id, status: 'rejected', error }
            : { ...result, ...(error ? { error } : {}) };
          try { await options.onResult?.(plainCommand(stored), normalized); }
          catch (cause) { registerCommandsLogger.warn('Failed to apply register command result', { commandId: command.commandId, error: safeErrorString(cause) }); }
          const updatedAt = new Date(now()).toISOString();
          await current.incrementalModify((row) => {
            if (row.syncStatus !== 'pending' || row.commandId !== command.commandId) return row;
            return Object.assign(row, normalized.status === 'rejected'
              ? { syncStatus: 'rejected', error: normalized.error, updatedAt }
              : { syncStatus: 'applied', ...(normalized.register ? { result: normalized.register } : {}), updatedAt });
          });
          attempts.delete(command.commandId);
          progressed = true;
          await updateState();
        }
        if (!progressed) {
          serverFailed(commands, 'no_progress');
          return scheduleRetry('no_progress');
        }
        backoff = initialBackoff;
        state$.next({ ...state$.value, lastRetryReason: undefined });
      }
      if (!sent) return endRun(unread);
    } catch (error) {
      scheduleRetry('error: ' + safeErrorMessage(error));
      return;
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
    activate();
    clearTimeout(timer);
    timer = undefined;
    running = Promise.resolve().then(run).finally(async () => {
      finishing = { requested: false };
      try { await updateState({ sending: false }); } catch { armTicker(); } // The run may have found a sale to wait for itself.
      running = undefined;
      const end = finishing;
      finishing = undefined;
      if (!stopped && (end.requested || (insertedDuringRun || released || stoppedDuringRun) && timer === undefined)) {
        end.next = flush();
        end.next.catch(() => {});
      }
    });
    // After `running` is set: this can call flush() before it returns, and that call must join this run.
    watchBackendMissing();
    return running;
  }
  updateState().catch(() => {});
  return {
    state$,
    flush,
    async requeue(commandIds) {
      const commands = (await readFresh(collection, { selector: { syncStatus: 'rejected',
        ...(commandIds ? { commandId: { $in: commandIds } } : {}) } }))
        .filter((row) => isRegisterRequeueable(row.error?.code));
      let count = 0;
      for (const command of commands) {
        let changed = false;
        await (await collection.findOne(command.key).exec())?.incrementalModify((row) => {
          changed = row.syncStatus === 'rejected' && row.commandId === command.commandId && isRegisterRequeueable(row.error?.code);
          if (!changed) return row;
          row.syncStatus = 'pending';
          delete row.error;
          row.updatedAt = new Date(now()).toISOString();
          return row;
        });
        // Without start() no subscription reports this change to a run that has already read its rows.
        if (changed) { count++; insertedDuringRun = true; }
      }
      // The rows are pending again, whatever this read does: the caller gets their count, and the run reads again.
      try {
        const unread = await updateState();
        if (unread.size) throw [...unread.values()][0];
      } catch (error) { if (!count) throw error; }
      if (count && !stopped) flush().catch(() => {});
      return count;
    },
    start() {
      // A run stopped on its way may end with no timer; this asks for one more.
      stoppedDuringRun ||= stopped;
      activate();
      watchBackendMissing();
      attachPaymentSessions();
      if (!subscription) subscription = collection.$.subscribe((event) => {
        if ((event.documentData?.syncStatus === 'pending' && (event.operation === 'INSERT' || event.operation === 'UPDATE')) ||
          (event.operation === 'UPDATE' && event.documentData?.syncStatus === 'rejected' && event.documentData.error?.code === REGISTER_COMMAND_DROPPED)) {
          insertedDuringRun = true;
          flushIfIdle().catch(() => {});
        }
      });
      if (sessions && !sessionsSubscription) sessionsSubscription = sessions.$.subscribe((event) => {
        if (event.documentData?.status === 'abandoned') {
          insertedDuringRun = true;
          flushIfIdle().catch(() => {});
        }
      });
      if (salesWait && !ordersSubscription) ordersSubscription = salesWait.orders.$.subscribe(({ operation, documentData, previousDocumentData }) => {
        // `previousDocumentData` too: an order can leave its session.
        if ([...waiting.values()].some(({ sessionId }) =>
          (documentData.sessionId === sessionId && (operation === 'DELETE' || !isHoldingSale(documentData))) ||
          (documentData.sessionId !== sessionId && previousDocumentData?.sessionId === sessionId) ||
          leftVisiting(sessionId, documentData, operation === 'DELETE', previousDocumentData))) recheckWaits();
      });
      if (!stopped) flush().catch(() => {});
    },
    stop() {
      if (active) countWaits();
      active = false; armTicker();
      detachPaymentSessions?.(); detachPaymentSessions = undefined;
      ordersSubscription?.unsubscribe(); ordersSubscription = undefined;
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      subscription?.unsubscribe();
      subscription = undefined;
      sessionsSubscription?.unsubscribe();
      sessionsSubscription = undefined;
      missingSubscription?.unsubscribe(); missingSubscription = undefined;
      state$.next({ ...state$.value, nextAttemptAt: undefined });
    },
  };
}
