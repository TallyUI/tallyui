import type { RxCollection, RxError, RxJsonSchema } from 'rxdb';
import { countNoteOf } from '@tallyui/core';
import type {
  CommandError, RegisterCommandType, RegisterCommandResult, RegisterSessionOpenPayload, RegisterSessionTransitionPayload,
  RegisterMovementRecordPayload, RegisterMovementVoidPayload, RegisterClosureSubmitPayload,
} from '@tallyui/core';
import { createLogger } from '../logging';
import { uuidv7 } from '../pos-order/uuidv7';
import { readFresh } from '../rxdb';
import { closureFigures } from './closure-figures';
import { markCommandsSince, type RegisterHost } from './register-document';
import type { CashMovement, Closure, RegisterSession } from './schemas';
import type { CashMovementCollection, ClosureCollection, RegisterSessionCollection } from './session-store';

export const registerCommandsLogger = createLogger('register-commands');

export interface RegisterCommand {
  key: string; registerId: string; seq: number; commandId: string; type: RegisterCommandType; version: number;
  payload: Record<string, unknown>; createdAt: string; syncStatus: 'pending' | 'applied' | 'rejected';
  error?: CommandError; result?: RegisterCommandResult; updatedAt: string;
}
export type RegisterCommandCollection = RxCollection<RegisterCommand>;

export const registerCommandSchema: RxJsonSchema<RegisterCommand> = {
  title: 'Register commands', version: 0, primaryKey: 'key', type: 'object', additionalProperties: false,
  properties: {
    key: { type: 'string', maxLength: 100 }, registerId: { type: 'string', maxLength: 36 },
    seq: { type: 'integer', minimum: 0, maximum: 1e15, multipleOf: 1 },
    commandId: { type: 'string' }, type: { type: 'string' }, version: { type: 'integer' },
    payload: { type: 'object', additionalProperties: true },
    createdAt: { type: 'string' }, updatedAt: { type: 'string' },
    syncStatus: { type: 'string', enum: ['pending', 'applied', 'rejected'], maxLength: 10 },
    error: { type: 'object', properties: {
      code: { type: 'string' }, message: { type: 'string' }, data: { type: 'object', additionalProperties: true },
    }, required: ['code', 'message'], additionalProperties: false },
    result: { type: 'object', additionalProperties: true },
  },
  required: ['key', 'registerId', 'seq', 'commandId', 'type', 'version', 'payload', 'createdAt', 'syncStatus', 'updatedAt'],
  indexes: [['registerId', 'seq'], ['syncStatus', 'registerId', 'seq']],
};
export const registerCommandCollection = () => ({ schema: registerCommandSchema });

type BuiltCommand = Pick<RegisterCommand, 'key' | 'type' | 'payload'> & { version: 1 | 2 | 3 | 4 | 5 | 7 | 8 };

/** ADR-078: 1 to 64 characters after trim. */
export function deviceNameOf(name: string | null | undefined): string | undefined {
  let trimmed = name?.trim();
  if (trimmed && trimmed.length > 64) {
    const last = trimmed.charCodeAt(63);
    trimmed = trimmed.slice(0, last >= 0xd800 && last <= 0xdbff ? 63 : 64).trimEnd();
  }
  return trimmed || undefined;
}

/** The options make a v2 open, or version 3 at register contract 3 (#1105); the payload is v2's. */
export function sessionOpenCommand(s: RegisterSession, v2?: { deviceName?: string | null; registerContract?: number }): BuiltCommand {
  const deviceName = deviceNameOf(v2?.deviceName);
  return { key: `session.open:${s.id}`, type: 'register.session.open', version: v2 ? ((v2.registerContract ?? 0) >= 3 ? 3 : 2) : 1, payload: {
    sessionId: s.id, registerId: s.register_id, openedAt: s.opened_at_gmt, countedFloatMinor: s.counted_float_minor,
    ...(s.store_key == null ? {} : { storeKey: s.store_key }),
    ...(s.business_day == null ? {} : { businessDay: s.business_day }),
    ...(s.opened_by == null ? {} : { openedBy: s.opened_by }),
    ...(s.expected_float_minor == null ? {} : { expectedFloatMinor: s.expected_float_minor }),
    ...(s.opening_variance_minor == null ? {} : { openingVarianceMinor: s.opening_variance_minor }),
    ...(deviceName === undefined ? {} : { deviceName }),
  } satisfies RegisterSessionOpenPayload };
}

