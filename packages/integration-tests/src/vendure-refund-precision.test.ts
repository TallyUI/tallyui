// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { vendureRefundResultToIso, vendureRefundToStore } from '@tallyui/connector-vendure';
import type { CommandResult, OrderRefundEnvelope } from '@tallyui/core';
import { addPosRefundCollection, reportRefundFromPosRefund, submitOrderRefund, type CommandTransport } from '@tallyui/pos';

afterEach(() => vi.restoreAllMocks());

it('C1: a capped 199 JPY refund sends 19950 store units and records the 200 JPY actually refunded', async () => {
  const options = { precision: 2, currency: 'JPY' };
  const context = { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, signal: new AbortController().signal };
  const createdAt = '2026-10-07T10:00:00.000Z';
  const envelope: OrderRefundEnvelope = { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
    payload: { clientRefundId: 'refund', orderId: 'order', lines: [{ orderLineId: 'line', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 199, destination: 'cash', reason: 'Return', registerId: 'register', sessionId: 'session', createdAt } };
  const order = { id: 'order', currencyCode: 'JPY', shippingWithTax: 0, surcharges: [], lines: [{ id: 'line', quantity: 2, proratedLinePriceWithTax: 39900 }],
    payments: [{ state: 'Settled', amount: 39900, refunds: [{ state: 'Settled', total: 19950, shipping: 0, lines: [{ orderLineId: 'line', quantity: 1 }] }] }] };
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { order } }));
  const wire = await vendureRefundToStore(context, envelope.payload, options);
  const raw: CommandResult = { id: envelope.id, status: 'applied', refund: { totalMinor: 19950, byMethod: { cash: 19950 },
    refunds: [{ id: 'r', paymentId: 'p', totalMinor: 19950, state: 'Settled' }] } };
  const send = vi.fn<CommandTransport<OrderRefundEnvelope>['send']>().mockImplementation(async () => ({
    kind: 'results', results: [raw].map(result => vendureRefundResultToIso(result, options)),
  }));
  const db = await createRxDatabase({ name: `refund${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(send.mock.calls[0][0][0].payload.totalMinor).toBe(19950);
    expect(outcome).toMatchObject({ kind: 'applied', refund: { totalMinor: 200 } });
    expect(record.result).toMatchObject({ totalMinor: 200, byMethod: { cash: 200 } });
    expect(record.envelope.payload.totalMinor).toBe(199);
    expect(reportRefundFromPosRefund(record)?.amountMinor).toBe(200);
  } finally {
    await db.remove();
  }
});

it('C2: the cashier sees 3330 KWD minor units from the store while the envelope keeps 3338', async () => {
  const options = { precision: 2, currency: 'KWD' };
  const context = { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, signal: new AbortController().signal };
  const createdAt = '2026-10-07T10:00:00.000Z';
  const envelope: OrderRefundEnvelope = { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
    payload: { clientRefundId: 'refund', orderId: 'order', lines: [{ orderLineId: 'line', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 3338, destination: 'cash', reason: 'Return', registerId: 'register', sessionId: 'session', createdAt } };
  const order = { id: 'order', currencyCode: 'KWD', shippingWithTax: 0, surcharges: [], lines: [{ id: 'line', quantity: 3, proratedLinePriceWithTax: 1001, proratedLinePrice: 910 }],
    payments: [{ state: 'Settled', amount: 1001, refunds: [{ state: 'Settled', total: 334, shipping: 0, lines: [{ orderLineId: 'line', quantity: 1 }] }] }] };
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { order } }));
  const wire = await vendureRefundToStore(context, envelope.payload, options);
  const raw: CommandResult = { id: envelope.id, status: 'applied', refund: { totalMinor: 333, byMethod: { cash: 333 },
    refunds: [{ id: 'r', paymentId: 'p', totalMinor: 333, state: 'Settled' }] } };
  const send = vi.fn<CommandTransport<OrderRefundEnvelope>['send']>().mockImplementation(async () => ({
    kind: 'results', results: [vendureRefundResultToIso(raw, options)],
  }));
  const db = await createRxDatabase({ name: `refund${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    const { outcome, record } = await submitOrderRefund({ refunds, transport: { send }, envelope, wire });
    expect(send.mock.calls[0][0][0].payload.totalMinor).toBe(333);
    expect(outcome).toMatchObject({ kind: 'applied', refund: { totalMinor: 3330 } });
    expect(record.result).toMatchObject({ totalMinor: 3330, byMethod: { cash: 3330 } });
    expect(record.envelope.payload.totalMinor).toBe(3338);
    expect(reportRefundFromPosRefund(record)?.amountMinor).toBe(3330);
  } finally {
    await db.remove();
  }
});
