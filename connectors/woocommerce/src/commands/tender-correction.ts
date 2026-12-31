import { ConnectorUnauthorizedError, type SettleOutcome, type SyncContext, type TenderCorrectionOutcome, type TenderCorrectionRequest } from '@tallyui/core';
import { minor } from '../orders';
import type { Answer } from './http';
import { isConflict, otherAnswer, readLedger, settleCalls } from './settle';

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);
const sameId = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const retry = (reason: string, sent: boolean): TenderCorrectionOutcome => ({ kind: 'retry', reason, sent });
const refused = (code: string, message: string, reason?: string): TenderCorrectionOutcome => ({ kind: 'refused', code, message, ...(reason ? { reason } : {}) });

/** What a read that gave no payments settles: nothing was sent. */
function unsent(outcome: SettleOutcome): TenderCorrectionOutcome {
  if (outcome.kind === 'refused') return { ...outcome, unread: true };
  if (outcome.kind === 'gone') return outcome;
  return retry(outcome.kind === 'retry' ? outcome.reason : 'bad_body', false);
}

function hasAmount(row: Row, { amountMinor, currency }: TenderCorrectionRequest): boolean {
  try {
    return minor(row.amount, currency) === amountMinor;
  } catch {
    return false;
  }
}

/** The id of a row that is the asked change and still stands; `undefined` for anything else. */
function changedTo(row: unknown, request: TenderCorrectionRequest): string | undefined {
  return isRow(row) && row.status === 'captured' && sameId(row.corrects, request.paymentId) && row.method_id === request.methodId
    && !row.corrected_by && hasAmount(row, request) ? text(row.id) : undefined;
}

const isStale = (answer: Answer) => answer.status === 409 && isRow(answer.body) && answer.body.code === 'wcpos_revision_stale';

/** The answer to the change itself (a stale revision aside, which the caller resends). */
function sentAnswer(answer: Answer, request: TenderCorrectionRequest): TenderCorrectionOutcome {
  const { status, aborted } = answer;
  const body = isRow(answer.body) ? answer.body : {};
  if (status === 401) throw new ConnectorUnauthorizedError(`WooCommerce tender correction: HTTP ${status}`, 401);
  const accepted = status >= 200 && status < 300;
  const paymentId = accepted ? changedTo(body.payment, request) : undefined;
  if (paymentId) return { kind: 'done', paymentId, methodId: request.methodId };
  if (accepted && !aborted) return retry('bad_result', true);
  const code = text(body.code);
  // The store may have made the change before the answer was lost, so none of these is a no.
  if (aborted || status < 400 || status >= 500 || [408, 409, 425, 429].includes(status)) {
    return retry(code ?? (aborted ? 'timeout' : status === 0 ? 'network' : `status_${status}`), true);
  }
  const refusal = code ?? `status_${status}`;
  return refused(refusal, text(body.message)?.slice(0, 200) ?? refusal, isRow(body.data) ? text(body.data.reason) : undefined);
}

/**
 * WCPOS 2.0 `orders/<id>/payments/<id>/correct`: records a captured payment under another method. No money moves. The
 * store's record is read first, so a change it already shows is not sent again and a payment that differs from the till's
 * is never changed. A stale revision is resent once under the same command id.
 */
export async function wooTenderCorrection(context: SyncContext, request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome> {
  const { call, read } = settleCalls(context, request.clientOrderId);
  const answer = await read(request.commandId);
  if (!isConflict(answer)) return unsent(otherAnswer(answer, 'read'));
  const ledger = readLedger(answer.body as Row, request.storeOrderId);
  if (!('rows' in ledger)) return unsent(ledger);
  const row = ledger.rows.find(({ id }) => sameId(id, request.paymentId));
  if (!row) return refused('payment_missing', "The store's record of this order does not have the payment.");
  if (ledger.currency !== request.currency) return refused('currency_mismatch', 'The store order is in another currency.');
  if (row.status !== 'captured') return refused('payment_not_captured', 'The store does not hold this payment as taken.');
  if (!hasAmount(row, request)) return refused('amount_mismatch', 'The store holds another amount for this payment.');
  if (row.corrected_by) {
    const paymentId = changedTo(ledger.rows.find(({ id }) => sameId(id, row.corrected_by)), request);
    return paymentId ? { kind: 'done', paymentId, methodId: request.methodId }
      : refused('already_corrected', 'The payment method was already changed in the store.', 'already_corrected');
  }
  if (request.only === 'read') return { kind: 'absent' };
  const send = (revision: string) => call(`orders/${request.storeOrderId}/payments/${request.paymentId}/correct`, { method: 'POST',
    body: { command_id: request.commandId, method_id: request.methodId, revision } });
  let reply = await send(ledger.revision);
  if (isStale(reply)) {
    const revision = isRow(reply.body.data) ? text(reply.body.data.currentRevision) : undefined;
    if (!revision) return retry('conflict', false);
    reply = await send(revision);
    if (isStale(reply)) return retry('conflict', false);
  }
  return sentAnswer(reply, request);
}