export function sessionTransitionCommand(s: RegisterSession & { status: RegisterSessionTransitionPayload['status']; status_at: string }): BuiltCommand {
  return { key: `session.transition:${s.id}:${s.status}:${s.status_at}`, type: 'register.session.transition', version: 1, payload: {
    sessionId: s.id, status: s.status, at: s.status_at,
    ...(s.status !== 'closed' || s.counted == null ? {} : { counted: s.counted }),
    ...(s.status !== 'closed' || s.closed_by == null ? {} : { closedBy: s.closed_by }),
    ...(s.status !== 'closed' || s.approved_by == null ? {} : { approvedBy: s.approved_by }),
  } satisfies RegisterSessionTransitionPayload };
}

export function movementCommand(m: CashMovement): BuiltCommand {
  const common = { movementId: m.id, sessionId: m.session_id, createdAt: m.created_at_gmt,
    ...(m.created_by == null ? {} : { createdBy: m.created_by }) };
  return m.type === 'void'
    ? { key: `movement.void:${m.id}`, type: 'register.movement.void', version: 1,
        payload: { ...common, voids: m.voids! } satisfies RegisterMovementVoidPayload }
    : { key: `movement.record:${m.id}`, type: 'register.movement.record', version: 1,
        payload: { ...common, type: m.type, amountMinor: m.amountMinor, reason: m.reason } satisfies RegisterMovementRecordPayload };
}

export function sendableRefundIds(ids: unknown): string[] | undefined {
  if (!Array.isArray(ids)) return undefined;
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.length > 64 || id.includes('\0')) return undefined;
  }
  return ids;
}

/** A partial list would tell the store that the missing payments do not count. */
export function sendableHeldPayments(rows: unknown): RegisterClosureSubmitPayload['heldPayments'] {
  if (!Array.isArray(rows)) return undefined;
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
    const { clientPaymentId, method, amountMinor } = row;
    if (typeof clientPaymentId !== 'string' || !clientPaymentId || clientPaymentId.length > 64 || clientPaymentId.includes('\0')
      || ids.has(clientPaymentId) || typeof method !== 'string' || !method || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return undefined;
    ids.add(clientPaymentId);
  }
  return rows;
}

function sendableLeftOut(value: unknown): RegisterClosureSubmitPayload['leftOut'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const orderIds = sendableRefundIds('order_ids' in value ? value.order_ids : undefined);
  const paymentIds = sendableRefundIds('payment_ids' in value ? value.payment_ids : undefined);
  if (!orderIds || !paymentIds || new Set(orderIds).size !== orderIds.length || new Set(paymentIds).size !== paymentIds.length) return undefined;
  return { orderIds, paymentIds };
}

function sendableLatePayments(leftOut: unknown, late: unknown): RegisterClosureSubmitPayload['latePayments'] {
  if (!leftOut || typeof leftOut !== 'object' || Array.isArray(leftOut)) return undefined;
  if (late === undefined) return [];
  if (!late || typeof late !== 'object' || !('lines' in late) || !Array.isArray(late.lines)) return undefined;
  const ids = new Set<string>();
  const result: NonNullable<RegisterClosureSubmitPayload['latePayments']> = [];
  for (const line of late.lines) {
    if (!line || (Object.getPrototypeOf(line) !== Object.prototype && Object.getPrototypeOf(line) !== null)) return undefined;
    const { order_id: clientOrderId, payment_id: clientPaymentId, session_id: sessionId, state, amount_minor: amountMinor,
      sale_count: saleCount, tax_rates } = line;
    if (!sendableRefundIds([clientOrderId, clientPaymentId, sessionId]) || ids.has(clientPaymentId)
      || (state !== 'captured' && state !== 'failed') || !Number.isSafeInteger(amountMinor)) return undefined;
    ids.add(clientPaymentId);
    const row = { clientOrderId, clientPaymentId, sessionId, state, amountMinor };
    if (saleCount === undefined && tax_rates === undefined) {
      if (amountMinor === 0) return undefined;
      result.push(row);
      continue;
    }
    if ((saleCount !== 1 && saleCount !== -1) || !Array.isArray(tax_rates)) return undefined;
    const taxRates = [];
    for (const tax of tax_rates) {
      if (!tax || (Object.getPrototypeOf(tax) !== Object.prototype && Object.getPrototypeOf(tax) !== null)) return undefined;
      const { rate_ppm: ratePpm, code, net_minor: netMinor, tax_minor: taxMinor } = tax;
      if (!Number.isSafeInteger(ratePpm) || ratePpm < 0 || !Number.isSafeInteger(netMinor) || !Number.isSafeInteger(taxMinor)
        || (code !== undefined && (typeof code !== 'string' || !code || code.includes('\0')))) return undefined;
      taxRates.push({ ratePpm, ...(code === undefined ? {} : { code }), netMinor, taxMinor });
    }
    result.push({ ...row, saleCount, taxRates });
  }
  return result;
}

