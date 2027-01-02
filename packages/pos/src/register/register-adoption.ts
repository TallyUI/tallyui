import type { RegisterInfo, ServerCapabilities } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import { CLOSURE_HOLDING_REJECTIONS, isRegisterRequeueable, NON_BLOCKING_REJECTIONS, REGISTER_COMMAND_DROPPED } from '../outbox/register-outbox';
import { readFresh } from '../rxdb';
import type { PosOrder } from '../pos-order/types';
import type { PosRefundCollection } from '../refund/pos-refund';
import { uuidv7 } from '../pos-order/uuidv7';
import { countVariance, overThreshold } from './register-count.helpers';
import { adoptStoreCounters, renumberClosures, settleStoreRefunds, type RegisterHost } from './register-document';
import { registerCommandsLogger, type RegisterCommand, type RegisterCommandCollection } from './register-commands';
import type { Closure, RegisterSession } from './schemas';
import { visitingOrders } from './visiting-orders';
import { isKnownSessionStatus, RegisterSessionRequiredError, RegisterTakeOverError, type ClosureCollection,
  type RegisterSessionCollection } from './session-store';

const chains = new WeakMap<RegisterCommandCollection, Promise<void>>();
const figure = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined);
type Counted = { number: number; sales: number; refunds: number };
const counted = (number: unknown, sales: unknown, refunds: unknown): Counted | undefined => {
  const [n, s, r] = [figure(number), figure(sales), figure(refunds)];
  return n === undefined || s === undefined || r === undefined ? undefined : { number: n, sales: s, refunds: r };
};

function renumberReferences(breakdowns: Closure['breakdowns'], numbers: Map<string, number>) {
  // A stored row can lack breakdowns; it has no references, and must not stop the renumbering (#3292 item 10).
  if (breakdowns == null) return breakdowns;
  let result = breakdowns;
  for (const [group, key] of [[null, 'noted_late_refunds'], ['cards_to_check', 'carried'],
    ['late_card_payments', 'lines'], ['late_card_payments', 'unknown']] as const) {
    const section = (group ? result[group] : result) as Record<string, unknown> | null;
    const rows = section?.[key];
    if (!Array.isArray(rows)) continue;
    let changed = false;
    const updated = rows.map((item: unknown) => {
      if (!item || typeof item !== 'object' || !('session_id' in item) || typeof item.session_id !== 'string'
        || !('closure_number' in item)) return item;
      const number = numbers.get(item.session_id);
      if (number === undefined || number === item.closure_number) return item;
      changed = true;
      return { ...item, closure_number: number };
    });
    if (changed) result = group ? { ...result, [group]: { ...section, [key]: updated } } : { ...result, [key]: updated };
  }
  return result;
}

/**
 * The store takes a closure only as its last number plus one; it refuses any other `register_closure_number_invalid`
 * with its counters (ADR-068 d5). The register's first refused closure submit, past the outbox's non-blocking
 * refusals, is the one: when the store refused it for its number, every unsent closure of this register and store
 * (closed since, its submit missing, pending or refused for its number) is renumbered in one pass, in closed order,
 * consecutively from the store's counter, the truth, with totals chained from the store's, or, when it gives the number
 * alone (#3335), with the totals each was closed with. Only the refused closure spends its retry
 * (`number_retried`). The register document, the closure rows and the command rows are rewritten in that order, the
 * refused closure's last, and each changed command is requeued under a new command id (ADR-068 d6). Any other
 * refusal, a second refusal of a renumbered closure, or malformed counters writes nothing. A closure with no store_key
 * counts as this store's (#665).
 * References to renumbered closures in refund and card rows are updated across all closing reports on the till.
 */
