import { ConnectorUnauthorizedError, type PaymentMethodKind, type TenderCorrectionOutcome, type TenderCorrectionRequest } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import { outboxLogger } from './logger';
import { uuidv7, type PosOrder, type PosOrderPayment, type PosOrderTenderCorrection } from '../pos-order';
import { countedSessionOf, payBackSessionOf } from '../pos-order/till-payments';
import type { PosRefundCollection } from '../refund/pos-refund';
import { readFresh } from '../rxdb';

/** Why a payment's method cannot be changed now (`tenderCorrectionBlock`). */
export type TenderCorrectionBlock = 'unavailable' | 'not_by_hand' | 'other_register' | 'session_closed' | 'counting' | 'refunded' | 'waiting';
/** This till's register and its current session, when it has one. */
export interface TillSession { registerId: string; session?: { id: string; status: string } }
export interface TenderCorrectionDeps {
  orders: RxCollection<PosOrder>;
  refunds: PosRefundCollection;
  /** The connector's `tenderCorrection`, bound to the open store. */
  correct(request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome>;
  /** Read on each call; undefined while the till does not know its register. */
  till(): TillSession | undefined;
  now?: () => Date;
}
export interface CorrectTenderInput {
  orderId: string; paymentId: string;
  to: { method: PaymentMethodKind; methodId: string };
  by: string; byName?: string; approvedBy?: string; approvedByName?: string;
}
type Facts = { till: TillSession | undefined; refunded: boolean; replaced: boolean };
type Asked = { request: TenderCorrectionRequest; correction: PosOrderTenderCorrection };

/** Why this payment's method cannot be changed now, or undefined when it can. */
export function tenderCorrectionBlock(order: PosOrder, payment: PosOrderPayment, { till, refunded, replaced }: Facts): TenderCorrectionBlock | undefined {
  if (order.syncStatus !== 'applied' || !order.serverRefs?.orderId || replaced || !till
    || payment.paidBackMinor || payment.holdCancelledMinor) return 'unavailable';
  if (payment.storePaymentId || payment.orderPayAttemptId || (payment.captureMode ?? 'manual') !== 'manual') return 'not_by_hand';
  const counted = countedSessionOf(order, payment), session = till.session;
  if (counted === undefined) return 'unavailable';
  if (order.registerId !== till.registerId) return 'other_register';
  if (!session || !isRunning(session) || session.id !== counted || session.id !== payBackSessionOf(payment, order, session.id)) return 'session_closed';
  if (session.status === 'counting') return 'counting';
  if (refunded) return 'refunded';
  return payment.correction ? 'waiting' : undefined;
}
const isRunning = (session: { status: string }) => session.status === 'open' || session.status === 'counting';

/** Any refund of the sale the store did not refuse, by the store's id of the order or the till's own. */
async function hasRefund(refunds: PosRefundCollection, order: PosOrder): Promise<boolean> {
  const names: unknown[] = [order.id, order.serverRefs?.orderId].filter((name) => name !== undefined);
  const rows = await refunds.find({ selector: { status: { $ne: 'rejected' } } }).exec();
  return rows.some((row) => names.includes(row.orderId)
    || names.includes((row.envelope as { payload?: { clientOrderId?: unknown } } | undefined)?.payload?.clientOrderId));
}
/** Another stored sale took this one's place: a reopened copy, or a later change of the same store order. */
async function hasSuccessor(orders: RxCollection<PosOrder>, order: PosOrder): Promise<boolean> {
  const storeOrderId = order.serverRefs?.orderId;
  const rows = await readFresh(orders, { selector: { $or: [{ saleId: order.id }, ...(storeOrderId ? [{ storeOrderId }] : [])] } });
  return rows.some((row) => row.id !== order.id && (row.saleId === order.id || row.createdAt > order.createdAt));
}

function requestOf(order: PosOrder, payment: PosOrderPayment, { commandId, methodId }: PosOrderTenderCorrection): TenderCorrectionRequest {
  return { storeOrderId: order.serverRefs!.orderId, clientOrderId: order.id, paymentId: payment.correctedFrom?.at(-1)?.storePaymentId ?? payment.id,
    commandId, methodId, amountMinor: payment.amountMinor, currency: order.currency };
}

/** One write to one stored payment. `change` runs again on a write conflict, so it decides on the stored state each run; true means it wrote. */
async function changePayment(deps: TenderCorrectionDeps, orderId: string, paymentId: string, change: (payment: PosOrderPayment, order: PosOrder, at: string) => boolean) {
  await (await deps.orders.findOne(orderId).exec())?.incrementalModify((data) => {
    const payment = data._deleted ? undefined : data.payments.find(({ id }) => id === paymentId);
    const at = (deps.now?.() ?? new Date()).toISOString();
    if (payment && change(payment, data, at)) data.updatedAt = at;
    return data;
  });
}

const recordDone = (deps: TenderCorrectionDeps, orderId: string, paymentId: string, correction: PosOrderTenderCorrection, storePaymentId: string) =>
  changePayment(deps, orderId, paymentId, (payment) => {
    // With no change on record, a check removed it while the first request was still running: the store's yes still counts, once.
    const applies = payment.correction ? payment.correction.commandId === correction.commandId
      : !payment.correctedFrom?.some((entry) => entry.storePaymentId === storePaymentId);
    if (!applies) return false;
    const { commandId: _commandId, method, methodId, repeated: _repeated, ...who } = correction;
    payment.correctedFrom = [...(payment.correctedFrom ?? []), { method: payment.method,
      ...(payment.methodId !== undefined && { methodId: payment.methodId }), ...(payment.reference !== undefined && { reference: payment.reference }),
      ...(payment.tenderedMinor !== undefined && { tenderedMinor: payment.tenderedMinor }),
      ...who, storePaymentId }];
    payment.method = method;
    // A sale stores a method named like its kind without an id (`tenderOf`).
    if (methodId === method) delete payment.methodId; else payment.methodId = methodId;
    if (method === 'cash') payment.tenderedMinor = payment.amountMinor; else delete payment.tenderedMinor;
    delete payment.changeMinor;
    delete payment.reference;
    delete payment.correction;
    return true;
  });

/** Takes the change off record. `first`: the answer is the first request's, which says nothing about a repeat. */
const dropCorrection = (deps: TenderCorrectionDeps, orderId: string, paymentId: string, commandId: string, first: boolean) =>
  changePayment(deps, orderId, paymentId, (payment) => {
    if (payment.correction?.commandId !== commandId || (first && payment.correction.repeated)) return false;
    delete payment.correction;
    return true;
  });

/**
 * Asks the store to record a finished sale's payment under another method, and writes the answer on the stored sale. The change
 * is on record before the store is asked. The payment counts under its old method until the store says yes; with no definite
 * answer the change stays on record for `checkTenderCorrection`. Rejects with the error of a rejected `correct`.
 */
export async function correctTender(deps: TenderCorrectionDeps, input: CorrectTenderInput): Promise<TenderCorrectionOutcome | { kind: 'blocked'; reason: TenderCorrectionBlock }> {
  const { orderId, paymentId, to, by, byName, approvedBy, approvedByName } = input;
  const order = await deps.orders.findOne(orderId).exec();
  if (!order?.payments.some(({ id }) => id === paymentId)) return { kind: 'blocked', reason: 'unavailable' };
  const [refunded, replaced] = await Promise.all([hasRefund(deps.refunds, order), hasSuccessor(deps.orders, order)]);
  const run: { asked?: Asked; reason?: TenderCorrectionBlock } = {};
  await changePayment(deps, orderId, paymentId, (payment, data, at) => {
    run.asked = undefined;
    run.reason = tenderCorrectionBlock(data, payment, { till: deps.till(), refunded, replaced });
    if (run.reason) return false;
    const correction: PosOrderTenderCorrection = { commandId: uuidv7(), method: to.method, methodId: to.methodId, by, ...(byName !== undefined && { byName }),
      ...(approvedBy !== undefined && { approvedBy }), ...(approvedByName !== undefined && { approvedByName }), at };
    payment.correction = correction;
    run.asked = { correction, request: requestOf(data, payment, correction) };
    return true;
  });
  if (!run.asked) return { kind: 'blocked', reason: run.reason ?? 'unavailable' };
  const { request, correction } = run.asked;
  const drop = () => dropCorrection(deps, orderId, paymentId, correction.commandId, true);
  let answer: TenderCorrectionOutcome;
  try {
    answer = await deps.correct(request);
  } catch (error) {
    outboxLogger.info('Changing a payment\'s method failed', { orderId, kind: 'rejected' });
    if (error instanceof ConnectorUnauthorizedError) await drop();
    throw error;
  }
  outboxLogger.info('The store answered a change of a payment\'s method', { orderId, kind: answer.kind });
  if (answer.kind === 'done') await recordDone(deps, orderId, paymentId, correction, answer.paymentId);
  else if (answer.kind === 'refused' || answer.kind === 'gone' || (answer.kind === 'retry' && !answer.sent)) await drop();
  return answer;
}

/**
 * Asks again about a change the store has not confirmed, under the same command id. While the payment's session runs the change may
 * be sent again; after that the store is only read. `none`: no change is on record, so nothing was asked.
 */
export async function checkTenderCorrection(deps: TenderCorrectionDeps, { orderId, paymentId }: { orderId: string; paymentId: string }): Promise<TenderCorrectionOutcome | { kind: 'none' }> {
  const run: { asked?: Asked } = {};
  await changePayment(deps, orderId, paymentId, (payment, data) => {
    run.asked = undefined;
    if (!payment.correction) return false;
    payment.correction.repeated = true;
    const session = deps.till()?.session;
    const running = session !== undefined && isRunning(session) && session.id === countedSessionOf(data, payment);
    run.asked = { correction: payment.correction, request: { ...requestOf(data, payment, payment.correction), ...(!running && { only: 'read' }) } };
    return true;
  });
  if (!run.asked) return { kind: 'none' };
  const { request, correction } = run.asked;
  let answer: TenderCorrectionOutcome;
  try {
    answer = await deps.correct(request);
  } catch (error) {
    outboxLogger.info('Checking a change of a payment\'s method failed', { orderId, kind: 'rejected' });
    throw error;
  }
  outboxLogger.info('The store answered a check of a payment\'s method', { orderId, kind: answer.kind });
  if (answer.kind === 'done') await recordDone(deps, orderId, paymentId, correction, answer.paymentId);
  // `unread`: the store's payments could not be read, and the first request may have landed, so the change keeps waiting.
  else if (answer.kind !== 'retry' && !(answer.kind === 'refused' && answer.unread)) await dropCorrection(deps, orderId, paymentId, correction.commandId, false);
  return answer;
}

/**
 * Looks on the store for a change it has not confirmed. It only reads, and only a yes is written: any other answer leaves the
 * stored sale as it was. `none`: no change is on record, so nothing was asked. Rejects with the error of a rejected `correct`.
 */
export async function readTenderCorrection(deps: TenderCorrectionDeps, { orderId, paymentId }: { orderId: string; paymentId: string }): Promise<TenderCorrectionOutcome | { kind: 'none' }> {
  const [order] = await readFresh(deps.orders, { selector: { id: orderId } });
  const payment = order?.payments.find(({ id }) => id === paymentId), correction = payment?.correction;
  if (!payment || !correction) return { kind: 'none' };
  const answer = await deps.correct({ ...requestOf(order, payment, correction), only: 'read' });
  if (answer.kind === 'done') await recordDone(deps, orderId, paymentId, correction, answer.paymentId);
  return answer;
}