/** ADR-082 d1: version 3 with the store's opaque approval at register contract 3; version 4 adds the opening float at contract 4 (desk ruling, 2026-12-04); version 5 adds the count note at contract 5 (#1218); version 7 adds refundIds and heldPayments at contract 7; version 8 adds leftOut and latePayments at contract 8; below 3 or unknown, version 1 and the 6.9.0 bytes. */
export function closureCommand(c: Closure, v3: { registerContract?: number; approval?: string | null } = {}): BuiltCommand {
  const contract = v3.registerContract ?? 0;
  const at3 = contract >= 3;
  const at4 = contract >= 4;
  const at5 = contract >= 5;
  const at7 = contract >= 7;
  const at8 = contract >= 8;
  const { refund_ids } = c.breakdowns;
  const late_refunds = 'late_refunds' in c.breakdowns ? c.breakdowns.late_refunds : [];
  const refundIds = at7 && Array.isArray(refund_ids) && Array.isArray(late_refunds)
    ? sendableRefundIds([...refund_ids, ...late_refunds.map(row => row?.refund_id)]) : undefined;
  const heldPayments = at7 ? sendableHeldPayments(c.breakdowns.held_payments) : undefined;
  const leftOut = at8 ? sendableLeftOut(c.breakdowns.left_out) : undefined;
  const latePayments = at8 ? sendableLatePayments(c.breakdowns.left_out, c.breakdowns.late_card_payments) : undefined;
  const countNote = at5 ? countNoteOf(c.breakdowns.variance_note) : undefined;
  const { countedMinor, expectedMinor, varianceMinor } = closureFigures(c).openingFloat;
  // The float is informational: omit figures the store would refuse rather than block the closure.
  const sendable = countedMinor !== undefined && Number.isSafeInteger(countedMinor) && countedMinor >= 0
    && (expectedMinor === undefined || (Number.isSafeInteger(expectedMinor) && expectedMinor >= 0))
    && (varianceMinor === undefined || Number.isSafeInteger(varianceMinor));
  return { key: `closure.submit:${c.id}`, type: 'register.closure.submit', version: at8 ? 8 : at7 ? 7 : at5 ? 5 : at4 ? 4 : at3 ? 3 : 1, payload: {
    closureId: c.id, sessionId: c.session_id, registerId: c.register_id, number: c.number,
    openedAt: c.opened_at, closedAt: c.closed_at,
    ...(c.business_day == null ? {} : { businessDay: c.business_day }),
    ...(c.closed_by == null ? {} : { closedBy: c.closed_by }),
    ...(typeof c.breakdowns.approved_by === 'string' && c.breakdowns.approved_by ? { approvedBy: c.breakdowns.approved_by } : {}),
    tillExpected: c.till_expected, counted: c.counted,
    periodSalesTotalMinor: c.period_sales_total_minor, periodRefundsTotalMinor: c.period_refunds_total_minor,
    perpetualSalesTotalMinor: c.perpetual_sales_total_minor, perpetualRefundsTotalMinor: c.perpetual_refunds_total_minor,
    unsyncedCount: c.unsynced_count, unsyncedTotalMinor: c.unsynced_total_minor, softwareVersion: c.software_version,
    orderIds: c.order_ids, movementIds: c.movement_ids,
    ...(!at4 || !sendable ? {} : { openingFloat: {
      countedMinor,
      ...(expectedMinor === undefined ? {} : { expectedMinor }),
      ...(varianceMinor === undefined ? {} : { varianceMinor }),
    } }),
    ...(countNote === undefined ? {} : { countNote }),
    ...(refundIds === undefined ? {} : { refundIds }),
    ...(heldPayments === undefined ? {} : { heldPayments }),
    ...(leftOut === undefined ? {} : { leftOut }),
    ...(latePayments === undefined ? {} : { latePayments }),
    ...(at3 && v3.approval ? { approval: v3.approval } : {}),
  } satisfies RegisterClosureSubmitPayload };
}