async function renumberRefused(commands: RegisterCommandCollection, closures: ClosureCollection, host: RegisterHost,
  storeKey: string, registerId: string) {
  const [submits, local] = await Promise.all([
    readFresh(commands, { selector: { registerId, type: 'register.closure.submit' }, sort: [{ seq: 'asc' }, { key: 'asc' }] }),
    readFresh(closures, { selector: { register_id: registerId } }),
  ]);
  const refused = submits.find((submit) => submit.syncStatus === 'rejected' && !NON_BLOCKING_REJECTIONS.has(submit.error?.code ?? ''));
  const row = local.find(({ id, store_key }) => id === refused?.payload.closureId && (store_key ?? storeKey) === storeKey);
  if (refused?.error?.code !== 'register_closure_number_invalid' || !row) return;
  const sent = new Map(submits.map((submit) => [submit.payload.closureId, submit]));
  const unsent = (closure: Closure) => {
    const submit = sent.get(closure.id);
    return (closure.store_key ?? storeKey) === storeKey && closure.closed_at >= row.closed_at && (!submit || submit.syncStatus === 'pending'
      || (submit.syncStatus === 'rejected' && submit.error?.code === 'register_closure_number_invalid'));
  };
  let queued = local.filter(unsent).sort((a, b) => a.closed_at.localeCompare(b.closed_at) || a.id.localeCompare(b.id));
  const original = new Map(queued.map((closure) => [closure.id, closure]));
  if (!row.number_retried) {
    const store = (refused.error.data?.counters ?? {}) as Record<string, unknown>;
    const numbersOnly = store.perpetualSalesTotalMinor === undefined && store.perpetualRefundsTotalMinor === undefined;
    const base = numbersOnly ? counted(store.lastClosureNumber, 0, 0)
      : counted(store.lastClosureNumber, store.perpetualSalesTotalMinor, store.perpetualRefundsTotalMinor);
    if (!base) return;
    let { number, sales, refunds } = base;
    queued = queued.map((closure) => ({ ...closure, number: ++number, number_retried: closure.number_retried || closure.id === row.id,
      ...(numbersOnly ? {} : { perpetual_sales_total_minor: sales += closure.period_sales_total_minor,
        perpetual_refunds_total_minor: refunds += closure.period_refunds_total_minor }) }));
    const numbers = new Map(queued.map(({ id, number }) => [id, number]));
    queued = queued.map((closure) => ({ ...closure, breakdowns: renumberReferences(closure.breakdowns, numbers) }));
    await renumberClosures(host, storeKey, registerId, queued, numbersOnly);
    for (const other of await readFresh(closures, { selector: {} })) {
      if (original.has(other.id)) continue;
      const breakdowns = renumberReferences(other.breakdowns, numbers);
      if (breakdowns !== other.breakdowns) await (await closures.findOne(other.id).exec(true)).incrementalPatch({ breakdowns });
    }
  } else if (refused.payload.number === row.number) return;
  // The refused closure goes last, so a crash part way leaves it refused and unretried, or retried with a stale command.
  for (const closure of [...queued.filter(({ id }) => id !== row.id), ...queued.filter(({ id }) => id === row.id)]) {
    const { number, perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunds, number_retried } = closure;
    if (!row.number_retried) await (await closures.findOne(closure.id).exec(true)).incrementalPatch({ number,
      perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunds, number_retried,
      ...(closure.breakdowns !== original.get(closure.id)!.breakdowns ? { breakdowns: closure.breakdowns } : {}) });
    const submit = sent.get(closure.id);
    if (!submit || (submit.syncStatus === 'pending' && submit.payload.number === number
      && submit.payload.perpetualSalesTotalMinor === sales && submit.payload.perpetualRefundsTotalMinor === refunds)) continue;
    await (await commands.findOne(submit.key).exec())?.incrementalModify((doc) => {
      if (doc.commandId !== submit.commandId || doc.syncStatus !== submit.syncStatus) return doc;
      const { error: _refusal, ...rest } = doc;
      // openingFloat is v4 only (desk ruling, 2026-12-04): a row 6.10.0 queued below v4 with it is requeued without it. The same applies to countNote below v5, refundIds and heldPayments below v7, and leftOut and latePayments below v8.
      const { openingFloat, countNote, refundIds, heldPayments, leftOut, latePayments, ...others } = doc.payload;
      return { ...rest, commandId: uuidv7(), syncStatus: 'pending', updatedAt: new Date().toISOString(), payload: { ...others,
        ...(doc.version >= 4 && openingFloat !== undefined ? { openingFloat } : {}),
        ...(doc.version >= 5 && countNote !== undefined ? { countNote } : {}),
        ...(doc.version >= 7 && refundIds !== undefined ? { refundIds } : {}),
        ...(doc.version >= 7 && heldPayments !== undefined ? { heldPayments } : {}),
        ...(doc.version >= 8 && leftOut !== undefined ? { leftOut } : {}),
        ...(doc.version >= 8 && latePayments !== undefined ? { latePayments } : {}),
        number, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds } };
    });
  }
}

