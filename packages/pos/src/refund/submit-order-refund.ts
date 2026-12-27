import { NEEDS_ADMIN_MESSAGE_MAX, parseCommandResult, type OrderRefundEnvelope, type OrderRefundReading, type OrderRefundWire, type OrderRefundedSince } from '@tallyui/core';
import { RxError } from 'rxdb';
import type { CommandTransport } from '../outbox/types';
import type { PosRefund, PosRefundCollection } from './pos-refund';
import type { PosRefundTax } from './refund-tax';
import { refundOrderKey, refundsInFlight } from './refunds-in-flight';
import { sendOrderRefund, type OrderRefundOutcome } from './send-order-refund';

/** A refund transport. With `readRefund`, a refund whose answer is unknown is read from the store before it is sent again. */
export interface OrderRefundTransport extends CommandTransport<OrderRefundEnvelope> {
  /** Send each command once per `send`: a retry inside the transport can hide what became of the earlier send (#3250).
   * Answer `absent` only when no earlier send of this command can still reach the store.
   * `envelope` is the stored one. The till stamps `lastSentAt` just before its last send, or when an answer to it parks the refund (`needs_admin`, or a `rejected` that ends nothing).
   * The store may receive that send later, by up to the send's own timeout.
   * The read must settle (give it a timeout) because every refund of the order waits for it.
   * The store may answer `found` with `owed` listing every part still owed. */
  readRefund?(attempt: { envelope: OrderRefundEnvelope; lastSentAt: string }): Promise<OrderRefundReading>;
  /** Asked before an `unsent` refund goes again, with the stored envelope: has the order had a refund that was not there when this one was built (#3417)?
   * A store without it sends as before. The answer must settle, as for `readRefund`. */
  readRefundedSince?(attempt: { envelope: OrderRefundEnvelope }): Promise<OrderRefundedSince>;
}

/** The till's own parked reason: the store refused a resend without saying what became of the earlier send. */
const RESEND_REJECTED = 'resend_rejected';
/** The till's own parked reason for a resend of a refund parked as session_closed. */
const RESENT = 'resent';
/** The error of a refund that was not sent again because the order has had another refund (#3417). */
const REFUNDED_SINCE = { code: 'refunded_since',
  message: 'This refund was not sent, because the order has had another refund in the meantime. Look at the order, and make the refund again if it is still owed.' };

/** The outcome of a refund that stays parked, with the reason and message it was parked with. */
function stillParked({ data, message }: NonNullable<PosRefund['error']>): OrderRefundOutcome {
  const reason = data?.reason;
  return { kind: 'needs_admin', reason: typeof reason === 'string' && reason ? reason : RESEND_REJECTED, message };
}

export class RefundAnswerPendingError extends Error {
  readonly code = 'REFUND_ANSWER_PENDING';
  constructor(public readonly record: PosRefund) {
    super("This refund's answer is still unknown. Send it again before trying a new refund attempt.");
    this.name = 'RefundAnswerPendingError';
  }
}

/** Online only, never queued; the record is written before the send.
 * An applied record is final. A pending refund blocks every other refund of its order, on every store (#3250):
 * another one throws RefundAnswerPendingError, with nothing written or sent.
 * Without readRefund, a pending refund is resent with its own envelope (ADR-080 amendment 1). With readRefund,
 * it is resent only when the store reports it absent; every other pending refund of the order (left by an older till)
 * must also read absent, and only its own retry can settle it.
 * A rejected answer to a resend ends the refund only when the store marks it `released`, or when this call read
 * `absent` and the refund is not parked. Otherwise the record stays pending and the outcome is `needs_admin` (ADR-039, #3250).
 * A refund is not sent again when the store shows a refund of the order that this one was not built with (#3417): it is
 * then `unsent` and the outcome is `refunded_since`; a parked one stays parked. Another refund made after that read is not seen.
 * releaseRefund is a manager's way out. */
