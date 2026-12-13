import type { OrderRefundEnvelope, OrderRefundWire } from '@tallyui/core';
import { RxError } from 'rxdb';
import type { CommandTransport } from '../outbox/types';
import type { PosRefund, PosRefundCollection } from './pos-refund';
import type { PosRefundTax } from './refund-tax';
import { sendOrderRefund, type OrderRefundOutcome } from './send-order-refund';

export class RefundAnswerPendingError extends Error {
  readonly code = 'REFUND_ANSWER_PENDING';
  constructor(public readonly record: PosRefund) {
    super("This refund's answer is still unknown. Send it again before trying a new refund attempt.");
    this.name = 'RefundAnswerPendingError';
  }
}

// Calls for one refund envelope run one at a time in this process, because the till is single-instance (#1290).
const inFlight = new WeakMap<PosRefundCollection, Map<string, Promise<unknown>>>();

/** Online only, never queued; the record is written before the send.
 * An applied record is final; a pending one is resent only with its own envelope
 * (ADR-080 amendment 1). */
export async function submitOrderRefund(args: {
  refunds: PosRefundCollection; transport: CommandTransport<OrderRefundEnvelope>;
  envelope: OrderRefundEnvelope; now?: () => string;
  /** The connector's store-unit payload, built once when the command is built (e.g. vendureRefundToStore).
   * Stored with the first write of this command id and never replaced; every send of this id, a resend after a restart included, sends the stored one. Never rebuild it on a resend. */
  wire?: OrderRefundWire;
  /** The refund's tax by rate (refundTaxOf), recorded when an attempt is first written: a resend of the same envelope keeps it, a new envelope replaces it (ADR-097). */
  tax?: PosRefundTax;
  /** The register session open now. Pass it, so that an answer landing after the refund's own session closed counts on the session that hands the money over (#1537). */
  openSessionId?: () => string | undefined | Promise<string | undefined>;
}): Promise<{ outcome: OrderRefundOutcome; record: PosRefund }> {
  const { refunds, envelope } = args;
  let calls = inFlight.get(refunds);
  if (!calls) { calls = new Map(); inFlight.set(refunds, calls); }
  const key = `${envelope.payload.clientRefundId} ${envelope.id}`;
  const run = (calls.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => submitOnce(args));
  calls.set(key, run);
  try {
    return await run;
  } finally {
    if (calls.get(key) === run) calls.delete(key);
  }
}

async function submitOnce({ refunds, transport, envelope, wire, tax, openSessionId, now = () => new Date().toISOString() }: {
  refunds: PosRefundCollection; transport: CommandTransport<OrderRefundEnvelope>;
  envelope: OrderRefundEnvelope & { wire?: OrderRefundWire }; wire?: OrderRefundWire; now?: () => string; tax?: PosRefundTax;
  openSessionId?: () => string | undefined | Promise<string | undefined>;
}): Promise<{ outcome: OrderRefundOutcome; record: PosRefund }> {
  const id = envelope.payload.clientRefundId;
  const stored = wire !== undefined ? { ...envelope, wire } : envelope;
  // The record may already be held by the store unless this call wrote its pending attempt (#1285).
  let mayBeHeld = true;
  let doc = await refunds.findOne(id).exec();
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
  let toSend = envelope;
  if (record.envelope.wire !== undefined) toSend = record.envelope;
  else if (Object.hasOwn(envelope, 'wire')) {
    const { wire: _wire, ...bare } = envelope;
    toSend = bare;
  }
  const outcome = await sendOrderRefund(transport, toSend);
  // #1537: the session open when the applied answer lands is the one whose drawer hands the money over.
  // #1537: an app's open-session lookup that throws (no session open) must not lose the store's applied answer.
  const open = outcome.kind === 'applied' && openSessionId ? await Promise.resolve().then(openSessionId).catch(() => undefined) : undefined;
  if (outcome.kind !== 'unknown') {
    doc = await doc.incrementalModify((stored) => {
      if (stored.status !== 'pending' || stored.commandId !== envelope.id) return stored;
      if ((outcome.kind === 'refused' || outcome.kind === 'unauthorized') && (mayBeHeld || stored.error?.code === 'needs_admin')) return stored;
      const updatedAt = now();
      if (outcome.kind === 'needs_admin') {
        return { ...stored, error: { code: 'needs_admin', message: outcome.message,
          data: { reason: outcome.reason, at: updatedAt } }, updatedAt };
      }
      if (outcome.kind === 'applied') {
        const { error, ...rest } = stored;
        // Only when another session is open; `sessionId` stays the session that made the refund.
        const late = typeof open === 'string' && open.length > 0 && open !== stored.sessionId;
        return { ...rest, status: 'applied', result: outcome.refund, duplicate: outcome.duplicate,
          ...(late ? { appliedSessionId: open } : {}), updatedAt };
      }
      if (outcome.kind === 'rejected') return { ...stored, status: 'rejected', error: outcome.error, updatedAt };
      const error = outcome.kind === 'refused'
        ? { code: 'refused', message: outcome.reason, data: { status: outcome.status } }
        : { code: 'unauthorized', message: 'unauthorized' };
      return { ...stored, status: 'unsent', error, updatedAt };
    });
  }
  return { outcome, record: doc.getLatest().toJSON() as PosRefund };
}