/**
 * Rule R: the anchor N is the newest applied closure answer for a closure row of this store (another store's answer
 * never anchors) whose `closure.number` is its counters' last number (a replayed older closure carries today's counters
 * with its old number, so it never anchors), and S the largest refunds figure read at N. Nothing is written when any
 * store figure is past N, while any closure of this store numbered above N exists, or when any closure submit of this
 * register is pending (it may be in flight) or refused with a refusal that can still reach the store (refused for its
 * number, held for its approval, or one the outbox resends); no row is rewritten.
 */
async function settleRefunds(answers: RegisterCommand[], commands: RegisterCommandCollection, closures: ClosureCollection,
  host: RegisterHost, storeKey: string, registerId: string) {
  const [submits, local] = await Promise.all([
    readFresh(commands, { selector: { registerId, type: 'register.closure.submit' } }),
    readFresh(closures, { selector: { register_id: registerId } }),
  ]);
  const own = new Set(local.filter(({ store_key }) => (store_key ?? storeKey) === storeKey).map(({ id }) => id));
  const store = answers.flatMap(({ type, syncStatus, result, payload }) => {
    const [number, refunds] = [figure(result?.counters?.lastClosureNumber), figure(result?.counters?.perpetualRefundsTotalMinor)];
    return syncStatus === 'applied' && number !== undefined && refunds !== undefined ? [{ number, refunds,
      anchor: type === 'register.closure.submit' && result?.closure?.number === number && own.has(payload.closureId as string) }] : [];
  });
  const n = Math.max(-1, ...store.filter(({ anchor }) => anchor).map(({ number }) => number));
  if (n < 0 || store.some(({ number }) => number > n)) return;
  const blocks = (code = '') => code === 'register_closure_number_invalid' || CLOSURE_HOLDING_REJECTIONS.has(code) || isRegisterRequeueable(code);
  if (local.some(({ number, store_key }) => (store_key ?? storeKey) === storeKey && number > n) || submits.some(({ syncStatus, error }) =>
    syncStatus === 'pending' || (syncStatus === 'rejected' && blocks(error?.code)))) return;
  await settleStoreRefunds(host, storeKey, registerId, { lastClosureNumber: n,
    perpetualRefundsTotalMinor: Math.max(...store.filter(({ number }) => number === n).map(({ refunds }) => refunds)) });
}
type SessionTarget = { commands: RegisterCommandCollection; sessions: RegisterSessionCollection; sessionId: string; now?: string };

/**
 * Applied resumes record the store session (`session.id`) in a missing server_session_id or one holding the row's own id; refused opens make open/counting sessions conflict.
 * Superseded rejections make open/counting sessions terminal; a conflict session leaves only by an applied open or abandon (ADR-078 decision 9); terminal/unknown states stay untouched.
 * Applied conflict opens restore the latest transition's counting state, otherwise open; pending rows do nothing.
 * Adoption finishes a half-done abandon only when the session's open row is neither pending nor applied (a take-over, #2494).
 * Given `host` and `storeKey`, applied rows also raise the register's counters to the store's (#651, `adoptStoreCounters`; refunds only from answers at the highest closure number among them),
 * and given `closures` too, a closure refused for its number is renumbered once and requeued (#655, `renumberRefused`).
 * Given `closures`, applied closure answers then set the register's perpetual refunds to the store's (`settleStoreRefunds`) when nothing of this till's is unsent.
 * Answers are walked in seq/key order; adoption is idempotent and safe to run at any time.
 */