export async function submitOrderRefund(args: {
  refunds: PosRefundCollection; transport: OrderRefundTransport;
  envelope: OrderRefundEnvelope; now?: () => string;
  /** The connector's store-unit payload, built once when the command is built (e.g. vendureRefundToStore).
   * Stored with the first write of this command id and never replaced; every send of this id, a resend after a restart included, sends the stored one. Never rebuild it on a resend. */
  wire?: OrderRefundWire;
  /** The refund's tax by rate (refundTaxOf), recorded when an attempt is first written: a resend of the same envelope keeps it, a new envelope replaces it (ADR-097). */
  tax?: PosRefundTax;
  /** The register session open now. Pass it, so that an answer landing after the refund's own session closed counts on the session that hands the money over (#1537). */
  openSessionId?: () => string | undefined | Promise<string | undefined>;
}): Promise<{ outcome: OrderRefundOutcome; record: PosRefund }> {
  const calls = refundsInFlight(args.refunds);
  const key = refundOrderKey(args.envelope.payload.orderId);
  const run = (calls.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => submitOnce(args));
  calls.set(key, run);
  try {
    return await run;
  } finally {
    if (calls.get(key) === run) calls.delete(key);
  }
}

async function submitOnce({ refunds, transport, envelope, wire, tax, openSessionId, now = () => new Date().toISOString() }: {
  refunds: PosRefundCollection; transport: OrderRefundTransport;
  envelope: OrderRefundEnvelope & { wire?: OrderRefundWire }; wire?: OrderRefundWire; now?: () => string; tax?: PosRefundTax;
  openSessionId?: () => string | undefined | Promise<string | undefined>;
}): Promise<{ outcome: OrderRefundOutcome; record: PosRefund }> {
  const id = envelope.payload.clientRefundId;
  const stored = wire !== undefined ? { ...envelope, wire } : envelope;
  // The record may already be held by the store unless this call wrote its pending attempt (#1285).
  let mayBeHeld = true;
  let doc = await refunds.findOne(id).exec();
  // One unanswered refund holds its order, whatever the store can read (#3250).
  if (!doc || doc.status === 'unsent' || (doc.status === 'rejected' && doc.commandId !== envelope.id)) {
    const pending = await refunds.findOne({ selector: {
      orderId: envelope.payload.orderId, id: { $ne: id }, status: 'pending',
    } }).exec();
    if (pending) throw new RefundAnswerPendingError(pending.toJSON() as PosRefund);
  }
  if (!doc) {
    const at = now();
    const { orderId, sessionId, registerId } = envelope.payload;
    try {
      doc = await refunds.insert({
        id, commandId: envelope.id, orderId, sessionId, registerId, envelope: stored,
        status: 'pending', createdAt: at, updatedAt: at, ...(tax ? { tax } : {}),
      });
      mayBeHeld = false;
    } catch (error) {
      if (!(error instanceof RxError) || error.code !== 'CONFLICT') throw error;
      doc = (await refunds.findOne(id).exec())!;
    }
  }
  let record = doc.toJSON() as PosRefund;
  // Re-evaluate the stored state at most once after a guarded attempt write.
  for (let pass = 0; ; pass++) {
    if (pass === 2) throw new RefundAnswerPendingError(record);
    if (record.status === 'applied') {
      return { outcome: { kind: 'applied', refund: record.result!, duplicate: true }, record };
    }
    if (record.status === 'pending') {
      if (record.commandId !== envelope.id) throw new RefundAnswerPendingError(record);
      break;
    }
    if (record.status === 'rejected' && record.commandId === envelope.id) {
      return { outcome: { kind: 'rejected', error: record.error! }, record };
    }
    if (record.status === 'unsent' && record.commandId === envelope.id) {
      if (transport.readRefundedSince) {
        let since: OrderRefundedSince;
        try { since = await transport.readRefundedSince({ envelope: record.envelope }); } catch { since = 'unknown'; }
        if (since === 'yes') {
          doc = await doc.incrementalModify((stored) => {
            if (stored.status !== 'unsent' || stored.commandId !== envelope.id) return stored;
            return { ...stored, error: REFUNDED_SINCE, updatedAt: now() };
          });
          return { outcome: { kind: 'refunded_since', message: REFUNDED_SINCE.message }, record: doc.getLatest().toJSON() as PosRefund };
        }
        if (since === 'unauthorized') return { outcome: { kind: 'unauthorized' }, record };
        if (since !== 'no') return { outcome: { kind: 'unknown', reason: 'order_unread' }, record };
      }
      doc = await doc.incrementalModify((stored) => {
        mayBeHeld = true;
        if (stored.status !== 'unsent' || stored.commandId !== envelope.id) return stored;
        const { error, ...rest } = stored;
        mayBeHeld = false;
        return { ...rest, status: 'pending', updatedAt: now() };
      });
      record = doc.toJSON() as PosRefund;
      continue;
    }
    doc = await doc.incrementalModify((previous) => {
      mayBeHeld = true;
      if (previous.status !== 'rejected' && previous.status !== 'unsent') return previous;
      const { result, duplicate, error, tax: staleTax, ...rest } = previous;
      void staleTax;
      mayBeHeld = false;
      return { ...rest, ...(tax ? { tax } : {}), commandId: envelope.id, envelope: stored, status: 'pending', updatedAt: now() };
    });
    record = doc.toJSON() as PosRefund;
    if (record.commandId === envelope.id) break;
  }
  // A manager may have finished the refund since, and this send may pay it, so the till can no longer say "Not paid."
  if (mayBeHeld && record.status === 'pending' && record.error?.code === 'needs_admin' && record.error.data?.reason === 'session_closed') {
    doc = await doc.incrementalModify((stored) => {
      if (!mayBeHeld || stored.status !== 'pending' || stored.commandId !== envelope.id ||
          stored.error?.code !== 'needs_admin' || stored.error.data?.reason !== 'session_closed') return stored;
      return { ...stored, error: { ...stored.error, data: { ...stored.error.data, reason: RESENT } } };
    });
    record = doc.toJSON() as PosRefund;
  }
  let toSend = envelope;
  if (record.envelope.wire !== undefined) toSend = record.envelope;
  else if (Object.hasOwn(envelope, 'wire')) {
    const { wire: _wire, ...bare } = envelope;
    toSend = bare;
  }
  let readOutcome: OrderRefundOutcome | undefined;
  // What this call's own reading said: an earlier call's `absent` frees nothing (#3250).
  let readKind: OrderRefundReading['kind'] | undefined;
  if (mayBeHeld && transport.readRefund) {
    let reading: OrderRefundReading;
    try {
      reading = await transport.readRefund({ envelope: record.envelope, lastSentAt: record.updatedAt });
    } catch {
      return { outcome: { kind: 'unknown', reason: 'refund_read_failed' }, record };
    }
    if (reading.kind === 'unknown') return { outcome: reading, record };
    readKind = reading.kind;
    if (reading.kind === 'absent') {
      const pending = await refunds.find({ selector: {
        orderId: envelope.payload.orderId, id: { $ne: id }, status: 'pending',
      } }).exec();
      for (const pendingDoc of pending) {
        const other = pendingDoc.toJSON() as PosRefund;
        try {
          const answer = await transport.readRefund!({ envelope: other.envelope, lastSentAt: other.updatedAt });
          if (answer.kind === 'absent') continue;
        } catch {
          return { outcome: { kind: 'unknown', reason: 'refund_answer_pending' }, record };
        }
        return { outcome: { kind: 'unknown', reason: 'refund_answer_pending' }, record };
      }
      if (reading.refundedSince) {
        if (record.error?.code === 'needs_admin') return { outcome: stillParked(record.error), record };
        doc = await doc.incrementalModify((stored) => {
          if (stored.status !== 'pending' || stored.commandId !== envelope.id) return stored;
          return { ...stored, status: 'unsent', error: REFUNDED_SINCE, updatedAt: now() };
        });
        return { outcome: { kind: 'refunded_since', message: REFUNDED_SINCE.message }, record: doc.getLatest().toJSON() as PosRefund };
      }
      doc = await doc.incrementalModify((stored) => {
        if (stored.status !== 'pending' || stored.commandId !== envelope.id) return stored;
        return { ...stored, updatedAt: now() };
      });
      toSend = record.envelope;
    } else if (reading.kind === 'released') {
      readOutcome = { kind: 'rejected', error: reading.error };
    } else {
      try {
        const { refund } = parseCommandResult({ id: envelope.id, status: 'duplicate', refund: reading.refund });
        if (!refund) return { outcome: { kind: 'unknown', reason: 'bad_result' }, record };
        readOutcome = { kind: 'applied', refund, duplicate: true };
      } catch {
        return { outcome: { kind: 'unknown', reason: 'bad_result' }, record };
      }
    }
  }
  let outcome = readOutcome ?? await sendOrderRefund(transport, toSend);
  if (outcome.kind === 'applied' && (transport.readRefund || outcome.refund.owed)) {
    const { totalMinor, owed = [] } = outcome.refund;
    if (owed.reduce((sum, part) => sum + part.totalMinor, totalMinor) !== record.envelope.payload.totalMinor) {
      outcome = { kind: 'unknown', reason: 'refund_total_differs' };
    }
  }
  // #1537: the session open when the applied answer lands is the one whose drawer hands the money over.
  // #1537: an app's open-session lookup that throws (no session open) must not lose the store's applied answer.
  const open = outcome.kind === 'applied' && openSessionId ? await Promise.resolve().then(openSessionId).catch(() => undefined) : undefined;
  const answer = outcome;
  if (answer.kind !== 'unknown') {
    doc = await doc.incrementalModify((stored) => {
      // RxDB may run this again on a newer state: the outcome to return follows the last run.
      outcome = answer;
      if (stored.status !== 'pending' || stored.commandId !== envelope.id) return stored;
      if ((answer.kind === 'refused' || answer.kind === 'unauthorized') && (mayBeHeld || stored.error?.code === 'needs_admin')) return stored;
      const updatedAt = now();
      if (answer.kind === 'needs_admin') {
        return { ...stored, error: { code: 'needs_admin', message: answer.message,
          data: { reason: answer.reason, at: updatedAt } }, updatedAt };
      }
      if (answer.kind === 'applied') {
        const { error, ...rest } = stored;
        // Only when another session is open; `sessionId` stays the session that made the refund.
        const late = typeof open === 'string' && open.length > 0 && open !== stored.sessionId;
        return { ...rest, status: 'applied', result: answer.refund, duplicate: answer.duplicate,
          ...(late ? { appliedSessionId: open } : {}), updatedAt };
      }
      if (answer.kind === 'rejected') {
        const parked = stored.error?.code === 'needs_admin' ? stored.error : undefined;
        // A store may refuse a resend before it looks the command up, so the refusal alone says nothing of the earlier send (#3250).
        const ends = !mayBeHeld || readKind === 'released' || answer.released === true || (readKind === 'absent' && !parked);
        if (ends) return { ...stored, status: 'rejected', error: answer.error, updatedAt };
        if (parked) {
          outcome = stillParked(parked);
          return stored;
        }
        const message = answer.error.message.slice(0, NEEDS_ADMIN_MESSAGE_MAX);
        outcome = { kind: 'needs_admin', reason: RESEND_REJECTED, message };
        return { ...stored, error: { code: 'needs_admin', message, data: { reason: RESEND_REJECTED, at: updatedAt } }, updatedAt };
      }
      const error = answer.kind === 'refused'
        ? { code: 'refused', message: answer.reason, data: { status: answer.status } }
        : { code: 'unauthorized', message: 'unauthorized' };
      return { ...stored, status: 'unsent', error, updatedAt };
    });
  }
  return { outcome, record: doc.getLatest().toJSON() as PosRefund };
}
