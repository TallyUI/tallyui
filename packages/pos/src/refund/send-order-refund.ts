import type { CommandError, OrderRefundEnvelope, OrderRefundResult, OrderRefundWire } from '@tallyui/core';
import { parseCommandResult } from '@tallyui/core';
import type { CommandTransport } from '../outbox/types';

export type OrderRefundOutcome =
  | { kind: 'applied'; refund: OrderRefundResult; duplicate: boolean }
  | { kind: 'rejected'; error: CommandError; /** The store made no payment or refund for this command and never will (#3250). */ released?: true }
  | { kind: 'needs_admin'; reason: string; message: string }
  | { kind: 'unknown'; reason: string; retryAfterMs?: number }
  | { kind: 'refused'; status: number; reason: string }
  | { kind: 'unauthorized' }
  | { kind: 'refunded_since'; message: string };

/** Online only, never queued (ADR-080). On unknown or needs_admin, resend the same envelope (same id; Check again).
 * Rejected ends the attempt when this was its first send, or when `released` is set: a new attempt needs a new id. Without the mark,
 * a rejected resend says nothing about the earlier send (#3250; submitOrderRefund keeps such a refund pending).
 * Refused and unauthorized mean the store did not take the batch.
 * Refunded_since comes from submitOrderRefund only: nothing was sent, because the order has had another refund since this one was built (#3417).
 * Show it to the cashier, since the refund may still be owed. A new attempt needs a new id.
 * A stored wire replaces the ISO payload on send without sending the wire key itself. */
export async function sendOrderRefund(
  transport: CommandTransport<OrderRefundEnvelope>, envelope: OrderRefundEnvelope & { wire?: OrderRefundWire },
): Promise<OrderRefundOutcome> {
  let outcome;
  try {
    if (Object.hasOwn(envelope, 'wire')) {
      const { wire, ...bare } = envelope;
      outcome = await transport.send([(wire === undefined ? bare : { ...bare, payload: wire }) as OrderRefundEnvelope]);
    } else {
      outcome = await transport.send([envelope]);
    }
  } catch {
    return { kind: 'unknown', reason: 'transport_error' };
  }
  if (outcome.kind === 'retry') {
    const { needsAdmin } = outcome;
    if (needsAdmin?.id === envelope.id) {
      return { kind: 'needs_admin', reason: needsAdmin.reason, message: needsAdmin.message };
    }
    return {
      kind: 'unknown', reason: outcome.reason,
      ...(outcome.retryAfterMs !== undefined ? { retryAfterMs: outcome.retryAfterMs } : {}),
    };
  }
  if (outcome.kind === 'refused' || outcome.kind === 'unauthorized') return outcome;
  const matches = outcome.results.filter((result) => result.id === envelope.id);
  if (matches.length !== 1) return { kind: 'unknown', reason: 'missing_result' };
  let result;
  try {
    result = parseCommandResult(matches[0]);
  } catch {
    return { kind: 'unknown', reason: 'bad_result' };
  }
  if (result.status === 'applied' || result.status === 'duplicate') {
    if (!result.refund) return { kind: 'unknown', reason: 'bad_result' };
    return { kind: 'applied', refund: result.refund, duplicate: result.status === 'duplicate' };
  }
  return { kind: 'rejected', error: result.error!, ...(result.released ? { released: true } : {}) };
}