export async function adoptRegisterResults({ commands, sessions, registerId, host, storeKey, closures }: {
  commands: RegisterCommandCollection; sessions: RegisterSessionCollection; registerId: string;
  host?: RegisterHost; storeKey?: string; closures?: ClosureCollection;
}): Promise<void> {
  const run = (chains.get(commands) ?? Promise.resolve()).then(async () => {
    const [answers, transitions, rows] = await Promise.all([
      readFresh(commands, { selector: { registerId, syncStatus: { $in: ['applied', 'rejected'] } }, sort: [{ seq: 'asc' }, { key: 'asc' }] }),
      readFresh(commands, { selector: { registerId, type: 'register.session.transition' }, sort: [{ seq: 'desc' }, { key: 'desc' }] }),
      readFresh(sessions, { selector: { register_id: registerId } }),
    ]);
    for (const session of rows) {
      if (session.status === 'conflict' && answers.some((answer) => answer.payload.sessionId === session.id
        && answer.syncStatus === 'rejected' && answer.error?.code === 'register_session_abandoned')) {
        const open = await commands.findOne(`session.open:${session.id}`).exec();
        // #2494: mirror abandonSession's REGISTER_TAKEOVER_PENDING check and preserve an already applied take-over.
        if (open?.syncStatus !== 'pending' && open?.syncStatus !== 'applied') {
          await finishAbandon({ commands, sessions, sessionId: session.id });
          continue;
        }
      }
      const latest = transitions.find(({ payload }) => payload.sessionId === session.id);
      const modify = (doc: RegisterSession): RegisterSession => {
        let next = doc;
        for (const answer of answers) {
          if (!isKnownSessionStatus(next.status) || next.status === 'closed' || next.status === 'superseded' || next.status === 'abandoned') break;
          if (answer.payload.sessionId !== doc.id) continue;
          if (answer.syncStatus === 'rejected') {
            if (answer.error?.code === 'register_session_superseded'
              && (next.status === 'open' || next.status === 'counting')) next = { ...next, status: 'superseded' };
            else if (answer.type === 'register.session.open' && answer.error?.code === 'register_session_already_open'
              && (next.status === 'open' || next.status === 'counting')) next = { ...next, status: 'conflict' };
          } else if (answer.type === 'register.session.open') {
            // ADR-078 decision 2: on a resume `session.id` is the store session; `resumed.fromSessionId` is this till's own id (an alias).
            const storeSession = answer.result?.resumed ? answer.result.session?.id : undefined;
            if (typeof storeSession === 'string' && storeSession !== doc.id
              && (next.server_session_id == null || next.server_session_id === doc.id)) next = { ...next, server_session_id: storeSession };
            if (next.status === 'conflict') next = { ...next, status: latest?.payload.status === 'counting' ? 'counting' : 'open' };
          }
        }
        return next;
      };
      if (modify(session) === session) continue;
      const row = await sessions.findOne(session.id).exec();
      if (row) await row.incrementalModify(modify);
    }
    const counters = answers.filter((answer) => answer.syncStatus === 'applied' && answer.result?.counters).map((answer) => answer.result?.counters);
    // Refunds are raised only from the newest closure number's answers: an older one may echo the till's inflated figure.
    const top = Math.max(-1, ...counters.map((entry) => figure(entry?.lastClosureNumber) ?? -1));
    const raising = counters.map((entry) => {
      if (!entry || figure(entry.lastClosureNumber) === top) return entry;
      const { perpetualRefundsTotalMinor: _older, ...rest } = entry;
      return rest;
    });
    if (host && storeKey && counters.length) await adoptStoreCounters(host, storeKey, registerId, raising);
    if (host && storeKey && closures) await settleRefunds(answers, commands, closures, host, storeKey, registerId);
    if (host && storeKey && closures) await renumberRefused(commands, closures, host, storeKey, registerId);
  }).catch((error: unknown) => {
    registerCommandsLogger.error('Register result adoption failed', { context: { registerId, error: String(error) } });
  });
  chains.set(commands, run.then(() => undefined, () => undefined));
  return run;
}

// Every other status, one from a later build included, can still sell.
const OVER = ['closed', 'superseded', 'abandoned'];

