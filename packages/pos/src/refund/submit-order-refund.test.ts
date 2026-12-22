// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { CommandError, CommandResult, OrderRefundEnvelope, OrderRefundResult, OrderRefundWire } from '@tallyui/core';
import type { CommandTransport, TransportOutcome } from '../outbox/types';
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

  it('stores a pending needs_admin marker and round-trips it through the version 2 schema', async () => {
    send.mockResolvedValue(needsAdmin);
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'needs_admin', reason: 'session_closed', message: 'Ask a manager.' });
    expect(record.status).toBe('pending');
    expect(record.updatedAt).toBe(secondAt);
    expect(record.error).toStrictEqual({ code: 'needs_admin', message: 'Ask a manager.',
      data: { reason: 'session_closed', at: record.updatedAt } });
    expect(posRefundSchema.version).toBe(2);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
  });

  it('preserves the stored marker through in_progress and a thrown transport on Check again', async () => {
    send.mockResolvedValueOnce(needsAdmin)
      .mockResolvedValueOnce({ kind: 'retry', reason: 'status_409' })
      .mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual({ kind: 'unknown', reason: 'status_409' });
    expect(second.record).toStrictEqual(first.record);
    const third = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(third.outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(third.record).toStrictEqual(first.record);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]], [[envelope]]]);
  });

  it.each([
    { kind: 'refused', status: 403, reason: 'forbidden' },
    { kind: 'unauthorized' },
  ] as const)('preserves a parked refund after $kind and blocks a new envelope', async (response) => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce(response);
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(second.outcome).toStrictEqual(response);
    expect(second.record.status).toBe('pending');
    expect(second.record.error).toStrictEqual(first.record.error);
    expect(second.record.updatedAt).toBe(first.record.updatedAt);
    expect(second.record).toStrictEqual(first.record);
    await expect(submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }))
      .rejects.toBeInstanceOf(RefundAnswerPendingError);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[envelope]]]);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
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

  it('settles a parked refund on rejected and replaces the marker with the server error', async () => {
    send.mockResolvedValueOnce(needsAdmin).mockResolvedValueOnce({ kind: 'results', results: [rejected] });
    await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'rejected', error });
    expect(record.status).toBe('rejected');
    expect(record.error).toStrictEqual(error);
    expect(send).toHaveBeenNthCalledWith(2, [envelope]);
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
    const answers = await settled;
    const fulfilled = answers.filter((answer) => answer.status === 'fulfilled');
    const failed = answers.filter((answer) => answer.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(RefundAnswerPendingError);
    expect(send).toHaveBeenCalledTimes(2);
    const sentEnvelope = answers[0].status === 'fulfilled' ? nextEnvelope : otherEnvelope;
    expect((await refunds.findOne(envelope.payload.clientRefundId).exec())!.toJSON().commandId).toBe(sentEnvelope.id);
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

  it('concurrent first submits of two envelopes for one refund send one and refuse the other', async () => {
    send.mockImplementation(async ([sent]) => ({ kind: 'results', results: [{ ...applied, id: sent.id }] }));
    const answers = await Promise.allSettled([
      submitOrderRefund({ refunds, transport: { send }, envelope, now }),
      submitOrderRefund({ refunds, transport: { send }, envelope: nextEnvelope, now }),
    ]);
    const fulfilled = answers.filter((answer) => answer.status === 'fulfilled');
    const failed = answers.filter((answer) => answer.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0].value.outcome.kind).toBe('applied');
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(RefundAnswerPendingError);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await refunds.find().exec()).toHaveLength(1);
  });
});

describe('a transport that reads refunds', () => {
  const other = { ...nextEnvelope, payload: { ...envelope.payload, clientRefundId: '019d0e2e-0000-7000-8000-000000000004' } };
  const readRefund = vi.fn<NonNullable<OrderRefundTransport['readRefund']>>();
  let transport: OrderRefundTransport;

  beforeEach(() => {
    readRefund.mockReset();
    transport = { send, readRefund };
  });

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

  it('R12: without readRefund another refund of the same order is sent normally', async () => {
    send.mockRejectedValueOnce(new Error('network'));
    await submitOrderRefund({ refunds, transport: { send }, envelope: other, now });
    const { record } = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    expect(record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[other]], [[envelope]]]);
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
    send.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope: other, now });
    expect(first.record.status).toBe('pending');
    expect(second.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'found', refund }).mockResolvedValueOnce({ kind: 'released', error });
    const found = await submitOrderRefund({ refunds, transport, envelope, now });
    const released = await submitOrderRefund({ refunds, transport, envelope: other, now });
    expect(found.record.status).toBe('applied');
    expect(released.record.status).toBe('rejected');
    expect(readRefund.mock.calls).toStrictEqual([
      [{ envelope: first.record.envelope, lastSentAt: firstAt }],
      [{ envelope: second.record.envelope, lastSentAt: secondAt }],
    ]);
    expect(send).toHaveBeenCalledTimes(2);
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
    send.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope: other, now });
    expect(first.record.status).toBe('pending');
    expect(second.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'absent' }).mockResolvedValueOnce({ kind: 'absent' });
    await submitOrderRefund({ refunds, transport, envelope, now });
    expect(readRefund.mock.calls).toStrictEqual([
      [{ envelope: first.record.envelope, lastSentAt: firstAt }],
      [{ envelope: second.record.envelope, lastSentAt: secondAt }],
    ]);
    expect(send.mock.calls).toStrictEqual([[[envelope]], [[other]], [[envelope]]]);
    expect((await refunds.findOne(second.record.id).exec())!.toJSON()).toStrictEqual(second.record);
  });

  it.each([
    { kind: 'unknown', reason: 'x' },
    { kind: 'found', refund },
    { kind: 'released', error },
    { kind: 'throws' },
  ] as const)('R21: leaves both refunds pending when the other read is $kind', async (reading) => {
    send.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
    const first = await submitOrderRefund({ refunds, transport: { send }, envelope, now });
    const second = await submitOrderRefund({ refunds, transport: { send }, envelope: other, now });
    expect(first.record.status).toBe('pending');
    expect(second.record.status).toBe('pending');
    readRefund.mockResolvedValueOnce({ kind: 'absent' });
    if (reading.kind === 'throws') readRefund.mockRejectedValueOnce(new Error('network'));
    else readRefund.mockResolvedValueOnce(reading);
    const { outcome, record } = await submitOrderRefund({ refunds, transport, envelope, now });
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'refund_answer_pending' });
    expect(record).toStrictEqual(first.record);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await refunds.findOne(first.record.id).exec())!.toJSON()).toStrictEqual(first.record);
    expect((await refunds.findOne(second.record.id).exec())!.toJSON()).toStrictEqual(second.record);
  });
});
