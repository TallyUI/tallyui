import type { PosRefund, PosRefundCollection } from './pos-refund';
import { recordRegisterFact } from '../register/facts';
import { refundOrderKey, refundsInFlight } from './refunds-in-flight';

/** Why nothing was released. `sending`: a send, a read or another release of the order runs. `not_pending`: the refund
 * has an answer, or is another attempt. `not_recorded`: a log sink threw on the audit record. `not_saved`: the audit
 * record exists, but the refund is still held. */
export type RefundReleaseRefusal = 'empty_reason' | 'sending' | 'not_pending' | 'not_recorded' | 'not_saved';
export type RefundReleaseResult =
  | { released: true; record: PosRefund }
  | { released: false; reason: RefundReleaseRefusal; record?: PosRefund };

/** A manager ends a pending refund the store gives no usable answer for (ADR-039, #3250), so that a new refund, with a new id,
 * can be made. The app checks the manager first. If the provider did pay it, the customer can be paid twice.
 * Writes the register fact `register.refund-released`, then the record. When a log sink throws on the fact, nothing changes.
 * A missing sink, or one that fails later, is not seen here: the record's `error.data` holds the same facts,
 * until the same refund id is sent with a new command. So never use the id of a released refund again.
 * Sends nothing to the store, and the refund counts in no figure. */
export async function releaseRefund({ refunds, id, commandId, reason: typed, approvedBy, approvedByName, sessionId, registerId, currency, now = () => new Date().toISOString() }: {
  refunds: PosRefundCollection; id: string; commandId: string;
  /** What the manager found, typed; never empty. */
  reason: string; approvedBy: string; approvedByName?: string;
  /** The open register session and register, for the audit record. */
  sessionId?: string; registerId?: string;
  currency?: string; now?: () => string;
}): Promise<RefundReleaseResult> {
  if (!approvedBy) throw new Error('releaseRefund needs approvedBy, the manager who approved it.');
  const reason = typed.trim();
  if (!reason) return { released: false, reason: 'empty_reason' };
  const held = (record: PosRefund) => record.status === 'pending' && record.commandId === commandId;
  const doc = await refunds.findOne(id).exec();
  if (!doc) return { released: false, reason: 'not_pending' };
  const before = doc.toJSON() as PosRefund;
  if (!held(before)) return { released: false, reason: 'not_pending', record: before };

  const release = async (): Promise<RefundReleaseResult> => {
    const latest = await refunds.findOne(id).exec();
    if (!latest) return { released: false, reason: 'not_pending' };
    const record = latest.toJSON() as PosRefund;
    if (!held(record)) return { released: false, reason: 'not_pending', record };
    const marker = record.error?.code === 'needs_admin' ? record.error.data?.reason : undefined;
    const facts = {
      refundId: id, commandId, orderId: record.orderId, amountMinor: record.envelope.payload.totalMinor, reason,
      ...(typeof marker === 'string' && marker ? { storeReason: marker } : {}),
    };
    try {
      recordRegisterFact({ kind: 'refund-released', ...facts, ...(currency !== undefined ? { currency } : {}),
        refundSessionId: record.sessionId, sessionId, registerId, actor: { id: approvedBy, name: approvedByName ?? '' } });
    } catch {
      return { released: false, reason: 'not_recorded', record };
    }
    let released = false;
    try {
      const written = await latest.incrementalModify((stored) => {
        // RxDB may run this again on a newer state.
        released = held(stored as PosRefund);
        if (!released) return stored;
        const at = now();
        return { ...stored, status: 'rejected', updatedAt: at, error: {
          code: 'released_by_manager', message: 'Released by a manager without an answer from the store.',
          data: { ...facts, approvedBy, ...(approvedByName !== undefined ? { approvedByName } : {}), at },
        } };
      });
      const saved = written.getLatest().toJSON() as PosRefund;
      return released ? { released: true, record: saved } : { released: false, reason: 'not_pending', record: saved };
    } catch {
      return { released: false, reason: 'not_saved', record };
    }
  };

  const calls = refundsInFlight(refunds);
  const key = refundOrderKey(before.orderId);
  // No await between this check and the claim: a submit or a second release that starts now sees the claim.
  if (calls.has(key)) return { released: false, reason: 'sending', record: before };
  const run = release();
  calls.set(key, run);
  try {
    return await run;
  } finally {
    if (calls.get(key) === run) calls.delete(key);
  }
}