/**
 * Raises a register's counters to the store's running totals, for a row `listRegisters` gave without them (#3335): `read`
 * is the connector's `registerTotals`, asked only for such a row. Nothing is written when it fails or gives none, nor when
 * a session that was live when it was asked, or has been since, has an order, a payment on an order sold elsewhere, or a refund by the time it answers. A host may
 * leave it running; the till sells meanwhile.
 */
export async function adoptStoreTotals({ host, storeKey, row, read, sessions, orders, refunds }: {
  host: RegisterHost; storeKey: string; row: RegisterInfo; read: () => Promise<RegisterInfo['counters'] | undefined>;
  sessions: RegisterSessionCollection; orders: RxCollection<PosOrder>;
  /** `pos_refunds`; leave it out when the app takes no refunds. */
  refunds?: PosRefundCollection;
}): Promise<void> {
  if (row.currencyMismatch || !row.counters || row.counters.perpetualSalesTotalMinor !== undefined) return;
  const over = new Set((await readFresh(sessions, { selector: { register_id: row.id, status: { $in: OVER } } })).map(({ id }) => id));
  let counters: RegisterInfo['counters'];
  try { counters = await read(); } catch { return; }
  if (!counters) return;
  const live = { $in: (await readFresh(sessions, { selector: { register_id: row.id } })).map(({ id }) => id).filter((id) => !over.has(id)) };
  if (live.$in.length) {
    if ((await readFresh(orders, { selector: { sessionId: live }, limit: 1 })).length) return;
    const marked = await readFresh(orders, { selector: { otherSessionTakenAt: { $gt: '' } }, index: 'otherSessionTakenAt' });
    if (live.$in.some((id) => visitingOrders(id, marked).length)) return;
    if (refunds && (await readFresh(refunds, { selector: { $or: [{ sessionId: live }, { appliedSessionId: live }] }, limit: 1 })).length) return;
  }
  await adoptStoreCounters(host, storeKey, row.id, [counters]);
}

export async function takeOverSession({ commands, sessions, sessionId, now, registerContract, registerTakeOver }: SessionTarget & {
  /** The store's register contract (`capabilities.register`); take over needs 2, and a missing value counts as below 2; 3 sends the take-over as version 3 (#1105). */
  registerContract?: number;
  /** `capabilities.registerTakeOver`: false refuses the take-over at any contract. */
  registerTakeOver?: false;
}): Promise<void> {
  if ((registerContract ?? 0) < 2 || registerTakeOver === false) throw new RegisterTakeOverError('REGISTER_TAKEOVER_UNSUPPORTED');
  const run = (chains.get(commands) ?? Promise.resolve()).then(async () => {
    const [session] = await readFresh(sessions, { selector: { id: sessionId } });
    const row = await commands.findOne(`session.open:${sessionId}`).exec();
    if (session?.status !== 'conflict' || !row) throw new RegisterSessionRequiredError();
    // #2494, ADR-078 decision 9: a half-done abandon is finished, never taken over.
    if (row.syncStatus === 'rejected') {
      const rejected = await readFresh(commands, { selector: { 'payload.sessionId': sessionId, syncStatus: 'rejected' } });
      if (rejected.some((command) => command.error?.code === 'register_session_abandoned')) {
        await finishAbandon({ commands, sessions, sessionId, now });
        throw new RegisterSessionRequiredError();
      }
    }
    await row.incrementalModify((doc) => {
      if (doc.syncStatus !== 'rejected' || doc.error?.code !== 'register_session_already_open'
        || typeof doc.error.data?.sessionId !== 'string') throw new RegisterSessionRequiredError();
      const { error, ...rest } = doc;
      return { ...rest, commandId: uuidv7(), version: (registerContract ?? 0) >= 3 ? 3 : 2, syncStatus: 'pending',
        payload: { ...doc.payload, supersedes: error.data!.sessionId }, updatedAt: now ?? new Date().toISOString() };
    });
  });
  chains.set(commands, run.then(() => undefined, () => undefined));
  return run;
}

