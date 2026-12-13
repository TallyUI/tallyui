import { afterEach, expect, it, vi } from 'vitest';
import { parseCommandResult, type CommandResult, type OrderRefundPayload } from '@tallyui/core';
import { VendureRefundPrecisionError, vendureRefundResultToIso, vendureRefundToStore } from './index';

const context = { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, signal: new AbortController().signal };
const jpy = { precision: 2, currency: 'JPY' };
const payload: OrderRefundPayload = {
  clientOrderId: 'client-order', cashierRef: 'cashier',
  clientRefundId: 'r', orderId: 'o', lines: [{ orderLineId: 'line', quantity: 1, restock: true }],
  shippingMinor: 0, adjustmentMinor: 0, totalMinor: 199, destination: 'cash', reason: 'Return',
  registerId: 'register', sessionId: 'session', createdAt: '2026-10-07T10:00:00.000Z',
};
const line = { id: 'line', quantity: 2, proratedLinePriceWithTax: 39900 };
const order = {
  id: 'o', currencyCode: 'JPY', lines: [line], shippingWithTax: 0,
  payments: [{ state: 'Settled', amount: 39900, refunds: [{ state: 'Settled', shipping: 0, total: 19950, lines: [{ orderLineId: 'line', quantity: 1 }] }] }],
};
function readOrder(value: unknown) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: { order: value } }));
}
afterEach(() => vi.restoreAllMocks());

const refund = {
  totalMinor: 19950, byMethod: { cash: 9975, card: 9975 },
  refunds: [{ id: 'a', paymentId: 'p1', totalMinor: 9975, state: 'Settled' }, { id: 'b', paymentId: 'p2', totalMinor: 9975, state: 'Settled' }],
};
const applied: CommandResult = { id: 'cmd', status: 'applied', refund };

it('T1: USD at p2 needs neither a copy nor an order read', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const usd = { precision: 2, currency: 'USD' };
  expect(await vendureRefundToStore(context, payload, usd)).toBe(payload);
  expect(fetch).not.toHaveBeenCalled();
  expect(vendureRefundResultToIso(applied, usd)).toBe(applied);
});

it('T2: reprices the second JPY unit from the store line', async () => {
  readOrder(order);
  expect(await vendureRefundToStore(context, payload, jpy)).toStrictEqual({ ...payload, totalMinor: 19950, shippingMinor: 0, adjustmentMinor: 0 });
});

it.each([[501, 50050], [300, 30000]])('T3: JPY shipping %i becomes %i store units', async (shippingMinor, rawShipping) => {
  readOrder({ ...order, payments: [], shippingWithTax: 50050 });
  const wire = await vendureRefundToStore(context, { ...payload, shippingMinor, totalMinor: 200 + shippingMinor }, jpy);
  expect(wire.shippingMinor).toBe(rawShipping);
  expect(wire.totalMinor).toBe(19950 + rawShipping);
});

it('T4: KWD adjustments must be exactly representable at p2', async () => {
  const kwd = { precision: 2, currency: 'KWD' };
  const kwdOrder = { ...order, currencyCode: 'KWD', lines: [{ ...line, quantity: 1, proratedLinePriceWithTax: 1001 }], payments: [] };
  readOrder(kwdOrder);
  const rejected = vendureRefundToStore(context, { ...payload, adjustmentMinor: 1234, totalMinor: 11244 }, kwd);
  await expect(rejected).rejects.toBeInstanceOf(VendureRefundPrecisionError);
  await expect(rejected).rejects.toMatchObject({ field: 'adjustmentMinor' });
  readOrder(kwdOrder);
  expect(await vendureRefundToStore(context, { ...payload, adjustmentMinor: 1230, totalMinor: 11240 }, kwd))
    .toMatchObject({ adjustmentMinor: 123, totalMinor: 1124 });
});

it.each([
  ['totalMinor', order, { ...payload, totalMinor: 205 }],
  ['lines[0].orderLineId', order, { ...payload, lines: [{ ...payload.lines[0], orderLineId: 'unknown' }] }],
  ['lines[0].quantity', order, { ...payload, lines: [{ ...payload.lines[0], quantity: 3 }] }],
  ['orderId', null, payload],
  ['currency', { ...order, currencyCode: 'USD' }, payload],
] as const)('T5: refuses the request at %s', async (field, rawOrder, request) => {
  readOrder(rawOrder);
  await expect(vendureRefundToStore(context, { ...request, lines: [...request.lines] }, jpy)).rejects.toMatchObject({ field });
});

it('T6: converts v2 JPY cash rounding at p2 and keeps createdAt', async () => {
  readOrder(order);
  const wire = await vendureRefundToStore(context, { ...payload, cashRoundingMinor: -1, totalMinor: 198 }, jpy);
  expect(wire).toMatchObject({ cashRoundingMinor: -100, createdAt: payload.createdAt });
});

it('R1: converts both ordered splits to the same ISO total', () => {
  const result = vendureRefundResultToIso(applied, jpy);
  expect(result.refund).toStrictEqual({ totalMinor: 200, byMethod: { cash: 100, card: 100 }, refunds: refund.refunds.map(entry => ({ ...entry, totalMinor: 100 })) });
  expect(parseCommandResult(result)).toStrictEqual(result);
});

it('R2: assigns the remaining ISO share to the store payment', () => {
  const result = vendureRefundResultToIso({ ...applied, refund: { ...refund, byMethod: { cash: 10049 }, ownPaymentMinor: 9901 } }, jpy);
  expect(result.refund).toMatchObject({ totalMinor: 200, byMethod: { cash: 100 }, ownPaymentMinor: 100 });
});

it('R3: converts amount_mismatch data and leaves quantity_exceeds alone', () => {
  const error = { code: 'amount_mismatch', message: 'Mismatch', data: { expectedMinor: 19950, serverMinor: 20050, orderId: 'o' } };
  const result: CommandResult = { id: 'cmd', status: 'rejected', error };
  expect(vendureRefundResultToIso(result, jpy)).toStrictEqual({ ...result, error: { ...error, data: { expectedMinor: 200, serverMinor: 201, orderId: 'o' } } });
  const quantity = { ...result, error: { code: 'quantity_exceeds', message: 'Too many' } };
  expect(vendureRefundResultToIso(quantity, jpy)).toBe(quantity);
});
