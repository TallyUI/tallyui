import { afterEach, expect, it, vi } from 'vitest';
import { parseCommandResult, priceRefund, type CommandResult, type OrderRefundPayload } from '@tallyui/core';
import { VendureRefundPrecisionError, vendureRefundResultToIso, vendureRefundToStore, type VendureRefundItemsLeft } from './index';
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
  id: 'o', currencyCode: 'JPY', lines: [line], shippingWithTax: 0, surcharges: [],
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

it('T1 / S16: USD at p2 needs neither a copy nor an order read', async () => {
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

it('T6 / S17: takes v2 JPY cash rounding from the order and keeps createdAt', async () => {
  readOrder({ ...order, surcharges: [{ id: 'S3', sku: 'TALLY-CASH-ROUNDING', priceWithTax: -100 }] });
  const wire = await vendureRefundToStore(context, { ...payload, cashRoundingMinor: -1, totalMinor: 198 }, jpy);
  expect(wire).toMatchObject({ cashRoundingMinor: -100, totalMinor: 19850, createdAt: payload.createdAt });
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

const baseLines = [{ id: 'L1', quantity: 2, proratedLinePriceWithTax: 190400 }, { id: 'L2', quantity: 3, proratedLinePriceWithTax: 100000 }];
const discount = { id: 'S1', sku: 'TALLY-DISCOUNT', priceWithTax: -25000 };
const bridge = { id: 'S2', sku: 'TALLY-ROUNDING', priceWithTax: -300 };
const cash = { id: 'S3', sku: 'TALLY-CASH-ROUNDING', priceWithTax: -200 };
const rounding = [bridge, cash];
const linked = '{"lineDiscounts":{"L1":"S1"}}';
const unlinked = '{"display":{}}';
const first = [{ orderLineId: 'L1', quantity: 1, restock: true }];
const all = baseLines.map(({ id, quantity }) => ({ orderLineId: id, quantity, restock: true }));
const remaining = [...first, all[1]];

function refundCase(surcharges: typeof discount[], tallySnapshot: string | null, lines: typeof first, totalMinor: number,
  options: { previousTotal?: number; cashRoundingMinor?: number; singleLine?: boolean; adjustmentMinor?: number } = {}) {
  const refunds = options.previousTotal === undefined ? [] : [{ state: 'Settled', shipping: 0, total: options.previousTotal, lines: first }];
  readOrder({ ...order, lines: options.singleLine ? baseLines.slice(0, 1) : baseLines, surcharges, customFields: { tallySnapshot },
    payments: [{ state: 'Settled', amount: 290400, refunds }] });
  return vendureRefundToStore(context, { ...payload, lines, totalMinor, adjustmentMinor: options.adjustmentMinor ?? 0,
    ...(options.cashRoundingMinor === undefined ? {} : { cashRoundingMinor: options.cashRoundingMinor }) }, jpy);
}

it('S1: partial refund with a linked discount', async () => {
  await expect(refundCase([discount], linked, first, 827)).resolves.toMatchObject({ totalMinor: 82700 });
});
it('S2: second partial refund with a linked discount', async () => {
  await expect(refundCase([discount], linked, first, 827, { previousTotal: 82700 })).resolves.toMatchObject({ totalMinor: 82700 });
});
it('S3: cumulative shares return both halves of an odd discounted total', async () => {
  const odd = [{ ...discount, priceWithTax: -11901 }];
  await expect(refundCase(odd, linked, first, 893)).resolves.toMatchObject({ totalMinor: 89250 });
  await expect(refundCase(odd, linked, first, 892, { previousTotal: 89250 })).resolves.toMatchObject({ totalMinor: 89249 });
});
it.each([
  ['S4: everything left with both roundings', rounding, null, all, 2899, undefined, 289900],
  ['S5: everything left after a partial', rounding, null, remaining, 1947, 95200, 194700],
  ['S6: everything left with a linked discount and both roundings', [discount, ...rounding], linked, all, 2649, undefined, 264900],
  ['S14b: two on-grid cash surcharges', [{ ...cash, priceWithTax: -100 }, { ...cash, id: 'S4', priceWithTax: -100 }], null, all, 2902, undefined, 290200],
] as const)('%s', async (_name, surcharges, snapshot, lines, totalMinor, previousTotal, raw) => {
  await expect(refundCase([...surcharges], snapshot, lines, totalMinor, { cashRoundingMinor: -2, previousTotal }))
    .resolves.toMatchObject({ totalMinor: raw, cashRoundingMinor: -200 });
});
it('S7: everything left with an unlinked discount', async () => {
  expect((await refundCase([discount], unlinked, all, 2654)).totalMinor).toBe(265400);
});
it('S9: a single-line order takes every unlinked discount', async () => {
  await expect(refundCase([discount], null, first, 827, { singleLine: true })).resolves.toMatchObject({ totalMinor: 82700 });
});
it.each([
  ['S8: unlinked partial refund', [discount], unlinked, first, 952, undefined],
  ['S10: discount missing from links', [discount, { ...discount, id: 'S4b', priceWithTax: -1000 }], linked, first, 827, undefined],
  ['S11: link names missing surcharge', [discount], '{"lineDiscounts":{"L2":"S1","L1":"S9"}}', first, 952, undefined],
  ['S18: empty links', [discount], '{"lineDiscounts":{}}', first, 827, undefined],
  ['S19: link names non-discount surcharge', [discount, { id: 'F1', sku: 'TALLY-FEE', priceWithTax: 500 }], '{"lineDiscounts":{"L2":"S1","L1":"F1"}}', first, 952, undefined],
  ['S22: unlinked everything-left after a line refund', [discount], unlinked, remaining, 1702, 95200],
] as const)('%s', async (_name, surcharges, snapshot, lines, totalMinor, previousTotal) => {
  await expect(refundCase([...surcharges], snapshot, lines, totalMinor, { previousTotal })).rejects.toMatchObject({ name: 'VendureRefundPrecisionError', field: 'lines' });
});
it.each([
  ['S12: partial refund excludes rounding', first, 952, 95200],
  ['S14c: missing cash field on an emptying refund', all, 2899, 289900],
] as const)('%s', async (_name, lines, totalMinor, raw) => {
  const wire = await refundCase(rounding, null, lines, totalMinor);
  expect(wire.totalMinor).toBe(raw);
  expect(wire).not.toHaveProperty('cashRoundingMinor');
});
it.each([
  ['S13: cash field on a partial refund', rounding, first, 950, -2],
  ['S14: cash field disagrees with the store', rounding, all, 2899, -3],
  ['S14d: off-grid cash with lower ISO total', [{ ...cash, priceWithTax: -150 }], all, 2902, -2],
  ['S14d: off-grid cash with higher ISO total', [{ ...cash, priceWithTax: -150 }], all, 2903, -2],
] as const)('%s', async (_name, surcharges, lines, totalMinor, cashRoundingMinor) => {
  await expect(refundCase([...surcharges], null, lines, totalMinor, { cashRoundingMinor })).rejects.toMatchObject({ name: 'VendureRefundPrecisionError', field: 'cashRoundingMinor' });
});
it('S15: one rounding surcharge extends the doubled bound by one ISO unit', async () => {
  await expect(refundCase([{ ...bridge, priceWithTax: -352 }], null, all, 2906)).resolves.toMatchObject({ totalMinor: 290048 });
  await expect(refundCase([{ ...bridge, priceWithTax: -353 }], null, all, 2906)).rejects.toMatchObject({ field: 'totalMinor' });
});
it('S20: two lines can link to the same discount', async () => {
  await expect(refundCase([discount], '{"lineDiscounts":{"L1":"S1","L2":"S1"}}', [all[1]], 750)).resolves.toMatchObject({ totalMinor: 75000 });
});
it('S21: invalid snapshot JSON uses the unlinked rule', async () => {
  await expect(refundCase([discount], 'not json', all, 2654)).resolves.toMatchObject({ totalMinor: 265400 });
  await expect(refundCase([discount], 'not json', first, 827)).rejects.toMatchObject({ field: 'lines' });
});
it('S23: a refund without lines ignores a discount refusal', async () => {
  await expect(refundCase([discount], unlinked, [], 5, { adjustmentMinor: 5 })).resolves.toMatchObject({ totalMinor: 500 });
});
it('S24: a placed discount extends the doubled bound by one ISO unit', async () => {
  const rawOrder = { ...order, lines: [{ id: 'L1', quantity: 1, proratedLinePriceWithTax: 100000 }],
    surcharges: [{ ...discount, priceWithTax: -25001 }], customFields: { tallySnapshot: linked },
    payments: [{ state: 'Settled', amount: 74999, refunds: [] }] };
  readOrder(rawOrder);
  await expect(vendureRefundToStore(context, { ...payload, lines: first, totalMinor: 753 }, jpy)).resolves.toMatchObject({ totalMinor: 74999 });
  readOrder(rawOrder);
  await expect(vendureRefundToStore(context, { ...payload, lines: first, totalMinor: 754 }, jpy)).rejects.toMatchObject({ field: 'totalMinor' });
});

// US dollars on a store that keeps three decimals: its figures are ten times the till's.
const mills = { precision: 3, currency: 'USD' };
const counting = { ...context, capabilities: { orderCreate: 1, refundItemsLeft: true as const } };
const count = (quantity: number, quantityLeft: number, discountQuantity: number, lineTotalWithTax: number, cancelled = 0): VendureRefundItemsLeft =>
  ({ orderLineId: 'L1', quantity, quantityLeft, discountQuantity, lineTotalWithTax, cancelled, uncertain: false, refundAsAmount: false });
const itemRefund = { state: 'Settled', shipping: 0, total: 5000, lines: first };
const cashOff = { ...cash, priceWithTax: -20 };
const item = (quantity: number) => [{ ...first[0], quantity }];

function countedCase(rows: unknown, lines: { id: string; quantity: number; proratedLinePriceWithTax: number }[], surcharges: typeof discount[],
  request: Partial<OrderRefundPayload>, options: { snapshot?: string; refunds?: (typeof itemRefund)[]; reader?: Parameters<typeof vendureRefundToStore>[0] } = {}) {
  const value = { ...order, currencyCode: 'USD', lines, surcharges, customFields: { tallySnapshot: options.snapshot ?? null },
    payments: (options.refunds ?? []).map(entry => ({ state: 'Settled', amount: 10000, refunds: [entry] })) };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ data: { order: value, tallyRefundItemsLeft: rows } }));
  return { fetch, wire: vendureRefundToStore(options.reader ?? counting, { ...payload, lines: first, ...request }, mills) };
}
const oneLeft = [{ id: 'L1', quantity: 1, proratedLinePriceWithTax: 10000 }];
const twoLeft = [{ id: 'L1', quantity: 2, proratedLinePriceWithTax: 20000 }];
const half = { ...discount, priceWithTax: -5000 };

it('W1: a cancelled item keeps its part of a linked discount', async () => {
  const { fetch, wire } = countedCase([count(1, 1, 2, 10000, 1)], oneLeft, [half], { totalMinor: 750 }, { snapshot: linked });
  await expect(wire).resolves.toMatchObject({ totalMinor: 7500 });
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(countedCase([count(1, 1, 2, 10000, 1)], oneLeft, [half], { totalMinor: 500 }, { snapshot: linked }).wire)
    .rejects.toMatchObject({ field: 'totalMinor' });
});
it.each([
  ['one unlinked discount', [half]],
  ['several unlinked discounts', [{ ...half, priceWithTax: -3000 }, { ...half, id: 'S4', priceWithTax: -2000 }]],
])('W2: a cancelled item keeps its part of %s on a single-line order', async (_name, surcharges) => {
  await expect(countedCase([count(1, 1, 2, 10000, 1)], oneLeft, surcharges, { totalMinor: 750 }).wire).resolves.toMatchObject({ totalMinor: 7500 });
});
it('W3: two of three mugs carry two thirds of the discount', async () => {
  await expect(countedCase([count(2, 2, 3, 20000, 1)], twoLeft, [{ ...discount, priceWithTax: -6000 }], { lines: item(2), totalMinor: 1600 }, { snapshot: linked }).wire)
    .resolves.toMatchObject({ totalMinor: 16000 });
});
it('W4: an item refunded over two payments counts once', async () => {
  await expect(countedCase([count(2, 1, 2, 20000)], twoLeft, [], { totalMinor: 1000 }, { refunds: [itemRefund, itemRefund] }).wire)
    .resolves.toMatchObject({ totalMinor: 10000 });
});
it('W5: an item returned to stock leaves the other one refundable', async () => {
  await expect(countedCase([count(2, 1, 2, 20000)], oneLeft, [{ ...discount, priceWithTax: -4000 }], { totalMinor: 800 }, { snapshot: linked, refunds: [itemRefund] }).wire)
    .resolves.toMatchObject({ totalMinor: 8000 });
});
it('W6: the last item takes the cash rounding back', async () => {
  await expect(countedCase([count(2, 1, 2, 20000)], twoLeft, [cashOff], { totalMinor: 998, cashRoundingMinor: -2 }, { refunds: [itemRefund, itemRefund] }).wire)
    .resolves.toMatchObject({ totalMinor: 9980, cashRoundingMinor: -20 });
});
it.each([1, 0])('W7: a wholly cancelled line does not stop a refund of everything left (its discount on %i items)', async (discountQuantity) => {
  const rows = [count(2, 2, 2, 20000), { ...count(0, 0, discountQuantity, 0, 1), orderLineId: 'L2' }];
  const lines = [...twoLeft, { id: 'L2', quantity: 0, proratedLinePriceWithTax: 0 }];
  await expect(countedCase(rows, lines, [half, cashOff], { lines: item(2), totalMinor: 1998, cashRoundingMinor: -2 }, { snapshot: '{"lineDiscounts":{"L2":"S1"}}' }).wire)
    .resolves.toMatchObject({ totalMinor: 19980, cashRoundingMinor: -20 });
});
it.each([linked, unlinked])('W8: refuses a discount the store says was given on no items (%s)', async (snapshot) => {
  await expect(countedCase([count(1, 1, 0, 10000)], oneLeft, [half], { totalMinor: 500 }, { snapshot }).wire).rejects.toMatchObject({ field: 'lines' });
  await expect(countedCase([count(1, 1, 0, 10000)], oneLeft, [{ ...half, priceWithTax: 0 }], { totalMinor: 1000 }, { snapshot }).wire)
    .resolves.toMatchObject({ totalMinor: 10000 });
});
it("W9: without the capability the answer is today's", async () => {
  const { fetch, wire } = countedCase([count(1, 1, 2, 10000, 1)], oneLeft, [half], { totalMinor: 500 }, { snapshot: linked, reader: context });
  await expect(wire).resolves.toMatchObject({ totalMinor: 5000 });
  expect(fetch.mock.calls[0]![1]!.body).not.toContain('tallyRefundItemsLeft');
});
it('W10: a malformed count rejects and is not asked for again', async () => {
  const { fetch, wire } = countedCase(null, oneLeft, [], { totalMinor: 1000 });
  await expect(wire).rejects.toThrow('Vendure sent an unexpected refund count');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("W11: refuses more than the store's own number", async () => {
  await expect(countedCase([count(2, 1, 2, 20000)], twoLeft, [], { lines: item(2), totalMinor: 2000 }).wire)
    .rejects.toMatchObject({ field: 'lines[0].quantity', message: 'Quantity must be a whole number from 1 to 1' });
});
it.each([null, undefined])('W12: a line total of %s without the count is refused, not refunded as nothing', async total => {
  const lines = [{ id: 'L1', quantity: 1, proratedLinePriceWithTax: total as never }];
  await expect(countedCase(null, lines, [], { totalMinor: 1000 }, { reader: context }).wire).rejects.toMatchObject({ field: 'totalMinor' });
});
it('W13: a discount given on no items refuses the refund of another line too', async () => {
  const lines = [...twoLeft, { id: 'L2', quantity: 1, proratedLinePriceWithTax: 10000 }];
  const surcharges = [half, { ...discount, id: 'S4', priceWithTax: -1000 }];
  const plate = (discountQuantity: number) => countedCase(
    [count(2, 2, discountQuantity, 20000), { ...count(1, 1, 1, 10000), orderLineId: 'L2' }], lines, surcharges,
    { lines: [{ ...first[0], orderLineId: 'L2' }], totalMinor: 900 }, { snapshot: '{"lineDiscounts":{"L1":"S1","L2":"S4"}}' }).wire;
  await expect(plate(0)).rejects.toMatchObject({ field: 'lines' });
  await expect(plate(2)).resolves.toMatchObject({ totalMinor: 9000 });
});
it('W14: an unlinked discount on several lines goes back whole with everything that is left, not with one line', async () => {
  const rows = [count(1, 1, 1, 10000), { ...count(1, 1, 2, 10000, 1), orderLineId: 'L2' }];
  const lines = [...oneLeft, { id: 'L2', quantity: 1, proratedLinePriceWithTax: 10000 }];
  const second = { ...first[0], orderLineId: 'L2' };
  const refund = (chosen: typeof first, totalMinor: number) =>
    countedCase(rows, lines, [{ ...discount, priceWithTax: -6000 }], { lines: chosen, totalMinor }).wire;
  await expect(refund([...first, second], 1400)).resolves.toMatchObject({ totalMinor: 14000 });
  await expect(refund([second], 700)).rejects.toMatchObject({ field: 'lines' });
});

it('R1: converts both ordered splits to the same ISO total', () => {
  const result = vendureRefundResultToIso(applied, jpy);
  expect(result.refund).toStrictEqual({ totalMinor: 200, byMethod: { cash: 100, card: 100 }, refunds: refund.refunds.map(entry => ({ ...entry, totalMinor: 100 })) });
  expect(parseCommandResult(result)).toStrictEqual(result);
});

it('keeps page methods when converting refund amounts to ISO units', () => {
  const pageMethods = { card: { methodId: 'stripe', name: 'Card (Stripe)', cash: false } };
  const result = vendureRefundResultToIso({ ...applied, refund: { ...refund, pageMethods } }, jpy);
  expect(result.refund).toMatchObject({ byMethod: { cash: 100, card: 100 }, pageMethods });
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

it('keeps the released mark of a rejected result on the way to ISO units (#3250)', () => {
  const result = parseCommandResult({ id: 'c', status: 'rejected', error: { code: 'forbidden', message: 'No.' }, released: true });
  expect(vendureRefundResultToIso(result, jpy)).toStrictEqual(result);
  expect(vendureRefundResultToIso(result, jpy).released).toBe(true);
});

it.each([
  ['amount_mismatch', { expectedMinor: 19900, serverMinor: 20000 }, { expectedMinor: 199, serverMinor: 200 }],
  ['cash_rounding_mismatch', { expectedRoundingMinor: 200 }, { expectedRoundingMinor: 2 }],
  ['cash_rounding_mismatch', { expectedRoundingMinor: 250 }, { expectedRoundingOffGrid: true }],
] as const)('keeps released when converting %s with %j to ISO units', (code, data, expected) => {
  const result = vendureRefundResultToIso({ ...rejection(data, code), released: true }, jpy);
  expect(result).toStrictEqual({ ...rejection(expected, code), released: true });
});
