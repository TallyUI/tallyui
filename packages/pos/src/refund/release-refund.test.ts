// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { OrderRefundEnvelope, OrderRefundResult } from '@tallyui/core';
import type { LogEntry } from '../logging';
import type { TransportOutcome } from '../outbox/types';
import { closeSession, ensureRegister, openSession, registerFactsLogger, writeClosure } from '../register';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { addPosRefundCollection } from './open';
import type { PosRefund, PosRefundCollection } from './pos-refund';
import { releaseRefund } from './release-refund';
import { submitOrderRefund, type OrderRefundTransport } from './submit-order-refund';

const id = '019d0e2e-0000-7000-8000-000000000002';
const envelope: OrderRefundEnvelope = {
  id: '019d0e2e-0000-7000-8000-000000000001', type: 'order.refund', version: 1,
  createdAt: '2026-12-24T10:00:00.000Z', deviceId: 'till-1', attempt: 1,
  payload: {
    clientRefundId: id, orderId: 'order-1', lines: [{ orderLineId: 'line-1', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 1000, destination: 'cash', reason: 'Returned item',
    registerId: 'register-1', sessionId: 'session-1', createdAt: '2026-12-24T10:00:00.000Z',
  },
};
/** A new refund of the same order. */
const other: OrderRefundEnvelope = { ...envelope, id: '019d0e2e-0000-7000-8000-000000000003',
  payload: { ...envelope.payload, clientRefundId: '019d0e2e-0000-7000-8000-000000000004' } };
const refund: OrderRefundResult = {
  totalMinor: 1000, byMethod: { cash: 1000 }, refunds: [{ id: 'refund-1', paymentId: 'payment-1', totalMinor: 1000, state: 'Settled' }],
};
const firstAt = '2026-12-24T10:00:00.000Z';
const releasedAt = '2026-12-24T11:00:00.000Z';
const marker = { code: 'needs_admin', message: 'Ask a manager.', data: { reason: 'compensation_failed', at: firstAt } };
const facts: LogEntry[] = [];
/** Runs while the fact is written, which is inside the release's claim. */
let onFact: (() => void) | undefined;
let db: RxDatabase;
let refunds: PosRefundCollection;
let send: ReturnType<typeof vi.fn<OrderRefundTransport['send']>>;

beforeEach(async () => {
  db = await createRxDatabase({
    name: `release${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await addPosRefundCollection(db);
  refunds = db.pos_refunds;
  send = vi.fn<OrderRefundTransport['send']>().mockImplementation(async ([sent]) => ({ kind: 'results', results: [{ id: sent.id, status: 'applied', refund }] }));
  facts.length = 0;
  onFact = undefined;
  registerFactsLogger.addSink({ id: 'release-test', levels: ['warn'], write: (entry) => { facts.push(entry); onFact?.(); } });
});
afterEach(async () => {
  registerFactsLogger.removeSink('release-test');
  await db.remove();
});

const put = async (over: Partial<PosRefund> = { error: marker }) => {
  const { orderId, sessionId, registerId } = envelope.payload;
  await refunds.insert({ id, commandId: envelope.id, orderId, sessionId, registerId, envelope, status: 'pending', createdAt: firstAt, updatedAt: firstAt, ...over });
};
/** The whole stored row, with RxDB's own revision and write time. */
const raw = async () => (await refunds.findOne(id).exec())?.toJSON(true);
const release = (over: Partial<Parameters<typeof releaseRefund>[0]> = {}) => releaseRefund({
  refunds, id, commandId: envelope.id, reason: '  Not at the provider ', approvedBy: '8', approvedByName: 'Sam',
  sessionId: 'session-9', registerId: 'register-9', currency: 'EUR', now: () => releasedAt, ...over,
});
const submit = (sent = envelope, transport: Partial<OrderRefundTransport> = {}) =>
  submitOrderRefund({ refunds, transport: { send, ...transport }, envelope: sent });
const releasedData = {
  refundId: id, commandId: envelope.id, orderId: 'order-1', amountMinor: 1000, reason: 'Not at the provider',
};

describe('releaseRefund (#3250)', () => {
  it('C1: writes the fact first, then ends the parked refund, and sends nothing', async () => {
    await put();
    const doc = (await refunds.findOne(id).exec())!;
    let atFact: string | undefined;
    onFact = () => { atFact = doc.getLatest().toJSON().status; };
    const answer = await release();
    expect(atFact).toBe('pending');
    expect(answer).toStrictEqual({ released: true, record: {
      id, commandId: envelope.id, orderId: 'order-1', sessionId: 'session-1', registerId: 'register-1', envelope,
      status: 'rejected', createdAt: firstAt, updatedAt: releasedAt,
      error: { code: 'released_by_manager', message: 'Released by a manager without an answer from the store.',
        data: { ...releasedData, storeReason: 'compensation_failed', approvedBy: '8', approvedByName: 'Sam', at: releasedAt } },
    } });
    expect((await refunds.findOne(id).exec())!.toJSON()).toStrictEqual(answer.record);
    expect(facts).toHaveLength(1);
    expect(facts[0]!.data).toStrictEqual({
      actor: { id: '8', name: 'Sam' }, terminal: { operationId: id.replace(/-/g, '') },
      context: { type: 'register.refund-released', sessionId: 'session-9', registerId: 'register-9', ...releasedData,
        currency: 'EUR', storeReason: 'compensation_failed', refundSessionId: 'session-1' },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('G13: a manager releasing a refund after a lost resend records resent', async () => {
    await put({ error: { ...marker, data: { ...marker.data, reason: 'session_closed' } } });
    send.mockRejectedValueOnce(new Error('network'));
    const { outcome, record } = await submit();
    expect(outcome).toStrictEqual({ kind: 'unknown', reason: 'transport_error' });
    expect(record).toMatchObject({ status: 'pending', updatedAt: firstAt, error: { message: marker.message, data: { reason: 'resent' } } });
    const answer = await release();
    expect(answer).toMatchObject({ released: true, record: { status: 'rejected', updatedAt: releasedAt, error: { data: { storeReason: 'resent' } } } });
    expect((await refunds.findOne(id).exec())!.toJSON()).toStrictEqual(answer.record);
    expect(facts[0]!.data).toMatchObject({ context: { storeReason: 'resent' } });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('C2: releases a pending refund without a marker, leaving what is unknown out', async () => {
    await put({});
    const answer = await release({ approvedByName: undefined, currency: undefined, sessionId: undefined, registerId: undefined });
    expect(answer.released).toBe(true);
    expect(answer.record!.error!.data).toStrictEqual({ ...releasedData, approvedBy: '8', at: releasedAt });
    expect(facts[0]!.data).toStrictEqual({
      actor: { id: '8', name: '' }, terminal: { operationId: id.replace(/-/g, '') },
      context: { type: 'register.refund-released', sessionId: undefined, registerId: undefined, ...releasedData, refundSessionId: 'session-1' },
    });
  });

  it.each(['', '  \n '])('C3: refuses the empty reason %j', async (reason) => {
    await put();
    const before = await raw();
    expect(await release({ reason })).toStrictEqual({ released: false, reason: 'empty_reason' });
    expect(await raw()).toStrictEqual(before);
    expect(facts).toHaveLength(0);
  });

  it('throws without an approver, before anything else', async () => {
    await expect(release({ approvedBy: '', reason: '' })).rejects.toThrow('approvedBy');
  });

  it.each(['send', 'read'])('C4: answers sending at once while a %s of the order runs', async (what) => {
    await put();
    const before = await raw();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const lost = async (): Promise<TransportOutcome> => { await gate; throw new Error('network'); };
    const readRefund = vi.fn(async () => { await gate; return { kind: 'unknown' as const, reason: 'x' }; });
    if (what === 'send') send.mockImplementationOnce(lost);
    const running = submit(envelope, what === 'read' ? { readRefund } : {});
    await vi.waitFor(() => expect(what === 'send' ? send : readRefund).toHaveBeenCalledTimes(1));
    expect(await release()).toMatchObject({ released: false, reason: 'sending', record: { status: 'pending' } });
    expect(await raw()).toStrictEqual(before);
    expect(facts).toHaveLength(0);
    finish();
    expect((await running).outcome.kind).toBe('unknown');
    expect((await release()).released).toBe(true);
  });

  it('answers sending during the second of two queued resends after the first finishes', async () => {
    await put();
    let entered!: () => void, finish!: () => void;
    const sending = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    send.mockRejectedValueOnce(new Error('network')).mockImplementationOnce(async () => {
      entered();
      await gate;
      throw new Error('network');
    });
    const first = submit();
    const second = submit();
    expect((await first).record.status).toBe('pending');
    await sending;
    const answer = await release();
    const during = await raw();
    finish();
    expect((await second).record.status).toBe('pending');
    expect(answer).toMatchObject({ released: false, reason: 'sending' });
    expect(during?.status).toBe('pending');
    expect(facts).toHaveLength(0);
  });

  it('answers sending during a submit queued behind a release of the same order', async () => {
    await put();
    let entered!: () => void, finish!: () => void;
    const sending = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    send.mockImplementationOnce(async () => {
      entered();
      await gate;
      return { kind: 'results', results: [{ id: other.id, status: 'applied', refund }] };
    });
    let queued!: ReturnType<typeof submit>;
    onFact = () => { queued = submit(other); };
    expect((await release()).released).toBe(true);
    onFact = undefined;
    await sending;
    const answer = await release({ id: other.payload.clientRefundId, commandId: other.id });
    finish();
    expect((await queued).record.status).toBe('applied');
    expect(answer).toMatchObject({ released: false, reason: 'sending', record: { status: 'pending' } });
    expect(facts).toHaveLength(1);
  });

  it('C4: of two releases at the same moment one releases and the other answers sending', async () => {
    await put();
    const answers = await Promise.all([release(), release({ approvedBy: '9' })]);
    expect(answers).toMatchObject([{ released: true }, { released: false, reason: 'sending' }]);
    expect(facts).toHaveLength(1);
  });

  it.each<[string, Partial<PosRefund> | null, string]>([
    ['missing', null, envelope.id],
    ['applied', { status: 'applied', result: refund }, envelope.id],
    ['rejected', { status: 'rejected', error: { code: 'x', message: 'x' } }, envelope.id],
    ['unsent', { status: 'unsent', error: { code: 'unauthorized', message: 'unauthorized' } }, envelope.id],
    ['pending as another command', {}, other.id],
  ])('C5: answers not_pending for a record that is %s', async (_name, over, commandId) => {
    if (over) await put(over);
    const before = await raw();
    expect(await release({ commandId })).toMatchObject({ released: false, reason: 'not_pending' });
    expect(await raw()).toStrictEqual(before);
    expect(facts).toHaveLength(0);
  });

  it('C5: answers not_pending when the refund got its answer after the fact was written', async () => {
    await put();
    const doc = (await refunds.findOne(id).exec())!;
    let settled: Promise<unknown> | undefined;
    onFact = () => {
      settled = doc.incrementalModify((stored) => {
        const { error: _error, ...rest } = stored;
        return { ...rest, status: 'applied', result: refund, duplicate: false };
      });
    };
    const answer = await release();
    await settled;
    expect(answer).toMatchObject({ released: false, reason: 'not_pending', record: { status: 'applied' } });
    expect((await refunds.findOne(id).exec())!.toJSON()).toMatchObject({ status: 'applied', result: refund });
  });

  it('C6: a release whose register fact cannot be written changes nothing', async () => {
    await put();
    const before = await raw();
    onFact = () => { throw new Error('sink down'); };
    const answer = await release();
    expect(answer).toMatchObject({ released: false, reason: 'not_recorded' });
    expect(await raw()).toStrictEqual(before);
    onFact = undefined;
    expect((await release()).released).toBe(true);
  });

  it('C7: answers not_saved when the record cannot be written; the refund stays held and the fact exists', async () => {
    await put();
    const before = await raw();
    let down = true;
    refunds.preSave(() => { if (down) throw new Error('disk full'); }, false);
    const answer = await release();
    expect(answer).toMatchObject({ released: false, reason: 'not_saved', record: { status: 'pending' } });
    expect(await raw()).toStrictEqual(before);
    expect(facts).toHaveLength(1);
    down = false;
    expect((await release()).released).toBe(true);
  });

  it('C8: a submit that starts while the release runs waits for it and finds the refund rejected', async () => {
    await put();
    let started: ReturnType<typeof submit> | undefined;
    onFact = () => { started = submit(); };
    expect((await release()).released).toBe(true);
    const { outcome, record } = await started!;
    expect(outcome).toMatchObject({ kind: 'rejected', error: { code: 'released_by_manager' } });
    expect(record.status).toBe('rejected');
    expect(send).not.toHaveBeenCalled();
  });

  it('C9: the released envelope submitted again is rejected without a send', async () => {
    await put();
    await release();
    const { outcome } = await submit();
    expect(outcome).toMatchObject({ kind: 'rejected', error: { code: 'released_by_manager' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('C10: a new refund of the order is sent after the release, and refused before it', async () => {
    await put();
    await expect(submit(other)).rejects.toHaveProperty('code', 'REFUND_ANSWER_PENDING');
    await release();
    expect((await submit(other)).record.status).toBe('applied');
    expect(send.mock.calls).toStrictEqual([[[other]]]);
  });

  it.each(['released', 'held'])('C11: the closing register counts a released refund nowhere (a %s one)', async (state) => {
    const { register_sessions: sessions, closures } = await db.addCollections({
      register_sessions: registerSessionCreator(), closures: { schema: closureSchema },
    });
    await ensureRegister(sessions, 'web');
    const { id: sessionId } = await openSession(sessions, {
      registerId: 'register-1', storeKey: 'store', expectedFloatMinor: 10000, countedFloatMinor: 10000,
      openedBy: '7', businessDay: { year: 2026, month: 12, day: 24 },
    });
    await put({ error: marker, sessionId, envelope: { ...envelope, payload: { ...envelope.payload, sessionId } } });
    // A refund still held is on the pending list; a released one is on neither list and in no figure.
    if (state === 'released') expect((await release({ sessionId })).released).toBe(true);
    const record = (await refunds.findOne(id).exec(true)).toMutableJSON();
    const session = await closeSession(sessions, sessionId, { counted: { cash: 10000 } });
    const closure = await writeClosure({
      closures, register: sessions, storeKey: 'store', session, counted: 10000, otherTenders: {}, movements: [], orders: [],
      refundedOrders: [], refunds: [record], currency: 'USD', softwareVersion: '1',
    });
    expect(closure).toMatchObject({ period_refunds_total_minor: 0, expected: { cash: 10000 }, variance: { cash: 0 } });
    expect(closure.breakdowns).toMatchObject({ refund_ids: [], pending_refund_ids: state === 'held' ? [id] : [], refund_count: 0 });
    if (state === 'released') expect(JSON.stringify(closure)).not.toContain(id);
  });
});