async function finishAbandon({ commands, sessions, sessionId, now }: SessionTarget) {
  const rows = await readFresh(commands, { selector: { 'payload.sessionId': sessionId, syncStatus: 'pending' } });
  for (const row of rows) {
    await (await commands.findOne(row.key).exec(true)).incrementalModify((doc) => doc.syncStatus !== 'pending' ? doc : ({
      ...doc, syncStatus: 'rejected', error: { code: 'register_session_abandoned', message: 'The cashier chose another register.' },
      updatedAt: now ?? new Date().toISOString(),
    }));
  }
  await (await sessions.findOne(sessionId).exec(true)).incrementalModify((doc) => doc.status === 'conflict' ? { ...doc, status: 'abandoned' } : doc);
}

export async function abandonSession(input: SessionTarget): Promise<void> {
  const { commands, sessions, sessionId } = input;
  const run = (chains.get(commands) ?? Promise.resolve()).then(async () => {
    const [session] = await readFresh(sessions, { selector: { id: sessionId } });
    if (session?.status === 'abandoned') return;
    if (session?.status !== 'conflict') throw new RegisterSessionRequiredError();
    const [open] = await readFresh(commands, { selector: { key: `session.open:${sessionId}` } });
    if (open?.syncStatus === 'pending') throw new RegisterTakeOverError('REGISTER_TAKEOVER_PENDING');
    await finishAbandon(input);
  });
  chains.set(commands, run.then(() => undefined, () => undefined));
  return run;
}

export type RegisterDropRefusal = 'not_found' | 'not_rejected' | 'final' | 'conflict_open';
/**
 * Gives up on register commands the store refused and will not take (#2510).
 *
 * INPUT CONTRACT: the host records the drop at the store FIRST, then calls this with the ids of that record from the
 * store's 2xx answer (`storeRecordIds`). This function never calls the store and never records the drop itself; it is
 * the local half that follows the store's record, never "drop first, record later". It throws a TypeError when
 * `storeRecordIds` is empty.
 *
 * Only rejected commands are dropped: a pending one may already be in flight (#2517). Refused, by commandId:
 * `not_found` (no row with that commandId), `not_rejected` (pending or applied), `final` (its code is already
 * non-blocking: superseded, abandoned or dropped), `conflict_open` (the `register.session.open` of a session in
 * `conflict`, or an open the store refused as already open while its session is still `open` or `counting`
 * because adoption has not run yet).
 *
 * A dropped row stays `rejected` with code `register_command_dropped`; its earlier error is kept in `error.data.previous`
 * and the store's record ids in `error.data.storeRecordIds`. Reconcile does not re-append it (its key stays), the
 * outbox no longer counts it, does not block on it and never resends it, and wakes to send what it held back.
 * Runs on the same chain as adoption, take-over and abandon. Resolves to the ids actually dropped and the refusals.
 */
export async function dropRegisterCommands({ commands, sessions, commandIds, storeRecordIds, now }: {
  commands: RegisterCommandCollection; sessions: RegisterSessionCollection; commandIds: string[]; storeRecordIds: string[]; now?: string;
}): Promise<{ dropped: string[]; refused: { commandId: string; reason: RegisterDropRefusal }[] }> {
  if (!storeRecordIds.length) throw new TypeError('dropRegisterCommands needs the store record ids of the drop (#2510)');
  const run = (chains.get(commands) ?? Promise.resolve()).then(async () => {
    const dropped: string[] = [], refused: { commandId: string; reason: RegisterDropRefusal }[] = [];
    for (const commandId of new Set(commandIds)) {
      const [row] = await readFresh(commands, { selector: { commandId } });
      if (!row) refused.push({ commandId, reason: 'not_found' });
      else if (row.syncStatus !== 'rejected') refused.push({ commandId, reason: 'not_rejected' });
      else if (NON_BLOCKING_REJECTIONS.has(row.error?.code ?? '')) refused.push({ commandId, reason: 'final' });
      else {
        if (row.type === 'register.session.open') {
          const [session] = await readFresh(sessions, { selector: { id: row.payload.sessionId as string } });
          if (session?.status === 'conflict' || (row.error?.code === 'register_session_already_open'
            && (session?.status === 'open' || session?.status === 'counting'))) {
            refused.push({ commandId, reason: 'conflict_open' });
            continue;
          }
        }
        let changed = false;
        await (await commands.findOne(row.key).exec(true)).incrementalModify((doc) => {
          changed = doc.commandId === commandId && doc.syncStatus === 'rejected' && !NON_BLOCKING_REJECTIONS.has(doc.error?.code ?? '');
          if (!changed) return doc;
          return { ...doc, updatedAt: now ?? new Date().toISOString(), error: { code: REGISTER_COMMAND_DROPPED, message: 'The host dropped this command.',
            data: { storeRecordIds: [...storeRecordIds], previous: { code: doc.error?.code, message: doc.error?.message } } } };
        });
        if (changed) dropped.push(commandId);
        else refused.push({ commandId, reason: 'not_rejected' });
      }
    }
    return { dropped, refused };
  });
  chains.set(commands, run.then(() => undefined, () => undefined));
  return run;
}

