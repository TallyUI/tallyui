import { afterEach, expect, it, vi } from 'vitest';
import { parseCommandResult, priceRefund, type CommandResult, type OrderRefundPayload } from '@tallyui/core';
import { VendureRefundPrecisionError, vendureRefundResultToIso, vendureRefundToStore } from './index';
import { vendureIsoMinor } from './money-precision';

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

it('T7: accepts the rounded JPY till share inside the per-line bound but refuses a larger gap', async () => {
  const rawLine = { id: 'line', quantity: 5, proratedLinePriceWithTax: 320850, proratedLinePrice: 283178 };
  const earlier = { state: 'Settled', shipping: 0, total: 64170, lines: [{ orderLineId: 'line', quantity: 1 }] };
  const rawOrder = { ...order, lines: [rawLine], payments: [{ state: 'Settled', amount: 320850, refunds: [earlier] }] };
  const totalMinor = vendureIsoMinor(rawLine.proratedLinePrice, jpy.precision, jpy.currency);
  const taxMinor = vendureIsoMinor(rawLine.proratedLinePriceWithTax, jpy.precision, jpy.currency) - totalMinor;
  expect(totalMinor).toBe(2832);
  expect(taxMinor).toBe(377);
  const isoLine = { id: rawLine.id, quantity: rawLine.quantity, totalMinor, taxMinor };
  const request = { ...payload, lines: [{ ...payload.lines[0], quantity: 3 }], totalMinor: 1927 };
  expect(priceRefund([isoLine], [earlier], request.lines).totalMinor).toBe(1927);

  readOrder(rawOrder);
  expect((await vendureRefundToStore(context, request, jpy)).totalMinor).toBe(192510);
  readOrder(rawOrder);
  await expect(vendureRefundToStore(context, { ...request, totalMinor: 1930 }, jpy)).rejects.toMatchObject({ field: 'totalMinor' });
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

it('R4: converts refund entries as cumulative JPY shares', () => {
  const refunds = ['a', 'b', 'c'].map(id => ({ id, paymentId: 'p1', totalMinor: 6650, state: 'Settled' }));
  const result = vendureRefundResultToIso({ ...applied, refund: { totalMinor: 19950, byMethod: { cash: 19950 }, refunds } }, jpy);
  expect(result.refund?.refunds.map(entry => entry.totalMinor)).toStrictEqual([67, 66, 67]);
  expect(result.refund).toMatchObject({ totalMinor: 200, byMethod: { cash: 200 } });
  expect(parseCommandResult(result)).toStrictEqual(result);
});

function rejection(data: Record<string, unknown>, code = 'cash_rounding_mismatch'): CommandResult {
  return { id: 'cmd', status: 'rejected', error: { code, message: 'Mismatch', data: { orderId: 'o', ...data } } };
}

it('R5: converts an exact expected rounding in a JPY rejection', () => {
  expect(vendureRefundResultToIso(rejection({ expectedRoundingMinor: 200 }), jpy)).toStrictEqual(rejection({ expectedRoundingMinor: 2 }));
});

it.each([250, -250])('R6: removes an unpayable expected rounding of %d and keeps the rejection', expectedRoundingMinor => {
  const result = rejection({ expectedRoundingMinor });
  expect(vendureRefundResultToIso(result, jpy)).toStrictEqual(rejection({ expectedRoundingOffGrid: true }));
  expect(result).toStrictEqual(rejection({ expectedRoundingMinor }));
});

it('R7: multiplies an expected rounding for KWD', () => {
  expect(vendureRefundResultToIso(rejection({ expectedRoundingMinor: 5 }), { precision: 2, currency: 'KWD' }))
    .toStrictEqual(rejection({ expectedRoundingMinor: 50 }));
});

it('R8: removes an off-grid rounding after converting an amount mismatch', () => {
  const result = rejection({ expectedMinor: 20049, serverMinor: 20051, expectedRoundingMinor: 250 }, 'amount_mismatch');
  expect(vendureRefundResultToIso(result, jpy)).toStrictEqual(rejection({ expectedMinor: 200, serverMinor: 201, expectedRoundingOffGrid: true }, 'amount_mismatch'));
});

it('R9: skips matching precision and leaves a nonnumeric expected rounding alone', () => {
  const usd = rejection({ expectedRoundingMinor: 3 }), text = rejection({ expectedRoundingMinor: '250' });
  expect(vendureRefundResultToIso(usd, { precision: 2, currency: 'USD' })).toBe(usd);
  expect(vendureRefundResultToIso(text, jpy)).toStrictEqual(rejection({ expectedRoundingMinor: '250' }));
});

it.each([['JPY', Number.MAX_SAFE_INTEGER + 1], ['KWD', Number.MAX_SAFE_INTEGER]] as const)(
  'R10: marks an unsafe raw or converted %s rounding without throwing', (currency, expectedRoundingMinor) => {
    expect(vendureRefundResultToIso(rejection({ expectedRoundingMinor }), { precision: 2, currency }))
      .toStrictEqual(rejection({ expectedRoundingOffGrid: true }));
  });

it.each([
  [200, { expectedRoundingMinor: 2 }],
  [250, { expectedRoundingOffGrid: true }],
] as const)('R11: handles an amount_mismatch rounding refusal of %d in JPY', (expectedRoundingMinor, expected) => {
  const data = { expectedRoundingMinor, requestedRoundingMinor: 300 };
  const result = rejection(data, 'amount_mismatch');
  expect(vendureRefundResultToIso(result, jpy)).toStrictEqual(rejection({ ...expected, requestedRoundingMinor: 300 }, 'amount_mismatch'));
  expect(result).toStrictEqual(rejection(data, 'amount_mismatch'));
});

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

it.each(['JPY', 'KWD'])('P1: %s accepts till shares but refuses scale and twin-order errors', async (currency) => {
  const random = mulberry32(2331);
  const integer = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const iso = (raw: number) => vendureIsoMinor(raw, 2, currency);
  for (let index = 0; index < 300; index++) {
    const lines = Array.from({ length: integer(1, 3) }, (_, lineIndex) => {
      const Q = integer(1, 6);
      const r = integer(0, Q - 1);
      const q = integer(1, Q - r);
      const G = currency === 'JPY' ? integer(Q * 10000, Q * 1000000) : integer(Q * 10, Q * 100000);
      const rate = [0, 50000, 80000, 100000, 150000, 200000, integer(0, 250000)][integer(0, 6)];
      const N = Math.round(G * 1e6 / (1e6 + rate));
      return { id: `line-${lineIndex}`, G, N, Q, r, q };
    });
    const S = index % 2 === 0 ? (currency === 'JPY' ? integer(100, 500000) : integer(10, 50000)) : 0;
    const shippingMinor = iso(S);
    const earlier = lines.filter(({ r }) => r > 0).map(({ id, r }) => ({ orderLineId: id, quantity: r }));
    const request = lines.map(({ id, q }) => ({ orderLineId: id, quantity: q, restock: true }));
    const rawOrder = { ...order, currencyCode: currency, shippingWithTax: S,
      lines: lines.map(({ id, Q, G, N }) => ({ id, quantity: Q, proratedLinePriceWithTax: G, proratedLinePrice: N })),
      payments: [{ state: 'Settled', amount: lines.reduce((sum, { G }) => sum + G, S), refunds: [{ state: 'Settled',
        shipping: 0, total: lines.reduce((sum, { r, G, Q }) => sum + Math.round(r * G / Q), 0), lines: earlier }] }] };
    const tillTotal = (multiple: number) => {
      const isoLines = lines.map(({ id, Q, G, N }) => ({ id, quantity: Q, totalMinor: iso(multiple * N),
        taxMinor: iso(multiple * G) - iso(multiple * N) }));
      return priceRefund(isoLines, [{ lines: earlier }], request).totalMinor + shippingMinor;
    };
    const rawTotal = lines.reduce((sum, { r, q, G, Q }) => sum + Math.round((r + q) * G / Q) - Math.round(r * G / Q), S);
    const build = (totalMinor: number) => {
      readOrder(rawOrder);
      return vendureRefundToStore(context, { ...payload, lines: request, shippingMinor, totalMinor }, { precision: 2, currency });
    };
    const message = JSON.stringify({ seed: 2331, index, currency, lines, S });
    await expect(build(tillTotal(1)), message).resolves.toMatchObject({ totalMinor: rawTotal });
    await expect(build(rawTotal), message).rejects.toMatchObject({ field: 'totalMinor' });
    await expect(build(tillTotal(2)), message).rejects.toMatchObject({ field: 'totalMinor' });
  }
});

it('P1: USD at p2 returns each payload unchanged without reading an order', async () => {
  const random = mulberry32(2331);
  const fetch = vi.spyOn(globalThis, 'fetch');
  for (let index = 0; index < 50; index++) {
    const request = { ...payload, totalMinor: Math.floor(random() * 1000000), shippingMinor: Math.floor(random() * 5000) };
    const message = JSON.stringify({ seed: 2331, index, request });
    await expect(vendureRefundToStore(context, request, { precision: 2, currency: 'USD' }), message).resolves.toBe(request);
    expect(fetch, message).not.toHaveBeenCalled();
  }
});