const chains = new WeakMap<RegisterCommandCollection, Map<string, Promise<void>>>();

/** Appends missing facts in dependency order; the bytes of an existing key never change. */
export function reconcileRegisterCommands({ commands, sessions, movements, closures, host, storeKey, registerId, now, observed, registerContract, deviceName }: {
  commands: RegisterCommandCollection; sessions: RegisterSessionCollection; movements: CashMovementCollection;
  closures: ClosureCollection; host: RegisterHost; storeKey: string; registerId: string; now?: string; observed?: RegisterSession[];
  registerContract?: number; deviceName?: string | null;
}): Promise<string[]> {
  // `conflict` and `superseded` are local states derived from the store's answers (ADR-078 decision 9), never sent as a transition.
  const sentStatus = (s: RegisterSession): s is RegisterSession & { status: RegisterSessionTransitionPayload['status'] } => s.status === 'open' || s.status === 'counting' || s.status === 'closed';
  let registers = chains.get(commands);
  if (!registers) chains.set(commands, registers = new Map());
  const run = (registers.get(registerId) ?? Promise.resolve()).then(async () => {
    const since = await markCommandsSince(host, storeKey, registerId, now ?? new Date().toISOString());
    const [highest] = await readFresh(commands, { selector: { registerId }, sort: [{ seq: 'desc' }], limit: 1 });
    let seq = highest?.seq ?? 0;
    const transitioned = new Set((await readFresh(commands, { selector: { registerId, type: 'register.session.transition' } }))
      .map(({ payload }) => payload.sessionId));
    const rows = await readFresh(sessions, { selector: { register_id: registerId } });
    const complete = new Set((await commands.storageInstance.findDocumentsById(rows.flatMap((session) =>
      [`session.open:${session.id}`, ...(session.status === 'closed' && session.closure_id ? [`closure.submit:${session.closure_id}`] : [])]), false)).map(({ key }) => key));
    const facts = await Promise.all(rows.filter((session) =>
      session.status !== 'abandoned' && (session.status !== 'closed' || ((session.status_at == null || session.status_at >= since || complete.has(`session.open:${session.id}`))
        && !complete.has(`closure.submit:${session.closure_id}`))))
      .map(async (session) => {
      const [entries, closureRows] = await Promise.all([
        readFresh(movements, { selector: { session_id: session.id } }),
        session.closure_id ? closures.storageInstance.findDocumentsById([session.closure_id], false) : Promise.resolve([]),
      ]);
      const events = (observed ?? []).filter((row) => row.id === session.id && !transitioned.has(session.id)
        && row.status !== session.status && row.status !== 'closed')
        .flatMap((row) => row.status_at == null || !sentStatus(row) ? [] : [sessionTransitionCommand({ ...row, status_at: row.status_at })]);
      events.push(...entries.filter((entry) => entry.type !== 'void').map(movementCommand),
        ...entries.filter((entry) => entry.type === 'void').map(movementCommand));
      if (session.status_at != null && sentStatus(session)) events.push(sessionTransitionCommand({ ...session, status_at: session.status_at }));
      return { session, number: closureRows[0]?.number, built: [(registerContract ?? 0) >= 2 ? sessionOpenCommand(session, { deviceName, registerContract }) : sessionOpenCommand(session), ...events,
        ...closureRows.map((closure) => closureCommand(closure, { registerContract, approval: session.approver_token }))] };
    }));
    facts.sort((a, b) => Number(a.session.status !== 'closed') - Number(b.session.status !== 'closed')
      || (a.number ?? Infinity) - (b.number ?? Infinity)
      || a.session.id.localeCompare(b.session.id));
    const existing = new Set((await commands.storageInstance.findDocumentsById(facts.flatMap(({ built }) => built.map(({ key }) => key)), false))
      .map(({ key }) => key));
    const appended: string[] = [];
    for (const { built } of facts) {
      for (const command of built) {
        if (existing.has(command.key)) continue;
        seq++;
        const at = now ?? new Date().toISOString();
        try {
          await commands.insert({ ...command, registerId, seq, commandId: uuidv7(), createdAt: at, updatedAt: at, syncStatus: 'pending' });
          appended.push(command.key);
        } catch (error) {
          if ((error as RxError)?.code !== 'CONFLICT') throw error;
        }
        existing.add(command.key);
      }
    }
    return appended;
  });
  registers.set(registerId, run.then(() => undefined, () => undefined));
  return run;
}
