// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import {
  NEEDS_ADMIN_MESSAGE_MAX, type CommandError, type CommandResult, type OrderRefundEnvelope, type OrderRefundResult, type OrderRefundWire,
} from '@tallyui/core';
import type { CommandTransport, TransportOutcome } from '../outbox/types';
import { refundNeedsAdminLine } from './needs-admin-line';
import { addPosRefundCollection } from './open';
import { posRefundSchema, type PosRefundCollection } from './pos-refund';
import { sendOrderRefund } from './send-order-refund';
import { RefundAnswerPendingError, submitOrderRefund, type OrderRefundTransport } from './submit-order-refund';

const envelope: OrderRefundEnvelope = {
  id: '019d0e2e-0000-7000-8000-000000000001', type: 'order.refund', version: 1,
  createdAt: '2026-10-07T10:00:00.000Z', deviceId: 'till-1', attempt: 1,
  payload: {
    clientRefundId: '019d0e2e-0000-7000-8000-000000000002', orderId: 'order-1',
    lines: [{ orderLineId: 'line-1', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 1000,
    destination: 'cash', reason: 'Returned item', registerId: 'register-1', sessionId: 'session-1',
    createdAt: '2026-10-07T10:00:00.000Z',
  },
};
const nextEnvelope: OrderRefundEnvelope = { ...envelope, id: '019d0e2e-0000-7000-8000-000000000003', attempt: 2 };
/** Another refund of the same order. */
const other: OrderRefundEnvelope = { ...nextEnvelope, payload: { ...envelope.payload, clientRefundId: '019d0e2e-0000-7000-8000-000000000004' } };
const refund: OrderRefundResult = {
  totalMinor: 1000, byMethod: { cash: 1000 },
  refunds: [{ id: 'refund-1', paymentId: 'payment-1', totalMinor: 1000, state: 'Settled' }],
};
const applied: CommandResult = { id: envelope.id, status: 'applied', refund };
const error: CommandError = { code: 'quantity_exceeds', message: 'x', data: { lines: [] } };
const rejected: CommandResult = { id: envelope.id, status: 'rejected', error };
const needsAdmin: TransportOutcome = { kind: 'retry', reason: 'needs_admin:session_closed',
  needsAdmin: { id: envelope.id, reason: 'session_closed', message: 'Ask a manager.' } };
const firstAt = '2026-10-07T10:00:00.000Z';
const secondAt = '2026-10-07T10:00:01.000Z';
const thirdAt = '2026-10-07T10:00:02.000Z';
const resent = { kind: 'needs_admin', reason: 'resent', message: 'Ask a manager.' };
const resentError = { code: 'needs_admin', message: resent.message, data: { reason: 'resent', at: secondAt } };
let db: RxDatabase;
let refunds: PosRefundCollection;
let send: ReturnType<typeof vi.fn<CommandTransport<OrderRefundEnvelope>['send']>>;
let now: () => string;

beforeEach(async () => {
  db = await createRxDatabase({
    name: `refund${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await addPosRefundCollection(db);
  refunds = db.pos_refunds;
  send = vi.fn<CommandTransport<OrderRefundEnvelope>['send']>()
    .mockResolvedValue({ kind: 'results', results: [applied] });
  let tick = 0;
  now = () => new Date(Date.parse(firstAt) + tick++ * 1000).toISOString();
});
afterEach(async () => { await db.remove(); });

describe('submitOrderRefund', () => {
  const wire = { ...envelope.payload, totalMinor: 100000 } as unknown as OrderRefundWire;
  const otherWire = { ...wire, totalMinor: 99999 };

  it('W1: stores the ISO payload beside the wire and sends only the wire payload', async () => {
    await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    const saved = (await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON();
    expect(saved.envelope).toStrictEqual({ ...envelope, wire });
    expect(send.mock.calls).toStrictEqual([[[{ ...envelope, payload: wire }]]]);
  });

  it('W2: a second submit of the same id cannot overwrite the first wire', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(first.record.status).toBe('pending');
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, wire: otherWire });
    expect(record.envelope.wire).toStrictEqual(wire);
    expect(JSON.stringify(send.mock.calls[1][0][0])).toBe(JSON.stringify(send.mock.calls[0][0][0]));
  });

  it('W3: resends identical bytes from the stored envelope without a wire argument', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    const record = (await refunds.findOne(first.record.id).exec())!.toMutableJSON();
    await submitOrderRefund({ refunds, transport: { send }, envelope: record.envelope });
    expect(JSON.stringify(send.mock.calls[1][0][0])).toBe(JSON.stringify(send.mock.calls[0][0][0]));
  });

  it('W4: without a wire, stores no wire key and sends the original object', async () => {
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope });
    expect(record.envelope).not.toHaveProperty('wire');
    expect(send.mock.calls[0][0][0]).toBe(envelope);
  });

  it('W5: a new command after rejection stores and sends its own wire', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] })
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(first.record.status).toBe('rejected');
    expect(send.mock.calls[0][0][0].payload).toStrictEqual(wire);
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, wire: otherWire });
    expect(record.envelope).toStrictEqual({ ...nextEnvelope, wire: otherWire });
    expect(send.mock.calls[1][0]).toStrictEqual([{ ...nextEnvelope, payload: otherWire }]);
  });

  it('W6: resubmitting an unsent command keeps and resends its first wire', async () => {
    send.mockResolvedValueOnce({ kind: 'unauthorized' });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(first.record.status).toBe('unsent');
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, wire: otherWire });
    expect(record.envelope.wire).toStrictEqual(wire);
    const resent = send.mock.calls[1][0][0];
    expect(JSON.stringify(resent)).toBe(JSON.stringify(send.mock.calls[0][0][0]));
    expect(resent.payload).toStrictEqual(wire);
  });

  it('W7: resubmitting a pending command stored without a wire ignores the new wire', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope });
    expect(first.record.status).toBe('pending');
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(record.envelope).not.toHaveProperty('wire');
    const resent = send.mock.calls[1][0][0];
    expect(resent).not.toHaveProperty('wire');
    expect(resent.payload).toStrictEqual(envelope.payload);
  });

  it('A1: a submitted refund records its tax, and a resend does not rewrite it', async () => {
    const tax = { taxMinor: 100, rates: [{ code: 'GST', ratePpm: 100000, netMinor: 1000, taxMinor: 100 }] };
    send.mockResolvedValueOnce(needsAdmin).mockImplementation(async ([sent]) => ({ kind: 'results', results: [{ ...applied, id: sent.id }] }));
    await submitOrderRefund({ refunds, transport: { send }, envelope, now, tax });
    expect((await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON().tax).toStrictEqual(tax);
    await submitOrderRefund({ refunds, transport: { send }, envelope, now, tax: { taxMinor: 7 } });
    expect((await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON().tax).toStrictEqual(tax);
    const separate = { ...nextEnvelope, payload: { ...envelope.payload, clientRefundId: '019d0e2e-0000-7000-8000-000000000004' } };
    await submitOrderRefund({ refunds, transport: { send }, envelope: separate, now });
    expect((await refunds.findOne(separate.payload.clientRefundId).exec())!.toJSON()).not.toHaveProperty('tax');
  });

  it('stores a pending needs_admin marker and round-trips it through the version 3 schema', async () => {
    send.mockResolvedValue(needsAdmin);
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason: 'session_closed', message: 'Ask a manager.' });
    expect(record.status).toBe('pending');
    expect(record.updatedAt).toBe(secondAt);
    expect(record.error).toStrictEqual({ code: 'needs_admin', message: 'Ask a manager.',
      data: { reason: 'session_closed', at: record.updatedAt } });
    expect(posRefundSchema.version).toBe(3);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
  });

  it.each(['status_409', 'status_500', 'bad_body', 'transport_error'])('G1/G11: keeps resent through %s and a thrown transport on Check again', async (reason) => {
    send.mockResolvedValueOnce(needsAdmin);
    if (reason === 'transport_error') send.mockRejectedValueOnce(new Error('network'));
    else send.mockResolvedValueOnce({ kind: 'retry', reason });
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual({ kind: 'unknown', reason });
    expect(second.record).toStrictEqual({ ...first.record, error: resentError });
    const saved = await stored();
    expect(saved).toStrictEqual(second.record);
    expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
    const third = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(third.outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(third.record).toStrictEqual(saved);
    expect(await stored()).toStrictEqual(saved);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]], [[envelope]]]);
  });

  it.each([
    { kind: 'refused', status: 403, reason: 'forbidden' },
    { kind: 'unauthorized' },
  ] as const)('G2/G3: keeps a refund parked as resent after $kind and blocks a new envelope', async (response) => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce(response);
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual(response);
    expect(second.record.status).toBe('pending');
    expect(second.record.error).toStrictEqual(resentError);
    expect(second.record.updatedAt).toBe(first.record.updatedAt);
    expect(second.record).toStrictEqual({ ...first.record, error: resentError });
    await expect(submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }))
      .rejects.toBeInstanceOf(RefundAnswerPendingError);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
    const saved = await stored();
    expect(saved).toStrictEqual(second.record);
    expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
  });

  it('settles a parked refund on duplicate and strips the marker', async () => {
    send.mockResolvedValueOnce(needsAdmin)
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, status: 'duplicate' }] });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'applied', refund, duplicate: true });
    expect(record.status).toBe('applied');
    expect(record).not.toHaveProperty('error');
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
  });

  it('A3/G6: keeps the refund pending and replaces session_closed on rejected without the mark', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce({ kind: 'results', results: [rejected] });
    const parked = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual(resent);
    expect(record).toStrictEqual({ ...parked.record, error: resentError });
    const saved = await stored();
    expect(saved).toStrictEqual(record);
    expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
  });

  it('A5/G7: settles a parked refund on rejected with the mark and replaces the marker with the server error', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce({ kind: 'results', results: [{ ...rejected, released: true }] });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'rejected', error, released: true });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(error);
    expect(record.updatedAt).toBe(thirdAt);
    expect(await stored()).toStrictEqual(record);
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
  });

  it('G8: a new session_closed answer replaces resent and the first message', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce({ kind: 'retry', reason: 'needs_admin:session_closed',
      needsAdmin: { id: envelope.id, reason: 'session_closed', message: 'New message.' } });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason: 'session_closed', message: 'New message.' });
    expect(record).toStrictEqual({ ...first.record, updatedAt: thirdAt,
      error: { code: 'needs_admin', message: 'New message.', data: { reason: 'session_closed', at: thirdAt } } });
    expect(await stored()).toStrictEqual(record);
  });

  it('G9: applied for the right total clears the marker', async () => {
    send.mockResolvedValueOnce(needsAdmin);
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'applied', refund, duplicate: false });
    expect(record).toMatchObject({ status: 'applied', result: refund, updatedAt: thirdAt });
    expect(record).not.toHaveProperty('error');
    expect(await stored()).toStrictEqual(record);
  });

  it('G10: already stores resent while the send is open', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockReturnValueOnce(new Promise<TransportOutcome>(() => {}));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    void submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(await stored()).toStrictEqual({ ...first.record, error: resentError });
  });

  /** Runs `before` once, just ahead of the write that stores resent. */
  async function beforeResentWrite(before: () => Promise<void>) {
    const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
    const real = doc.incrementalModify.bind(doc);
    let done = false;
    // Not restored: a restored RxDB method loses its document. The document goes with the test's database.
    return vi.spyOn(doc, 'incrementalModify').mockImplementation(async (change) => {
      if (!done) { done = true; await before(); }
      return real(change);
    });
  }

  it('G14: a failed write of resent fails the call before any read or send, and the next try works', async () => {
    send.mockResolvedValueOnce(needsAdmin);
    const readRefund = vi.fn(async () => ({ kind: 'unknown' as const, reason: 'possible_match' as const }));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await beforeResentWrite(async () => { throw new Error('disk full'); });
    await expect(submitOrderRefund({ refunds, transport: { send, readRefund }, envelope, now })).rejects.toThrow('disk full');
    expect(readRefund).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await stored()).toStrictEqual(first.record);
    expect((await submitOrderRefund({ refunds, transport: { send }, envelope, now })).outcome.kind).toBe('applied');
  });

  it('G15: a record that got its answer just before the write of resent keeps that answer', async () => {
    send.mockResolvedValueOnce(needsAdmin);
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const answered = { code: 'released_by_manager', message: 'Released.', data: { reason: 'session_closed' } };
    let settled: unknown;
    await beforeResentWrite(async () => {
      const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
      settled = (await doc.incrementalPatch({ status: 'rejected', error: answered })).toJSON();
    });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(settled).toMatchObject({ status: 'rejected', error: answered });
    expect(await stored()).toStrictEqual(settled);
  });

  it('G12: a lost resend still blocks a second refund of the order', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(record).toStrictEqual({ ...first.record, error: resentError });
    await expect(submitOrderRefund({ refunds, transport: { send }, envelope: other, now })).rejects.toBeInstanceOf(RefundAnswerPendingError);
    expect(await allStored()).toStrictEqual([record]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
  });

  it('stores the full applied record and returns the sendOrderRefund outcome', async () => {
    const expectedOutcome = await sendOrderRefund({ send: async () => ({ kind: 'results', results: [applied] }) }, envelope);
    const answer = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([envelope]);
    expect(answer.outcome).toStrictEqual(expectedOutcome);
    expect(answer.record).toStrictEqual({
      id: envelope.payload.clientRefundId, commandId: envelope.id, orderId: 'order-1',
      sessionId: 'session-1', registerId: 'register-1', envelope, status: 'applied',
      result: refund, duplicate: false, createdAt: firstAt, updatedAt: secondAt,
    });
    expect((await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON()).toStrictEqual(answer.record);
    expect(answer.record).not.toHaveProperty('error');
  });

  describe('#1537: stamps the session open when the applied answer lands', () => {
    it('stamps a different open session as appliedSessionId and keeps sessionId', async () => {
      const openSessionId = vi.fn(async () => 'session-2');
      const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId });
      expect(openSessionId).toHaveBeenCalledTimes(1);
      expect(record.status).toBe('applied');
      expect(record.appliedSessionId).toBe('session-2');
      expect(record.sessionId).toBe('session-1');
      expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
    });

    it('does not stamp when the open session is the refund\'s own', async () => {
      const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId: () => 'session-1' });
      expect(record.status).toBe('applied');
      expect(record).not.toHaveProperty('appliedSessionId');
      expect((await refunds.findOne(record.id).exec())!.toJSON()).not.toHaveProperty('appliedSessionId');
    });

    it('does not stamp when no session is open', async () => {
      const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId: () => undefined });
      expect(record.status).toBe('applied');
      expect(record).not.toHaveProperty('appliedSessionId');
    });

    it.each([
      ['throws', () => { throw new Error('no session open'); }],
      ['rejects', async () => { throw new Error('no session open'); }],
    ] as const)('keeps the applied answer, unstamped, when openSessionId %s', async (_, openSessionId) => {
      const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId });
      expect(outcome.kind).toBe('applied');
      expect(record.status).toBe('applied');
      expect(record.result).toStrictEqual(refund);
      expect(record).not.toHaveProperty('appliedSessionId');
      const stored = (await refunds.findOne(record.id).exec())!.toJSON();
      expect(stored.status).toBe('applied');
      expect(stored).not.toHaveProperty('appliedSessionId');
    });

    it('does not stamp a refused, rejected or unknown answer', async () => {
      const openSessionId = vi.fn(() => 'session-2');
      send.mockResolvedValueOnce({ kind: 'refused', status: 403, reason: 'forbidden' });
      const refused = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId });
      expect(refused.record.status).toBe('unsent');
      expect(refused.record).not.toHaveProperty('appliedSessionId');
      send.mockResolvedValueOnce({ kind: 'results', results: [rejected] });
      const rejectedAnswer = await submitOrderRefund({ refunds, transport: { send }, envelope, now, openSessionId });
      expect(rejectedAnswer.record.status).toBe('rejected');
      expect(rejectedAnswer.record).not.toHaveProperty('appliedSessionId');
      send.mockRejectedValueOnce(new Error('offline'));
      const unknown = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now, openSessionId });
      expect(unknown.outcome.kind).toBe('unknown');
      expect(unknown.record.status).toBe('pending');
      expect(unknown.record).not.toHaveProperty('appliedSessionId');
      expect(openSessionId).not.toHaveBeenCalled();
    });
  });

  it('persists pending and the exact envelope before calling the transport', async () => {
    send.mockImplementation(async ([sent]) => {
      const record = (await refunds.findOne(sent.payload.clientRefundId).exec())!.toJSON();
      expect(record.status).toBe('pending');
      expect(record.envelope).toStrictEqual(sent);
      return { kind: 'results', results: [applied] };
    });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stores a duplicate result as applied with duplicate true', async () => {
    send.mockResolvedValue({ kind: 'results', results: [{ ...applied, status: 'duplicate' }] });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'applied', refund, duplicate: true });
    expect(record.status).toBe('applied');
    expect(record.result).toStrictEqual(refund);
    expect(record.duplicate).toBe(true);
  });

  it('stores the exact rejection error', async () => {
    send.mockResolvedValue({ kind: 'results', results: [rejected] });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'rejected', error });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(error);
    expect(record.updatedAt).toBe(secondAt);
  });

  it.each<{ response: TransportOutcome; expectedError: CommandError }>([
    { response: { kind: 'refused', status: 409, reason: 'conflict' },
      expectedError: { code: 'refused', message: 'conflict', data: { status: 409 } } },
    { response: { kind: 'unauthorized' }, expectedError: { code: 'unauthorized', message: 'unauthorized' } },
  ])('stores $response.kind as unsent', async ({ response, expectedError }) => {
    send.mockResolvedValue(response);
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual(response);
    expect(record.status).toBe('unsent');
    expect(record.error).toStrictEqual(expectedError);
    expect(record).not.toHaveProperty('result');
    expect(record.updatedAt).toBe(secondAt);
  });

  it('leaves a thrown transport answer pending without an answer write, then resends the same envelope', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(first.outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(first.record.status).toBe('pending');
    expect(first.record.createdAt).toBe(firstAt);
    expect(first.record.updatedAt).toBe(first.record.createdAt);
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
    expect(second.record.status).toBe('applied');
    expect(second.record.result).toStrictEqual(refund);
    expect(second.record.updatedAt).toBe(secondAt);
  });

  it.each([envelope, nextEnvelope])('keeps an applied record final for envelope $id', async (attempt) => {
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope: attempt, now });
    expect(second.outcome).toStrictEqual({ kind: 'applied', refund, duplicate: true });
    expect(second.record).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
  });

  it('refuses a new command id while the first answer is pending', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const pending = submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now });
    await expect(pending).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(pending).rejects.toMatchObject({
      name: 'RefundAnswerPendingError', code: 'REFUND_ANSWER_PENDING',
      message: "This refund's answer is still unknown. Send it again before trying a new refund attempt.",
      record: { commandId: envelope.id },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
  });

  it('returns the stored rejection for the same command id without sending', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual({ kind: 'rejected', error });
    expect(second.record).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('replaces a rejected attempt with a new command and removes the old error', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] })
      .mockImplementationOnce(async () => {
        const stored = (await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON();
        expect(stored.status).toBe('pending');
        expect(stored.commandId).toBe(nextEnvelope.id);
        expect(stored).not.toHaveProperty('error');
        expect(stored).not.toHaveProperty('result');
        expect(stored).not.toHaveProperty('duplicate');
        return { kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] };
      });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(2, [nextEnvelope]);
    expect(record.commandId).toBe(nextEnvelope.id);
    expect(record.envelope).toStrictEqual(nextEnvelope);
    expect(record.status).toBe('applied');
    expect(record.result).toStrictEqual(refund);
    expect(record).not.toHaveProperty('error');
    expect(record.createdAt).toBe(firstAt);
    expect(record.updatedAt).toBe('2026-10-07T10:00:03.000Z');
  });

  it('A5: a new envelope after a rejected attempt records its own tax, or none', async () => {
    for (const clientRefundId of [envelope.payload.clientRefundId, '019d0e2e-0000-7000-8000-000000000004']) {
      const payload = { ...envelope.payload, clientRefundId };
      const replacement = clientRefundId === envelope.payload.clientRefundId ? { tax: { taxMinor: 7 } } : {};
      send.mockResolvedValueOnce({ kind: 'results', results: [rejected] })
        .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] });
      await submitOrderRefund({ refunds, transport: { send }, envelope: { ...envelope, payload }, now, tax: { taxMinor: 100 } });
      await submitOrderRefund({ refunds, transport: { send }, envelope: { ...nextEnvelope, payload }, now, ...replacement });
      const stored = (await refunds.findOne(clientRefundId).exec())!.toJSON();
      if (replacement.tax) expect(stored.tax).toStrictEqual({ taxMinor: 7 });
      else expect(stored).not.toHaveProperty('tax');
    }
  });

  it('resends an unsent envelope after storing pending without its error', async () => {
    send.mockResolvedValueOnce({ kind: 'unauthorized' });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    send.mockImplementationOnce(async () => {
      const record = (await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON();
      expect(record.status).toBe('pending');
      expect(record).not.toHaveProperty('error');
      expect(record.updatedAt).toBe('2026-10-07T10:00:02.000Z');
      return { kind: 'results', results: [applied] };
    });
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
    expect(record.status).toBe('applied');
    expect(record.result).toStrictEqual(refund);
    expect(record).not.toHaveProperty('error');
  });

  it('replaces an unsent attempt with a new envelope', async () => {
    send.mockResolvedValueOnce({ kind: 'refused', status: 409, reason: 'conflict' })
      .mockImplementationOnce(async () => {
        const stored = (await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON();
        expect(stored.status).toBe('pending');
        expect(stored.commandId).toBe(nextEnvelope.id);
        expect(stored).not.toHaveProperty('error');
        expect(stored).not.toHaveProperty('result');
        expect(stored).not.toHaveProperty('duplicate');
        return { kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] };
      });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(2, [nextEnvelope]);
    expect(record.commandId).toBe(nextEnvelope.id);
    expect(record.envelope).toStrictEqual(nextEnvelope);
    expect(record.status).toBe('applied');
    expect(record.result).toStrictEqual(refund);
    expect(record).not.toHaveProperty('error');
  });

  it('sends only one of two concurrent replacement attempts', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    let resolveSend!: () => void;
    const release = new Promise<void>((resolve) => { resolveSend = resolve; });
    send.mockImplementation(async ([sent]) => {
      await release;
      return { kind: 'results', results: [{ ...applied, id: sent.id }] };
    });
    const otherEnvelope: OrderRefundEnvelope = {
      ...envelope, id: '019d0e2e-0000-7000-8000-000000000004', attempt: 3,
    };
    const settled = Promise.allSettled([
      submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }),
      submitOrderRefund({ refunds, transport: { send }, envelope: otherEnvelope, now }),
    ]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
    expect(send).toHaveBeenCalledTimes(2);
    resolveSend();
    // One after the other (#3250): the second finds the refund applied.
    expect(await settled).toMatchObject([
      { status: 'fulfilled', value: { outcome: { kind: 'applied', duplicate: false } } },
      { status: 'fulfilled', value: { outcome: { kind: 'applied', duplicate: true } } },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON().commandId).toBe(nextEnvelope.id);
  });

  it('does not write a late answer over a newer pending attempt', async () => {
    let resolveSend!: (outcome: TransportOutcome) => void;
    const response = new Promise<TransportOutcome>((resolve) => { resolveSend = resolve; });
    let enteredSend!: () => void;
    const sending = new Promise<void>((resolve) => { enteredSend = resolve; });
    send.mockImplementationOnce(() => { enteredSend(); return response; });
    const pending = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await sending;
    const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
    const injected = await doc.incrementalModify((stored) => ({
      ...stored, commandId: nextEnvelope.id, envelope: nextEnvelope,
    }));
    resolveSend({ kind: 'results', results: [applied] });
    await pending;
    const stored = (await refunds.findOne(doc.id).exec())!.toJSON();
    expect(stored).toStrictEqual(injected.toJSON());
    expect(stored.status).toBe('pending');
    expect(stored.commandId).toBe(nextEnvelope.id);
    expect(stored).not.toHaveProperty('result');
  });

  it('does not write a late answer over an applied record of the same attempt', async () => {
    let resolveSend!: (outcome: TransportOutcome) => void;
    const response = new Promise<TransportOutcome>((resolve) => { resolveSend = resolve; });
    let enteredSend!: () => void;
    const sending = new Promise<void>((resolve) => { enteredSend = resolve; });
    send.mockImplementationOnce(() => { enteredSend(); return response; });
    const pending = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await sending;
    const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
    const injected = await doc.incrementalModify((stored) => ({
      ...stored, status: 'applied', result: refund, duplicate: false,
    }));
    resolveSend({ kind: 'results', results: [rejected] });
    await pending;
    const stored = (await refunds.findOne(doc.id).exec())!.toJSON();
    expect(stored).toStrictEqual(injected.toJSON());
    expect(stored.status).toBe('applied');
    expect(stored).not.toHaveProperty('error');
  });

  it('never overwrites an applied record with a late rejected answer', async () => {
    let resolveSend!: (outcome: TransportOutcome) => void;
    const response = new Promise<TransportOutcome>((resolve) => { resolveSend = resolve; });
    let enteredSend!: () => void;
    const sending = new Promise<void>((resolve) => { enteredSend = resolve; });
    send.mockImplementationOnce(() => { enteredSend(); return response; });
    const pending = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await sending;
    const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
    const otherResult: OrderRefundResult = {
      totalMinor: 500, byMethod: { cash: 500 },
      refunds: [{ id: 'refund-2', paymentId: 'payment-1', totalMinor: 500, state: 'Settled' }],
    };
    const injected = await doc.incrementalModify((stored) => ({
      ...stored, status: 'applied', commandId: nextEnvelope.id, result: otherResult, duplicate: true, updatedAt: secondAt,
    }));
    resolveSend({ kind: 'results', results: [rejected] });
    const answer = await pending;
    expect(answer.outcome).toStrictEqual({ kind: 'rejected', error });
    expect(answer.record).toStrictEqual(injected.toJSON());
    expect((await refunds.findOne(doc.id).exec())!.toJSON()).toStrictEqual(injected.toJSON());
  });

  it('resolves concurrent first submits to applied with exactly one document', async () => {
    const answers = await Promise.all([
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
    ]);
    for (const answer of answers) {
      expect(answer.outcome.kind).toBe('applied');
      expect(answer.record.status).toBe('applied');
      expect(answer.record.result).toStrictEqual(refund);
    }
    expect(await refunds.find().exec()).toHaveLength(1);
    expect(send).toHaveBeenCalled();
  });

  it('rethrows an insert error other than a conflict without sending', async () => {
    const disk = new Error('disk');
    const broken = {
      findOne: vi.fn(() => ({ exec: vi.fn().mockResolvedValue(null) })),
      insert: vi.fn().mockRejectedValue(disk),
    } as unknown as PosRefundCollection;
    await expect(submitOrderRefund({ refunds: broken, transport: { send }, envelope, now })).rejects.toBe(disk);
    expect(send).not.toHaveBeenCalled();
  });

  it.each<{ name: string; firstAnswer: TransportOutcome | Error; resendAnswer: TransportOutcome }>([
    { name: 'status_409 then unauthorized', firstAnswer: { kind: 'retry', reason: 'status_409' },
      resendAnswer: { kind: 'unauthorized' } },
    { name: 'status_409 then refused', firstAnswer: { kind: 'retry', reason: 'status_409' },
      resendAnswer: { kind: 'refused', status: 403, reason: 'forbidden' } },
    { name: 'network error then unauthorized', firstAnswer: new Error('network'),
      resendAnswer: { kind: 'unauthorized' } },
    { name: 'network error then refused', firstAnswer: new Error('network'),
      resendAnswer: { kind: 'refused', status: 403, reason: 'forbidden' } },
  ])('keeps a refund the store may hold pending after $name', async ({ firstAnswer, resendAnswer }) => {
    if (firstAnswer instanceof Error) send.mockRejectedValueOnce(firstAnswer);
    else send.mockResolvedValueOnce(firstAnswer);
    send.mockResolvedValueOnce(resendAnswer)
      .mockResolvedValueOnce({ kind: 'results', results: [applied] });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(first.record.status).toBe('pending');
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual(resendAnswer);
    expect(second.record).toStrictEqual(first.record);
    await expect(submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }))
      .rejects.toBeInstanceOf(RefundAnswerPendingError);
    const fourth = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(fourth.record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]], [[envelope]]]);
  });

  it('an unsent refund refused again on resend stays unsent and may take a new envelope', async () => {
    send.mockResolvedValueOnce({ kind: 'unauthorized' })
      .mockResolvedValueOnce({ kind: 'refused', status: 403, reason: 'forbidden' })
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(first.record.status).toBe('unsent');
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.record.status).toBe('unsent');
    expect(second.record.error).toStrictEqual({ code: 'refused', message: 'forbidden', data: { status: 403 } });
    const third = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now });
    expect(third.record.status).toBe('applied');
    expect(third.record.commandId).toBe(nextEnvelope.id);
  });

  it('a new envelope that took over a rejected refund and was refused is unsent', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] })
      .mockResolvedValueOnce({ kind: 'unauthorized' });
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(first.record.status).toBe('rejected');
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now });
    expect(second.record.status).toBe('unsent');
    expect(second.record.commandId).toBe(nextEnvelope.id);
  });

  it('a second concurrent send of one envelope waits, so a lost answer keeps the refund pending', async () => {
    let resolveSend!: (outcome: TransportOutcome) => void;
    const response = new Promise<TransportOutcome>((resolve) => { resolveSend = resolve; });
    let enteredSend!: () => void;
    const sending = new Promise<void>((resolve) => { enteredSend = resolve; });
    send.mockImplementationOnce(() => { enteredSend(); return response; })
      .mockRejectedValueOnce(new Error('network'));
    send.mockImplementation(async ([sent]) => ({ kind: 'results', results: [{ ...applied, id: sent.id }] }));
    const first = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await sending;
    const second = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(send).toHaveBeenCalledTimes(1);
    resolveSend({ kind: 'unauthorized' });
    const [a, b] = await Promise.all([first, second]);
    expect(a.outcome).toStrictEqual({ kind: 'unauthorized' });
    expect(b.outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(b.record.status).toBe('pending');
    expect(b.record.commandId).toBe(envelope.id);
    await expect(submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }))
      .rejects.toBeInstanceOf(RefundAnswerPendingError);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
  });

  it('a failed first call does not fail a queued second call for the same envelope', async () => {
    const disk = new Error('disk');
    vi.spyOn(refunds, 'insert').mockRejectedValueOnce(disk);
    const [first, second] = await Promise.allSettled([
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
    ]);
    expect(first).toStrictEqual({ status: 'rejected', reason: disk });
    expect(second).toMatchObject({
      status: 'fulfilled', value: { outcome: { kind: 'applied' }, record: { status: 'applied' } },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('concurrent first submits of two envelopes for one refund send one and answer the other from the record', async () => {
    send.mockImplementation(async ([sent]) => ({ kind: 'results', results: [{ ...applied, id: sent.id }] }));
    const answers = await Promise.allSettled([
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
      submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }),
    ]);
    expect(answers).toMatchObject([
      { status: 'fulfilled', value: { outcome: { kind: 'applied', duplicate: false } } },
      { status: 'fulfilled', value: { outcome: { kind: 'applied', duplicate: true } } },
    ]);
    expect(send.mock.calls).toStrictEqual([[[envelope]]]);
    expect(await refunds.find().exec()).toHaveLength(1);
  });
});

describe('a transport that reads refunds', () => {
  const readRefund = vi.fn<NonNullable<OrderRefundTransport['readRefund']>>();
  let transport: OrderRefundTransport;

  beforeEach(() => {
    readRefund.mockReset();
    transport = { send, readRefund };
  });

  /** A second pending refund of the order, which only an older till could make (#3250). */
  const leftByOlderTill = async (sent: OrderRefundEnvelope) => {
    const at = now();
    const { clientRefundId: id, orderId, sessionId, registerId } = sent.payload;
    const doc = await refunds.insert({ id, commandId: sent.id, orderId, sessionId, registerId, envelope: sent, status: 'pending', createdAt: at, updatedAt: at });
    return { record: doc.toJSON() };
  };

  const returned = { totalMinor: 600, byMethod: { card: 600 },
    refunds: [{ id: 'refund-A', paymentId: 'A', totalMinor: 600, state: 'Settled' }] };
  const owed = { paymentId: 'B', methodId: 'card', totalMinor: 400 };
  const partial = { ...returned, owed: [owed] };

  it('applies a send with two owed payments', async () => {
    const answer = { totalMinor: 500, byMethod: { card: 500 }, refunds: [{ ...returned.refunds[0], totalMinor: 500 }],
      owed: [{ ...owed, totalMinor: 300 }, { ...owed, paymentId: 'C', totalMinor: 200 }] };
    send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: answer }] });
    const { record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(record).toMatchObject({ status: 'applied', result: answer });
  });

  it.each([partial, returned])('without a read accepts balanced parts or a repriced complete refund %j', async (answer) => {
    send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: answer }] });
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(record).toMatchObject({ status: 'applied', result: answer });
  });

  it.each(['send', 'found'])('with a read keeps an unexplained short refund pending on %s', async (route) => {
    if (route === 'found') {
      send.mockRejectedValueOnce(new Error('offline'));
      await submitOrderRefund({ refunds, transport, envelope, now });
      readRefund.mockResolvedValueOnce({ kind: 'found', refund: returned });
    } else {
      send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: returned }] });
    }
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_total_differs' });
    expect(record).toMatchObject({ status: 'pending', updatedAt: firstAt });
    expect(record).not.toHaveProperty('result');
  });

  it.each(['send', 'found'])('records the returned and owed parts on %s', async (route) => {
    const duplicate = route === 'found';
    if (duplicate) {
      send.mockRejectedValueOnce(new Error('offline'));
      await submitOrderRefund({ refunds, transport, envelope, now });
      send.mockClear();
      readRefund.mockResolvedValueOnce({ kind: 'found', refund: partial });
    } else {
      send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: partial }] });
    }
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'applied', duplicate, refund: partial });
    expect(record).toMatchObject({ status: 'applied', duplicate, result: partial });
    expect(send).toHaveBeenCalledTimes(duplicate ? 0 : 1);
  });

  it('applies a cash refund whose total includes the rounding handed back', async () => {
    const rounded: OrderRefundEnvelope = { ...envelope, version: 2,
      payload: { ...envelope.payload, totalMinor: 1002, cashRoundingMinor: 2 } };
    const answer = { totalMinor: 1002, byMethod: { cash: 1002 }, refunds: [{ ...returned.refunds[0], totalMinor: 1002 }] };
    send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: answer }] });
    const { record } = await submitOrderRefund({ refunds, transport, envelope: rounded, now });
    expect(record).toMatchObject({ status: 'applied', result: answer });
  });

  it('compares the reading with the stored request, not with the one the retry passes', async () => {
    send.mockRejectedValueOnce(new Error('offline'));
    await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'found', refund: partial });
    const changed = { ...envelope, payload: { ...envelope.payload, totalMinor: 1100 } };
    const { record } = await submitOrderRefund({ refunds, transport, envelope: changed, now });
    expect(record).toMatchObject({ status: 'applied', result: partial, envelope: { payload: { totalMinor: 1000 } } });
  });

  it.each(['send', 'send without read', 'found'])('keeps a mismatched owed sum pending on %s', async (route) => {
    const answer = { ...returned, owed: [{ ...owed, totalMinor: 500 }] };
    if (route === 'found') {
      send.mockRejectedValueOnce(new Error('offline'));
      await submitOrderRefund({ refunds, transport, envelope, now });
      send.mockClear();
      readRefund.mockResolvedValueOnce({ kind: 'found', refund: answer });
    } else {
      send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: answer }] });
    }
    const { outcome, record } = await submitOrderRefund({ refunds, transport: route === 'send without read' ? { send } : transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_total_differs' });
    expect(record).toMatchObject({ status: 'pending', updatedAt: firstAt, envelope });
    expect(record).not.toHaveProperty('result');
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
    expect(send).toHaveBeenCalledTimes(route === 'found' ? 0 : 1);
  });

  it.each([
    ['G4', 'absent', 'refund_total_differs'], ['G5', 'throws', 'refund_read_failed'],
    ['G5', 'unknown', 'offline'], ['G5', 'found', 'refund_total_differs'],
  ] as const)('%s: stores resent before a read that answers %s', async (_row, kind, reason) => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, refund: returned }] });
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    const expected = { ...first.record, error: resentError };
    let atRead: unknown;
    readRefund.mockImplementationOnce(async () => {
      atRead = await stored();
      if (kind === 'throws') throw new Error('offline');
      if (kind === 'found') return { kind, refund: returned };
      if (kind === 'unknown') return { kind, reason: 'offline' };
      return { kind };
    });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(readRefund.mock.calls).toStrictEqual([[{ envelope, lastSentAt: secondAt }]]);
    expect(atRead).toStrictEqual(expected);
    expect(outcome).toStrictEqual({ kind: 'unknown', reason });
    expect(record).toStrictEqual({ ...expected, updatedAt: kind === 'absent' ? thirdAt : secondAt });
    const saved = await stored();
    expect(saved).toStrictEqual(record);
    expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
    expect(send).toHaveBeenCalledTimes(kind === 'absent' ? 2 : 1);
  });

  it('R1: sends a new refund once without reading', async () => {
    const { record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[envelope]]]);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R2: records a found refund as an applied duplicate without sending again', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'found', refund });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(readRefund.mock.contexts[0]).toBe(transport);
    expect(readRefund.mock.calls).toStrictEqual([[{ envelope, lastSentAt: firstAt }]]);
    expect(outcome).toStrictEqual({ kind: 'applied', duplicate: true, refund });
    expect(record).toMatchObject({ status: 'applied', duplicate: true, result: refund });
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R3: reads first and sends the stored envelope once when absent', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope: { ...envelope, attempt: 9 }, now });
    expect(readRefund.mock.calls).toStrictEqual([[{ envelope, lastSentAt: firstAt }]]);
    expect(readRefund.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[1]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
    expect(outcome).toStrictEqual({ kind: 'applied', duplicate: false, refund });
    expect(record).toMatchObject({ status: 'applied', duplicate: false, result: refund });
  });

  it('R4: stores a release as a rejection and sends a new envelope without reading again', async () => {
    send.mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] });
    await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'released', error });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'rejected', error });
    expect(record).toMatchObject({ status: 'rejected', error });
    expect(send).toHaveBeenCalledTimes(1);
    const next = await submitOrderRefund({ refunds, transport, envelope: nextEnvelope, now });
    expect(next.record).toMatchObject({ status: 'applied', commandId: nextEnvelope.id });
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[nextEnvelope]]]);
    expect(readRefund).toHaveBeenCalledTimes(1);
  });

  it('R5: returns the unknown reason and leaves the pending record unchanged', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'unknown', reason: 'ambiguous' });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'ambiguous' });
    expect(record).toStrictEqual(first.record);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R6: a thrown read leaves the pending record unchanged without a send', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockRejectedValueOnce(new Error('offline'));
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_read_failed' });
    expect(record).toStrictEqual(first.record);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R7: a found refund with inconsistent totals leaves the pending record unchanged without a send', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'found', refund: { ...refund, totalMinor: 999 } });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'bad_result' });
    expect(record).toStrictEqual(first.record);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R8: refuses another refund on the same order before inserting it', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    const second = submitOrderRefund({ refunds, transport, envelope: other, now });
    await expect(second).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(second).rejects.toHaveProperty('record', first.record);
    expect((await refunds.find().exec()).map((doc) => doc.toJSON())).toStrictEqual([first.record]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R9: a pending refund on another order does not block a send', async () => {
    const elsewhere = { ...other, payload: { ...other.payload, orderId: 'order-2' } };
    send.mockRejectedValueOnce(new Error('network'));
    await submitOrderRefund({ refunds, transport, envelope: elsewhere, now });
    const { record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[elsewhere]], [[envelope]]]);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R10: leaves an unsent record alone while another refund on the order is pending', async () => {
    send.mockResolvedValueOnce({ kind: 'unauthorized' }).mockRejectedValueOnce(new Error('network'));
    const unsent = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(unsent.record.status).toBe('unsent');
    const pending = await submitOrderRefund({ refunds, transport, envelope: other, now });
    const retry = submitOrderRefund({ refunds, transport, envelope, now });
    await expect(retry).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(retry).rejects.toHaveProperty('record', pending.record);
    expect((await refunds.findOne(unsent.record.id).exec())!.toJSON()).toStrictEqual(unsent.record);
    expect(send).toHaveBeenCalledTimes(2);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R11: concurrent refunds of one order send only the first when its answer is unknown', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const [first, second] = await Promise.allSettled([
      submitOrderRefund({ refunds, transport, envelope, now }),
      submitOrderRefund({ refunds, transport, envelope: other, now }),
    ]);
    expect(first).toMatchObject({ status: 'fulfilled', value: { outcome: { kind: 'unknown' }, record: { status: 'pending' } } });
    if (first.status !== 'fulfilled' || second.status !== 'rejected') throw new Error('Expected only the first refund to be submitted');
    expect(second.reason).toBeInstanceOf(RefundAnswerPendingError);
    expect(second.reason.record).toStrictEqual(first.value.record);
    expect(send.mock.calls).toStrictEqual([[[envelope]]]);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R12, B1: without readRefund another refund of the same order is refused', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope: other, now });
    const second = submitOrderRefund({ refunds, transport: { send }, envelope, now });
    await expect(second).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(second).rejects.toHaveProperty('record', record);
    expect(send.mock.calls).toStrictEqual([[[other]]]);
  });

  it('R13: a found refund counts on the session open when the answer lands', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    await submitOrderRefund({ refunds, transport, envelope, now });
    readRefund.mockResolvedValueOnce({ kind: 'found', refund });
    const { record } = await submitOrderRefund({ refunds, transport, envelope, now, openSessionId: () => 'session-2' });
    expect(record).toMatchObject({ status: 'applied', sessionId: 'session-1', appliedSessionId: 'session-2' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R14: the next read uses the time of the resend after absent', async () => {
    send.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
    readRefund.mockResolvedValueOnce({ kind: 'absent' }).mockResolvedValueOnce({ kind: 'unknown', reason: 'ambiguous' });
    await submitOrderRefund({ refunds, transport, envelope, now });
    const second = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(second.outcome.kind).toBe('unknown');
    expect(second.record).toMatchObject({ status: 'pending', updatedAt: secondAt });
    await submitOrderRefund({ refunds, transport, envelope, now });
    expect(readRefund.mock.calls).toStrictEqual([[{ envelope, lastSentAt: firstAt }], [{ envelope, lastSentAt: secondAt }]]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('R15: replays a stored rejection even while another refund on the order is pending', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] }).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    const pending = await submitOrderRefund({ refunds, transport, envelope: other, now });
    expect(pending.record.status).toBe('pending');
    const replay = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(replay.outcome).toStrictEqual({ kind: 'rejected', error });
    expect(replay.record).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(2);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R16: a found refund with a different total leaves the pending record unchanged without a send', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(first.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'found', refund: {
      totalMinor: 600, byMethod: { cash: 600 },
      refunds: [{ id: 'refund-1', paymentId: 'payment-1', totalMinor: 600, state: 'Settled' }],
    } });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_total_differs' });
    expect(record).toStrictEqual(first.record);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('R17: blocks a new envelope for a rejected refund while another refund on the order is pending', async () => {
    send.mockResolvedValueOnce({ kind: 'results', results: [rejected] }).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(first.record.status).toBe('rejected');
    const pending = await submitOrderRefund({ refunds, transport, envelope: other, now });
    expect(pending.record.status).toBe('pending');
    const retryEnvelope = { ...nextEnvelope, id: '019d0e2e-0000-7000-8000-000000000005' };
    const retry = submitOrderRefund({ refunds, transport, envelope: retryEnvelope, now });
    await expect(retry).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(retry).rejects.toHaveProperty('record', pending.record);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(2);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('R18: reads both pending refunds of one order with their own envelopes without resending', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await leftByOlderTill(other);
    expect(first.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'found', refund }).mockResolvedValueOnce({ kind: 'released', error });
    const found = await submitOrderRefund({ refunds, transport, envelope, now });
    const released = await submitOrderRefund({ refunds, transport, envelope: other, now });
    expect(found.record.status).toBe('applied');
    expect(released.record.status).toBe('rejected');
    expect(readRefund.mock.calls).toStrictEqual([
      [{ envelope: first.record.envelope, lastSentAt: firstAt }],
      [{ envelope: second.record.envelope, lastSentAt: secondAt }],
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each<{ kind: string; response: TransportOutcome }>([
    { kind: 'unauthorized', response: { kind: 'unauthorized' } },
    { kind: 'refused', response: { kind: 'refused', status: 403, reason: 'forbidden' } },
    { kind: 'needs_admin', response: needsAdmin },
    { kind: 'rejected', response: { kind: 'results', results: [rejected] } },
  ])('R19: handles $kind on resend after an absent read', async ({ kind, response }) => {
    send.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(response);
    const first = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(first.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome.kind).toBe(kind);
    if (kind === 'rejected') {
      expect(record).toMatchObject({ status: 'rejected', error });
    } else if (kind === 'needs_admin') {
      expect(record).toMatchObject({ status: 'pending', error: { code: 'needs_admin' } });
    } else {
      expect(record.status).toBe('pending');
      expect(record).not.toHaveProperty('error');
      await expect(submitOrderRefund({ refunds, transport, envelope: other, now })).rejects.toBeInstanceOf(RefundAnswerPendingError);
    }
    expect(readRefund.mock.calls).toStrictEqual([[{ envelope, lastSentAt: firstAt }]]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
  });

  it('R20: resends only the requested refund when both pending refunds read absent', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await leftByOlderTill(other);
    expect(first.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'absent' }).mockResolvedValueOnce({ kind: 'absent' });
    await submitOrderRefund({ refunds, transport, envelope, now });
    expect(readRefund.mock.calls).toStrictEqual([
      [{ envelope: first.record.envelope, lastSentAt: firstAt }],
      [{ envelope: second.record.envelope, lastSentAt: secondAt }],
    ]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
    expect((await refunds.findOne(second.record.id).exec())!.toJSON()).toStrictEqual(second.record);
  });

  it.each([
    { kind: 'unknown', reason: 'x' },
    { kind: 'found', refund },
    { kind: 'released', error },
    { kind: 'throws' },
  ] as const)('R21: leaves both refunds pending when the other read is $kind', async (reading) => {
    send.mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await leftByOlderTill(other);
    expect(first.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    if (reading.kind === 'throws') readRefund.mockRejectedValueOnce(new Error('network'));
    else readRefund.mockResolvedValueOnce(reading);
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_answer_pending' });
    expect(record).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect((await refunds.findOne(second.record.id).exec())!.toJSON()).toStrictEqual(second.record);
  });
});

/** A store's `rejected` answer to `sent`, with the raw value of its `released` mark when one is given. */
const rejection = (sent: OrderRefundEnvelope, error: CommandError, ...mark: unknown[]): TransportOutcome => ({ kind: 'results', results: [
  { id: sent.id, status: 'rejected', error, ...(mark.length ? { released: mark[0] } : {}) } as CommandResult,
] });
const parkedAs = (reason: string): TransportOutcome => ({ kind: 'retry', reason: `needs_admin:${reason}`,
  needsAdmin: { id: envelope.id, reason, message: 'Ask a manager.' } });
const forbidden: CommandError = { code: 'forbidden', message: 'You may not refund.' };
const stored = async (id = envelope.payload.clientRefundId) => (await refunds.findOne(id).exec())!.toJSON();
const allStored = async () => (await refunds.find().exec()).map((doc) => doc.toJSON());

describe('a rejected answer to a resend (#3250)', () => {
  const readRefund = vi.fn<NonNullable<OrderRefundTransport['readRefund']>>();
  const submit = (sent = envelope, read = false) =>
    submitOrderRefund({ refunds, transport: read ? { send, readRefund } : { send }, envelope: sent, now });
  /** The first send: parked by the store with `reason`, or its answer lost. */
  const first = async (reason: string | null) => {
    if (reason === null) send.mockRejectedValueOnce(new Error('network'));
    else send.mockResolvedValueOnce(parkedAs(reason));
    const { record } = await submit();
    expect(record.status).toBe('pending');
    return record;
  };
  const stuck = { kind: 'needs_admin', reason: 'resend_rejected', message: forbidden.message };
  const stuckError = (at: string) => ({ code: 'needs_admin', message: forbidden.message, data: { reason: 'resend_rejected', at } });

  beforeEach(() => { readRefund.mockReset(); });

  it.each([
    ['a refund parked for a manager, resent by a cashier without the right and answered forbidden, stays parked, and a second refund of the order is never sent', 'compensation_failed'],
    ['a refund whose first answer was lost, resent by a cashier without the right and answered forbidden, stays parked, and a second refund of the order is never sent', null],
    ['F8: a refund parked with session_closed, resent by a cashier without the right and answered forbidden, stays parked, and a second refund of the order is never sent', 'session_closed'],
  ])('%s', async (_name, reason) => {
    await first(reason);
    send.mockResolvedValueOnce(rejection(envelope, forbidden));
    const { outcome, record } = await submit();
    expect.soft(outcome.kind).toBe('needs_admin');
    expect.soft(record).toMatchObject({ status: 'pending', error: { code: 'needs_admin' } });
    if (reason === 'session_closed') {
      expect.soft(outcome).toStrictEqual(resent);
      expect.soft(record.error).toStrictEqual(resentError);
      expect.soft(record.updatedAt).toBe(secondAt);
      expect.soft(refundNeedsAdminLine(String((await stored()).error?.data?.reason))).not.toContain('Not paid');
    }
    const later = await Promise.allSettled([submit(other), submit(nextEnvelope)]);
    expect.soft(later.map((answer) => answer.status === 'rejected' && answer.reason instanceof RefundAnswerPendingError)).toStrictEqual([true, true]);
    expect.soft(await allStored()).toStrictEqual([record]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
  });

  it.each(['none', 'unsent', 'replaced'])('A1: a rejected answer to a first send is final without a mark (%s)', async (before) => {
    if (before !== 'none') {
      send.mockResolvedValueOnce(before === 'unsent' ? { kind: 'unauthorized' } : rejection(envelope, error));
      await submit();
    }
    const sent = before === 'replaced' ? nextEnvelope : envelope;
    send.mockResolvedValueOnce(rejection(sent, forbidden));
    const { outcome, record } = await submit(sent);
    expect(outcome).toStrictEqual({ kind: 'rejected', error: forbidden });
    expect(record).toMatchObject({ status: 'rejected', commandId: sent.id });
    expect(record.error).toStrictEqual(forbidden);
  });

  it('A2: a marked rejected answer to a first send is final', async () => {
    send.mockResolvedValueOnce(rejection(envelope, forbidden, true));
    const { outcome, record } = await submit();
    expect(outcome).toMatchObject({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
  });

  it('A4/F1/G6: an unmarked rejection keeps the first message even with a long refusal', async () => {
    const parked = await first('session_closed');
    const message = 'x'.repeat(NEEDS_ADMIN_MESSAGE_MAX);
    send.mockResolvedValueOnce(rejection(envelope, { ...forbidden, message: message + '!' }));
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual(resent);
    expect(record).toStrictEqual({ ...parked, error: resentError });
    const saved = await stored();
    expect(saved).toStrictEqual(record);
    expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(['compensation_failed', 'resend_rejected'])('A3/F2: an unmarked rejected answer leaves a refund parked as %s unchanged', async (reason) => {
    const parked = await first(reason);
    send.mockResolvedValueOnce(rejection(envelope, forbidden));
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason, message: 'Ask a manager.' });
    expect(record).toStrictEqual(parked);
    expect(await stored()).toStrictEqual(parked);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(['compensation_failed', 'session_closed'])('A5/F6: a marked rejected answer ends a refund parked as %s', async (reason) => {
    await first(reason);
    send.mockResolvedValueOnce(rejection(envelope, forbidden, true))
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: other.id }] });
    const { outcome, record } = await submit();
    expect(outcome).toMatchObject({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
    expect((await submit(other)).record.status).toBe('applied');
  });

  it('A6/F4: an unmarked rejected answer parks a refund whose first answer was lost', async () => {
    const lost = await first(null);
    send.mockResolvedValueOnce(rejection(envelope, forbidden));
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual(stuck);
    expect(record).toStrictEqual({ ...lost, error: stuckError(secondAt), updatedAt: secondAt });
    expect(await stored()).toStrictEqual(record);
  });

  it('A6: cuts the message of the store to what a needs_admin message may hold', async () => {
    await first(null);
    send.mockResolvedValueOnce(rejection(envelope, { code: 'forbidden', message: 'x'.repeat(NEEDS_ADMIN_MESSAGE_MAX + 1) }));
    const { outcome, record } = await submit();
    const message = 'x'.repeat(NEEDS_ADMIN_MESSAGE_MAX);
    expect(outcome).toStrictEqual({ ...stuck, message });
    expect(record.error?.message).toBe(message);
  });

  it('A7: a marked rejected answer ends a refund whose first answer was lost', async () => {
    await first(null);
    send.mockResolvedValueOnce(rejection(envelope, forbidden, true));
    const { outcome, record } = await submit();
    expect(outcome).toMatchObject({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
  });

  it.each([false, 'true', 1, null])('A8: released %j is no mark', async (mark) => {
    const lost = await first(null);
    send.mockResolvedValue(rejection(envelope, forbidden, mark));
    const second = await submit();
    expect(second.outcome).toStrictEqual(stuck);
    expect(second.record).toStrictEqual({ ...lost, error: stuckError(secondAt), updatedAt: secondAt });
    const third = await submit();
    expect(third.outcome).toStrictEqual(stuck);
    expect(third.record).toStrictEqual(second.record);
  });

  it('A9: an unmarked rejected answer after an absent read in the same call is final for a refund that is not parked', async () => {
    await first(null);
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    send.mockResolvedValueOnce(rejection(envelope, forbidden));
    const { outcome, record } = await submit(envelope, true);
    expect(outcome).toStrictEqual({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
  });

  it('A9: an absent read in an earlier call frees nothing', async () => {
    await first(null);
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    send.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(rejection(envelope, forbidden));
    await submit(envelope, true);
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual(stuck);
    expect(record.status).toBe('pending');
  });

  it.each(['compensation_failed', 'session_closed'])('A10/F7: an absent read does not free a refund parked as %s', async (reason) => {
    const parked = await first(reason);
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    let atSend: unknown;
    send.mockImplementationOnce(async () => { atSend = await stored(); return rejection(envelope, forbidden); });
    const { outcome, record } = await submit(envelope, true);
    // The till stamps updatedAt before the send, for the next read's lastSentAt (R14).
    expect(atSend).toStrictEqual({ ...parked, updatedAt: thirdAt, error: reason === 'session_closed' ? resentError : parked.error });
    if (reason === 'session_closed') {
      expect(outcome).toStrictEqual(resent);
      expect(record).toStrictEqual(atSend);
      const saved = await stored();
      expect(saved).toStrictEqual(record);
      expect(refundNeedsAdminLine(String(saved.error?.data?.reason))).not.toContain('Not paid');
    } else {
      expect(outcome).toStrictEqual({ kind: 'needs_admin', reason, message: 'Ask a manager.' });
      expect(record).toStrictEqual(atSend);
    }
  });

  it('A11: a marked rejected answer after an absent read ends a parked refund', async () => {
    await first('compensation_failed');
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    send.mockResolvedValueOnce(rejection(envelope, forbidden, true));
    const { outcome, record } = await submit(envelope, true);
    expect(outcome).toMatchObject({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
  });

  it.each([null, 'compensation_failed'])('A12: a released reading ends a pending refund (parked as %s) without a send', async (reason) => {
    await first(reason);
    readRefund.mockResolvedValueOnce({ kind: 'released', error: forbidden });
    const { outcome, record } = await submit(envelope, true);
    expect(outcome).toStrictEqual({ kind: 'rejected', error: forbidden });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(forbidden);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['applied', 'duplicate'] as const)('A13: a refund the till parked itself settles on %s', async (status) => {
    await first(null);
    send.mockResolvedValueOnce(rejection(envelope, forbidden))
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, status }] });
    expect((await submit()).outcome.kind).toBe('needs_admin');
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'applied', refund, duplicate: status === 'duplicate' });
    expect(record).toMatchObject({ status: 'applied', result: refund });
    expect(record).not.toHaveProperty('error');
  });

  it.each([
    [null, 'compensation_failed'], ['session_closed', 'session_closed'],
  ] as const)('A14/F5: after %s and a rejected resend, the refund takes the new %s marker', async (before, reason) => {
    await first(before);
    send.mockResolvedValueOnce(rejection(envelope, forbidden)).mockResolvedValueOnce(parkedAs(reason));
    expect((await submit()).outcome).toStrictEqual(before === 'session_closed' ? resent : stuck);
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason, message: 'Ask a manager.' });
    expect(record.status).toBe('pending');
    expect(record.error).toStrictEqual({ code: 'needs_admin', message: 'Ask a manager.',
      data: { reason, at: record.updatedAt } });
  });

  it.each(['status', 'command'])('A15: a record whose %s changed during the resend is returned as it is', async (what) => {
    await first('compensation_failed');
    let injected: unknown;
    send.mockImplementationOnce(async () => {
      const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
      injected = (await doc.incrementalModify((record) => what === 'status'
        ? { ...record, status: 'applied', result: refund, duplicate: false }
        : { ...record, commandId: nextEnvelope.id, envelope: nextEnvelope })).toJSON();
      return rejection(envelope, forbidden);
    });
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'rejected', error: forbidden });
    expect(record).toStrictEqual(injected);
  });

  it.each([{}, { reason: '' }])('F3: names resend_rejected without changing a marker with data %j', async (data) => {
    await first('compensation_failed');
    const doc = (await refunds.findOne(envelope.payload.clientRefundId).exec())!;
    await doc.incrementalModify((record) => ({ ...record, error: { code: 'needs_admin', message: 'Old marker.', data } }));
    const before = await stored();
    send.mockResolvedValueOnce(rejection(envelope, forbidden));
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason: 'resend_rejected', message: 'Old marker.' });
    expect(record).toStrictEqual(before);
    expect(await stored()).toStrictEqual(before);
  });
});

describe('one unanswered refund holds its order on every store (#3250)', () => {
  const readRefund = vi.fn<NonNullable<OrderRefundTransport['readRefund']>>();
  const submit = (sent: OrderRefundEnvelope, read = false) =>
    submitOrderRefund({ refunds, transport: read ? { send, readRefund } : { send }, envelope: sent, now });

  beforeEach(() => { readRefund.mockReset(); });

  it.each([
    ['B1', 'parked', false], ['B1', 'lost', false], ['B2', 'parked', true], ['B2', 'lost', true],
  ] as const)('%s: refuses another refund of the order while one is %s (read: %s)', async (_row, state, read) => {
    if (state === 'lost') send.mockRejectedValueOnce(new Error('network'));
    else send.mockResolvedValueOnce(needsAdmin);
    const { record } = await submit(envelope, read);
    const second = submit(other, read);
    await expect(second).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(second).rejects.toHaveProperty('record', record);
    expect(await allStored()).toStrictEqual([record]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('B3: resends the same command of the pending refund', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    await submit(envelope);
    expect((await submit(envelope)).record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
  });

  it('B4: sends a refund of another order', async () => {
    const elsewhere = { ...other, payload: { ...other.payload, orderId: 'order-2' } };
    send.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: elsewhere.id }] });
    await submit(envelope);
    expect((await submit(elsewhere)).record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[elsewhere]]]);
  });

  it.each(['applied', 'rejected'])('B5: a refund waiting in the queue is sent after the first settles %s', async (status) => {
    let settle!: (outcome: TransportOutcome) => void;
    send.mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }))
      .mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: other.id }] });
    const first = submit(envelope);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const second = submit(other);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(send).toHaveBeenCalledTimes(1);
    settle(status === 'applied' ? { kind: 'results', results: [applied] } : rejection(envelope, forbidden));
    expect((await first).record.status).toBe(status);
    expect((await second).record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[other]]]);
  });

  it('B6: two refunds of one order at the same moment are never in flight together', async () => {
    let running = 0, most = 0;
    send.mockImplementation(async ([sent]) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      running--;
      return { kind: 'results', results: [{ ...applied, id: sent.id }] };
    });
    const answers = await Promise.all([submit(envelope), submit(other)]);
    expect(answers.map(({ record }) => record.status)).toStrictEqual(['applied', 'applied']);
    expect(most).toBe(1);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[other]]]);
  });

  it.each([false, true])('B7: refuses a new command of a rejected refund while another refund is pending (read: %s)', async (read) => {
    send.mockResolvedValueOnce(rejection(envelope, forbidden)).mockRejectedValueOnce(new Error('network'));
    await submit(envelope, read);
    const { record } = await submit(other, read);
    const before = await allStored();
    const retry = submit({ ...nextEnvelope, id: '019d0e2e-0000-7000-8000-000000000005' }, read);
    await expect(retry).rejects.toBeInstanceOf(RefundAnswerPendingError);
    await expect(retry).rejects.toHaveProperty('record', record);
    expect(await allStored()).toStrictEqual(before);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('a refund is not sent again when the order has had another refund (#3417)', () => {
  const readRefund = vi.fn<NonNullable<OrderRefundTransport['readRefund']>>();
  const readRefundedSince = vi.fn<NonNullable<OrderRefundTransport['readRefundedSince']>>();
  const message = 'This refund was not sent, because the order has had another refund in the meantime. Look at the order, and make the refund again if it is still owed.';
  const outcomeSince = { kind: 'refunded_since', message }, errorSince = { code: 'refunded_since', message };
  const wire = { ...envelope.payload, totalMinor: 100000 } as unknown as OrderRefundWire;
  const refused: TransportOutcome = { kind: 'refused', status: 403, reason: 'cannot_create' };
  const submit = (sent = envelope, sentWire?: OrderRefundWire) =>
    submitOrderRefund({ refunds, transport: { send, readRefund, readRefundedSince }, envelope: sent, wire: sentWire, now });
  /** The first send: refused, so the record is `unsent`. */
  const unsent = async () => {
    send.mockResolvedValueOnce(refused);
    const { record } = await submit(envelope, wire);
    expect(record.status).toBe('unsent');
    return record;
  };
  /** The first send: its answer lost, or parked with `reason`. */
  const pending = async (reason?: string) => {
    if (reason === undefined) send.mockRejectedValueOnce(new Error('network'));
    else send.mockResolvedValueOnce(parkedAs(reason));
    const { record } = await submit();
    expect(record.status).toBe('pending');
    return record;
  };
  /** A second pending refund of the order, which only an older till could make (#3250). */
  const addOther = async () => {
    const { clientRefundId: id, orderId, sessionId, registerId } = other.payload;
    const doc = await refunds.insert({ id, commandId: other.id, orderId, sessionId, registerId, envelope: other,
      status: 'pending', createdAt: firstAt, updatedAt: firstAt });
    return doc.toJSON();
  };
  /** Every status the record has from now on, the current one first. */
  const watch = async () => {
    const statuses: string[] = [];
    const doc = await refunds.findOne(envelope.payload.clientRefundId).exec(true);
    const subscription = doc.$.subscribe(({ status }) => { statuses.push(status); });
    return { statuses, stop: () => subscription.unsubscribe() };
  };

  beforeEach(() => { readRefund.mockReset(); readRefundedSince.mockReset(); });

  it('H1: does not send an unsent refund, and asks about the stored envelope', async () => {
    const before = await unsent();
    const { statuses, stop } = await watch();
    readRefundedSince.mockResolvedValueOnce('yes');
    const { outcome, record } = await submit(envelope, { ...wire, totalMinor: 99999 });
    await vi.waitFor(() => expect(statuses.length).toBeGreaterThan(1));
    stop();
    expect(statuses).toStrictEqual(['unsent', 'unsent']);
    expect(outcome).toStrictEqual(outcomeSince);
    expect(record).toStrictEqual({ ...before, error: errorSince, updatedAt: thirdAt });
    expect(await stored()).toStrictEqual(record);
    expect(readRefundedSince.mock.calls).toStrictEqual([[{ envelope: { ...envelope, wire } }]]);
    expect(readRefund).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => ReturnType<typeof readRefundedSince>, object]>([
    ['unknown', async () => 'unknown', { kind: 'unknown', reason: 'order_unread' }],
    ['a rejected promise', async () => { throw new Error('x'); }, { kind: 'unknown', reason: 'order_unread' }],
    ['a synchronous throw', () => { throw new Error('x'); }, { kind: 'unknown', reason: 'order_unread' }],
    ['unauthorized', async () => 'unauthorized', { kind: 'unauthorized' }],
  ])('H2: sends and writes nothing on %s', async (_, ask, expected) => {
    const before = await unsent();
    const { statuses, stop } = await watch();
    readRefundedSince.mockImplementationOnce(ask);
    const { outcome, record } = await submit();
    stop();
    expect(outcome).toStrictEqual(expected);
    expect(record).toStrictEqual(before);
    expect(await stored()).toStrictEqual(before);
    expect(statuses).toStrictEqual(['unsent']);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['none', 'unsent', 'rejected'])('H3: a new command does not ask (record before: %s)', async (before) => {
    if (before === 'unsent') await unsent();
    if (before === 'rejected') {
      send.mockResolvedValueOnce(rejection(envelope, forbidden));
      expect((await submit()).record.status).toBe('rejected');
    }
    send.mockResolvedValueOnce({ kind: 'results', results: [{ ...applied, id: nextEnvelope.id }] });
    expect((await submit(nextEnvelope)).record.status).toBe('applied');
    expect(readRefundedSince).not.toHaveBeenCalled();
    expect(readRefund).not.toHaveBeenCalled();
  });

  it('L2: frees a refund whose answer was lost, without a send or another read', async () => {
    const before = await pending();
    readRefund.mockResolvedValueOnce({ kind: 'absent', refundedSince: true });
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual(outcomeSince);
    expect(record).toStrictEqual({ ...before, status: 'unsent', error: errorSince, updatedAt: secondAt });
    expect(await stored()).toStrictEqual(record);
    expect(readRefund).toHaveBeenCalledTimes(1);
    expect(readRefundedSince).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['resend_rejected', 'session_closed'])('H4: a refund parked as %s stays parked', async (reason) => {
    const parked = await pending(reason);
    readRefund.mockResolvedValueOnce({ kind: 'absent', refundedSince: true });
    const { outcome, record } = await submit();
    // A session_closed reason becomes `resent` before the read, as on every resend.
    const closed = reason === 'session_closed';
    expect(outcome).toStrictEqual(closed ? resent : { kind: 'needs_admin', reason, message: 'Ask a manager.' });
    expect(record).toStrictEqual(closed ? { ...parked, error: resentError } : parked);
    expect(await stored()).toStrictEqual(record);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['unknown', 'absent'] as const)('H5: looks at the other pending refund first (it reads %s)', async (kind) => {
    const before = await pending();
    const second = await addOther();
    readRefund.mockResolvedValueOnce({ kind: 'absent', refundedSince: true })
      .mockResolvedValueOnce(kind === 'unknown' ? { kind, reason: 'x' } : { kind });
    const { outcome, record } = await submit();
    if (kind === 'unknown') {
      expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_answer_pending' });
      expect(record).toStrictEqual(before);
    } else {
      expect(outcome).toStrictEqual(outcomeSince);
      expect(record).toMatchObject({ status: 'unsent', error: errorSince });
    }
    expect(await stored()).toStrictEqual(record);
    expect(await stored(second.id)).toStrictEqual(second);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('H6: does not ask while another refund of the order is pending', async () => {
    const before = await unsent();
    await addOther();
    await expect(submit()).rejects.toBeInstanceOf(RefundAnswerPendingError);
    expect(readRefundedSince).not.toHaveBeenCalled();
    expect(await stored()).toStrictEqual(before);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('H7: is still not sent after a restart', async () => {
    await db.remove();
    const options = { name: `refund${Math.random().toString(36).slice(2)}`, multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) };
    db = await createRxDatabase(options);
    refunds = await addPosRefundCollection(db);
    await pending();
    readRefund.mockResolvedValueOnce({ kind: 'absent', refundedSince: true });
    const { record: before } = await submit();
    await db.close();
    db = await createRxDatabase(options);
    refunds = await addPosRefundCollection(db);
    expect(await stored()).toStrictEqual(before);
    expect(before).toMatchObject({ status: 'unsent', error: errorSince });
    readRefundedSince.mockResolvedValueOnce('yes');
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual(outcomeSince);
    expect(record).toMatchObject({ status: 'unsent', error: errorSince });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('H8: sends once when the order has had no other refund, and a refusal leaves it unsent again', async () => {
    await unsent();
    const { statuses, stop } = await watch();
    readRefundedSince.mockResolvedValueOnce('no');
    send.mockResolvedValueOnce(refused);
    const { outcome, record } = await submit();
    await vi.waitFor(() => expect(statuses.length).toBeGreaterThan(2));
    stop();
    expect(statuses).toStrictEqual(['unsent', 'pending', 'unsent']);
    expect(outcome).toStrictEqual(refused);
    expect(record).toMatchObject({ status: 'unsent', error: { code: 'refused' } });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toStrictEqual(send.mock.calls[0]);
  });

  it.each([
    ['unsent', 'status'], ['unsent', 'command'], ['pending', 'status'], ['pending', 'command'],
  ])('H9: a record that was %s and whose %s changed during the read is left as it is', async (before, what) => {
    await (before === 'unsent' ? unsent() : pending());
    let injected: unknown;
    const change = async () => {
      const doc = await refunds.findOne(envelope.payload.clientRefundId).exec(true);
      injected = (await doc.incrementalModify((record) => what === 'status'
        ? { ...record, status: 'applied', result: refund, duplicate: false }
        : { ...record, commandId: nextEnvelope.id, envelope: nextEnvelope })).toJSON();
    };
    readRefundedSince.mockImplementationOnce(async () => { await change(); return 'yes'; });
    readRefund.mockImplementationOnce(async () => { await change(); return { kind: 'absent', refundedSince: true }; });
    const { record } = await submit();
    expect(injected).toBeDefined();
    expect(record).toStrictEqual(injected);
    expect(await stored()).toStrictEqual(injected);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