export type RegisterDropRiskKind = 'unknown_session' | 'expected_cash' | 'session_state' | 'closure_order';
/**
 * Read-only (#2510): what dropping these commands would affect, for the host to show before its approval. Writes
 * nothing, refuses nothing and does not decide; dropRegisterCommands does not cascade to the dependants listed here.
 */
export async function previewRegisterDrop({ commands, commandIds }: {
  commands: RegisterCommandCollection; commandIds: string[];
}): Promise<{ risks: { commandId: string; kind: RegisterDropRiskKind; dependants: string[] }[] }> {
  const risks: { commandId: string; kind: RegisterDropRiskKind; dependants: string[] }[] = [];
  for (const commandId of commandIds) {
    const [row] = await readFresh(commands, { selector: { commandId } });
    if (!row) continue;
    const { type, registerId, payload, seq } = row;
    if (type === 'register.session.transition' || type === 'register.closure.submit') risks.push({ commandId, kind: 'session_state', dependants: [] });
    if (type === 'register.movement.void') risks.push({ commandId, kind: 'expected_cash', dependants: [] });
    if (type !== 'register.session.open' && type !== 'register.movement.record' && type !== 'register.closure.submit') continue;
    const selector = type === 'register.session.open' ? { registerId, 'payload.sessionId': payload.sessionId }
      : type === 'register.movement.record' ? { type: 'register.movement.void' as const, 'payload.voids': payload.movementId }
      : { registerId, type, seq: { $gt: seq } };
    const rows = await readFresh(commands, { selector: { ...selector, syncStatus: { $ne: 'applied' }, commandId: { $ne: commandId } }, sort: [{ seq: 'asc' }] });
    risks.push({ commandId, kind: type === 'register.session.open' ? 'unknown_session' : type === 'register.movement.record' ? 'expected_cash' : 'closure_order',
      dependants: rows.map((dep) => dep.commandId) });
  }
  return { risks };
}

/**
 * ADR-082 d4: the store holds this session, so the app's approval route can be used for it. Its open row is applied (a
 * resumed open and an error-free duplicate are recorded applied), and it is not conflict, superseded or abandoned. A
 * closed session still counts: the route accepts it.
 */
export function isLiveAtStore(session: Pick<RegisterSession, 'id' | 'status'> | null | undefined,
  openRow: Pick<RegisterCommand, 'key' | 'syncStatus'> | null | undefined): boolean {
  return !!session && openRow?.key === `session.open:${session.id}` && openRow.syncStatus === 'applied'
    && session.status !== 'conflict' && session.status !== 'superseded' && session.status !== 'abandoned';
}

/** `verified` once the store has applied a version 3 closure carrying a proof; `not_required` for a close the store does not check. */
export type ClosureApprovalStatus = 'verified' | 'unverified' | 'not_required';

/**
 * ADR-082 d9, derived from the closure's `register.closure.submit` row; nothing is stored. A verified approval is
 * needed at register contract 3 with the store's `registerApproval`, over its threshold on cash (the store's rule).
 * Until the store applies a version 3 row with a proof, a recorded approver is `unverified`: no row yet, pending,
 * refused, or a version 1 row the store recorded without checking.
 */
export function closureApprovalStatus(closure: Pick<Closure, 'counted' | 'till_expected'>,
  row: Pick<RegisterCommand, 'syncStatus' | 'version' | 'payload'> | null | undefined,
  capabilities: Pick<ServerCapabilities, 'register' | 'registerApproval'> | undefined): ClosureApprovalStatus {
  const threshold = capabilities?.registerApproval?.thresholdMinor;
  if ((capabilities?.register ?? 0) < 3 || threshold == null
    || !overThreshold(countVariance(closure.counted.cash ?? 0, closure.till_expected.cash ?? 0), threshold)) return 'not_required';
  return row?.syncStatus === 'applied' && row.version >= 3 && typeof row.payload.approval === 'string' && row.payload.approval
    ? 'verified' : 'unverified';
}

/** `reapproveClosure` refused. Its message can be shown to a cashier as it is. */
export class RegisterReapproveError extends Error {
  constructor(readonly code: 'REGISTER_REAPPROVE_UNSUPPORTED' | 'REGISTER_REAPPROVE_NOT_REFUSED' | 'REGISTER_REAPPROVE_PROOF_MISSING') {
    super(code === 'REGISTER_REAPPROVE_UNSUPPORTED' ? 'This store cannot check a manager approval.'
      : code === 'REGISTER_REAPPROVE_NOT_REFUSED' ? 'This closure is not waiting for a manager approval.'
        : 'Manager approval needed. Ask a manager to approve.');
    this.name = 'RegisterReapproveError';
  }
}

/**
 * ADR-082 d7: requeues a closure the store refused with either approval code, in its ledger place (the same key and
 * `seq`), with a new command id (the store replays a stored refusal for the old one), version 8, 7, 5 or 4 when both the row and contract support it (otherwise 3), the new proof and
 * approver, keeping refundIds and heldPayments from version 7 and leftOut and latePayments from version 8. The local closure, its Z and the session are not rewritten.
 */
export async function reapproveClosure({ commands, closureId, approval, approvedBy, registerContract, now }: {
  commands: RegisterCommandCollection; closureId: string; approval: string; approvedBy: string; registerContract?: number; now?: string;
}): Promise<void> {
  if ((registerContract ?? 0) < 3) throw new RegisterReapproveError('REGISTER_REAPPROVE_UNSUPPORTED');
  if (typeof approval !== 'string' || !approval || typeof approvedBy !== 'string' || !approvedBy) {
    throw new RegisterReapproveError('REGISTER_REAPPROVE_PROOF_MISSING');
  }
  const run = (chains.get(commands) ?? Promise.resolve()).then(async () => {
    const row = await commands.findOne(`closure.submit:${closureId}`).exec();
    if (!row) throw new RegisterReapproveError('REGISTER_REAPPROVE_NOT_REFUSED');
    await row.incrementalModify((doc) => {
      if (doc.syncStatus !== 'rejected' || !CLOSURE_HOLDING_REJECTIONS.has(doc.error?.code ?? '')) throw new RegisterReapproveError('REGISTER_REAPPROVE_NOT_REFUSED');
      const { error: _refusal, ...rest } = doc;
      const supported = Math.min(registerContract ?? 0, doc.version);
      const version = supported >= 8 ? 8 : supported >= 7 ? 7 : supported >= 5 ? 5 : supported >= 4 ? 4 : 3;
      const { openingFloat, countNote, refundIds, heldPayments, leftOut, latePayments, approval: _old, ...others } = doc.payload;
      return { ...rest, commandId: uuidv7(), version, syncStatus: 'pending',
        payload: { ...others, ...(version >= 4 && openingFloat !== undefined ? { openingFloat } : {}),
          ...(version >= 5 && countNote !== undefined ? { countNote } : {}),
          ...(version >= 7 && refundIds !== undefined ? { refundIds } : {}),
          ...(version >= 7 && heldPayments !== undefined ? { heldPayments } : {}),
          ...(version >= 8 && leftOut !== undefined ? { leftOut } : {}),
          ...(version >= 8 && latePayments !== undefined ? { latePayments } : {}), approval, approvedBy }, updatedAt: now ?? new Date().toISOString() };
    });
  });
  chains.set(commands, run.then(() => undefined, () => undefined));
  return run;
}
