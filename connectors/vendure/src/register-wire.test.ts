import { expect, it, vi } from 'vitest';
import { createVendureRegisterTransport, vendureRecountCountedToStore, vendureStoreMinor } from './index';

const active = { register: 6, moneyUnits: 'store' } as const;
const results = (...rows: object[]) => ({ kind: 'results', results: rows });
function setup(currency: string | undefined, precision: number, outcome: object = results(), capabilities: Parameters<typeof createVendureRegisterTransport>[1]['capabilities'] = () => active) {
  const send = vi.fn<(batch: object[], context?: unknown) => Promise<object>>().mockResolvedValue(outcome);
  return { send, wire: createVendureRegisterTransport({ send }, { precision, currency, capabilities }) };
}
const envelope = (type: string, payload: object, version = 1) => ({ id: type, type: `register.${type}`, version, payload });
const batch = (unit: number, version = 1) => [
  envelope('session.open', { sessionId: 's', countedFloatMinor: unit, expectedFloatMinor: 2 * unit, openingVarianceMinor: -unit }, version),
  envelope('session.transition', { counted: { cash: unit, card: 2 * unit } }, version),
  envelope('movement.record', { amountMinor: unit }, version), envelope('movement.void', { voids: 'm' }, version),
  envelope('closure.submit', { sessionId: 's', countNote: 'note', approval: 'proof', orderIds: ['o'], tillExpected: { cash: unit }, counted: { cash: 2 * unit },
    periodSalesTotalMinor: unit, periodRefundsTotalMinor: -unit, perpetualSalesTotalMinor: 3 * unit, perpetualRefundsTotalMinor: -2 * unit,
    unsyncedTotalMinor: unit, openingFloat: { countedMinor: unit, expectedMinor: 2 * unit, varianceMinor: -unit } }, version),
];
it.each([[undefined, 2, undefined], ['JPY', 2, { register: 6 }], ['JPY', 2, { ...active, register: 5 }], ['EUR', 2, active], ['KWD', 3, active]] as const)(
  'passes %s p%i through by identity for %j', async (currency, precision, caps) => {
    const outcome = results(), input = batch(10), context = {}, { wire, send } = setup(currency, precision, outcome, () => caps);
    expect(await wire.send(input, context)).toBe(outcome);
    expect(send.mock.calls[0][0]).toBe(input); expect(send.mock.calls[0][1]).toBe(context);
  });
it.each([2, 3].flatMap(precision => [undefined, '', 'eur', 'XXX', 'EURO'].map(currency => ({ precision, currency }))))(
  'refuses unknown $currency before comparing precision $precision', async ({ currency, precision }) => {
    const { wire, send } = setup(currency, precision);
    expect(await wire.send(batch(10))).toEqual({ kind: 'refused', status: 0, reason: 'vendure_currency_unknown' });
    expect(send).not.toHaveBeenCalled();
  });
it.each([undefined, 'XXX'])('refuses the whole mixed batch for currency %s', async currency => {
  const { wire, send } = setup(currency, 2), [open, , movement] = batch(10);
  const order = { id: 'order', type: 'order.create', version: 1, payload: {} };
  const refund = { id: 'refund', type: 'order.refund', version: 1, payload: {} };
  expect(await wire.send([order, open, refund, movement])).toEqual({ kind: 'refused', status: 0, reason: 'vendure_currency_unknown' });
  expect(send).not.toHaveBeenCalled();
});
it.each([['JPY', 2, 1000], ['EUR', 3, 100], ['KWD', 2, 1]] as const)('sends exact %s p%i register amounts', async (currency, precision, unit) => {
  const { wire, send } = setup(currency, precision), other = { type: 'order.create', id: 'order', version: 2, payload: {} };
  await wire.send([...batch(10), other]);
  expect(send.mock.calls[0][0]).toStrictEqual([...batch(unit, 6), other]); expect(send.mock.calls[0][0][5]).toBe(other);
});
it.each([['KWD', 11, true], ['KWD', 11, false], ['JPY', Number.MAX_SAFE_INTEGER, false], ['JPY', 1.5, false]] as const)(
  '%s refuses movement %i and stops the ledger (prefix %s)', async (currency, amountMinor, prefix) => {
    const [open, , movement, , closure] = batch(10), register = { session: { openingFloatMinor: 10 } };
    const { wire, send } = setup(currency, 2, results({ id: open.id, status: 'applied', register }));
    const message = currency === 'KWD' ? 'This store keeps KWD to 2 decimal places, so 0.011 cannot be recorded exactly. Ask the store owner to set the money precision to 3.' : "amountMinor is too large to send in this store's money units";
    const data = currency === 'KWD' ? { field: 'amountMinor', currency, precision: 2, amountMinor: 11, needed: 3 } : { field: 'amountMinor' };
    const rejected = { id: movement.id, status: 'rejected', error: { code: 'store_precision', message, data } };
    expect(await wire.send([...(prefix ? [open] : []), { ...movement, payload: { amountMinor } }, closure])).toStrictEqual(
      results(...(prefix ? [{ id: open.id, status: 'applied', register: { session: { openingFloatMinor: 100 } } }] : []), rejected));
    if (prefix) expect(send.mock.calls).toEqual([[[batch(1, 6)[0]], undefined]]); else expect(send).not.toHaveBeenCalled();
  });
it('formats the refused amount at the currency\'s decimals', () => {
  expect(() => vendureStoreMinor(-1011, 'x', 2, 'KWD')).toThrow('so -1.011 cannot be recorded exactly');
  expect(() => vendureStoreMinor(5, 'x', 1, 'KWD')).toThrowError(expect.objectContaining({
    message: expect.stringContaining('so 0.005 cannot be recorded exactly'), data: { currency: 'KWD', precision: 1, amountMinor: 5, needed: 3 },
  }));
  expect(() => vendureRecountCountedToStore({ cash: 11 }, { currency: 'KWD', precision: 2, capabilities: active })).toThrowError(expect.objectContaining({
    field: 'counted.cash', data: { currency: 'KWD', precision: 2, amountMinor: 11, needed: 3 },
  }));
});
const figures = (cash: number, openingFloatMinor: number, sales: number, refunds: number, expected: number, variance: number) => ({
  session: { id: 's', expected: { cash }, openingFloatMinor, salesCount: 7 }, counters: { lastClosureNumber: 7, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds },
  closure: { id: 'c', expected: { cash: expected }, variance: { cash: variance } },
});
const applied = (register: object) => ({ id: 'session.open', status: 'applied', register });
it('rounds register figures half away from zero without changing other fields', async () => {
  const { wire } = setup('JPY', 2, results(applied(figures(19950, 1000050, 10049, -50, 150, -50))));
  expect(await wire.send(batch(10))).toStrictEqual(results(applied(figures(200, 10001, 100, -1, 2, -1))));
});
const failure = (status: string, code: string, data?: object) => ({ id: 'session.open', status, error: { code, message: 'detail', ...(data ? { data } : {}) } });
it.each([['EUR', 3, 10005, 1000, 'rejected'], ['EUR', 3, 10005, 1000, 'duplicate'], ['JPY', 2, 10049, 100, 'rejected'],
  ['JPY', 2, 0, 0, 'rejected'], ['KWD', 2, 5, 50, 'rejected'], ['KWD', 2, Number.MAX_SAFE_INTEGER, undefined, 'duplicate'],
  ['EUR', 3, -1, undefined, 'rejected']] as const)('bounds %s p%i threshold %i to %s on %s', async (currency, precision, raw, bound, status) => {
  const approval = (data?: object) => failure(status, 'register_approval_required', data);
  const { wire } = setup(currency, precision, results(approval({ thresholdMinor: raw, variance: { cash: 10010 } })));
  expect(await wire.send(batch(10))).toStrictEqual(results(approval(bound === undefined ? undefined : { thresholdMinor: bound,
    variance: { cash: currency === 'EUR' ? 1001 : currency === 'JPY' ? 100 : 100100 } })));
});
it('converts only the money counters in a closure-number refusal', async () => {
  const invalid = (sales: number, refunds: number) => failure('rejected', 'register_closure_number_invalid', { counters: {
    lastClosureNumber: 7, perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds } });
  expect(await setup('JPY', 2, results(invalid(10049, 150))).wire.send(batch(10))).toStrictEqual(results(invalid(100, 2)));
});
it('T17: a command result and a number refusal without the totals keep them missing', async () => {
  const number = { lastClosureNumber: 7 };
  const rows = (counters: object) => [applied({ counters }), failure('rejected', 'register_closure_number_invalid', { counters })];
  for (const [store, till] of [[number, number], [{ ...number, perpetualSalesTotalMinor: 10049 }, { ...number, perpetualSalesTotalMinor: 100 }],
    [{ ...number, perpetualSalesTotalMinor: 10049, perpetualRefundsTotalMinor: 150 }, { ...number, perpetualSalesTotalMinor: 100, perpetualRefundsTotalMinor: 2 }]]) {
    for (const [index, row] of rows(store).entries()) {
      expect(await setup('JPY', 2, results(row)).wire.send(batch(10))).toStrictEqual(results(rows(till)[index]));
    }
  }
});
it.each([failure('rejected', 'other', { x: 19950 }), applied({ session: { openingFloatMinor: 1.5 } }),
  { ...applied({ session: { openingFloatMinor: 150 } }), id: 'not-sent' }])('preserves unchanged result %j', async row => {
  const outcome = await setup('JPY', 2, results(row)).wire.send(batch(10));
  expect((outcome as ReturnType<typeof results>).results[0]).toBe(row);
});
it.each(['retry', 'refused', 'unauthorized'])('returns %s by identity', async kind => {
  const outcome = { kind }; expect(await setup('JPY', 2, outcome).wire.send(batch(10))).toBe(outcome);
});

const seven = { ...active, register: 7 };
const heldClosure = (unit: number) => envelope('closure.submit', { heldPayments: [
  { clientPaymentId: 'p', method: 'cash', amountMinor: unit }, { clientPaymentId: 'q', method: 'external', amountMinor: 2 * unit },
] }, 7);
it.each([[3, 100], [1, 1]])('E5 converts every held payment at EUR precision %i and keeps v7', async (precision, unit) => {
  const { wire, send } = setup('EUR', precision, results(), () => seven);
  const input = heldClosure(10);
  await wire.send([input]);
  const sent = send.mock.calls[0][0][0] as { payload: { heldPayments: unknown } };
  expect(Array.isArray(sent.payload.heldPayments)).toBe(true);
  expect(sent).toStrictEqual(heldClosure(unit));
  expect(input).toStrictEqual(heldClosure(10));
});
it('E6 keeps earlier commands including a v5 closure on wire version 6', async () => {
  const { wire, send } = setup('EUR', 3, results(), () => seven);
  const input = batch(10);
  input[4].version = 5;
  await wire.send(input);
  expect(send.mock.calls[0][0]).toStrictEqual(batch(100, 6));
});
it('E7 refuses an inexact held amount by its indexed path', async () => {
  const { wire, send } = setup('EUR', 1, results(), () => seven);
  expect(await wire.send([heldClosure(11)])).toMatchObject({ results: [{ status: 'rejected',
    error: { code: 'store_precision', data: { field: 'heldPayments.0.amountMinor' } } }] });
  expect(send).not.toHaveBeenCalled();
});
it.each([[2, seven], [3, { register: 7 }]] as const)('E8 passes v7 through by identity at precision %i', async (precision, caps) => {
  const { wire, send } = setup('EUR', precision, results(), () => caps);
  const input = [heldClosure(10)];
  await wire.send(input);
  expect(send.mock.calls[0][0]).toBe(input);
});

const refundClosure = (cash: number) => envelope('closure.submit', { counted: { cash }, refundIds: ['own', 'late'] }, 7);
it('E5 converts money and keeps v7 refund ids alongside v6 commands', async () => {
  const { wire, send } = setup('EUR', 3, results(), () => seven);
  const input = batch(10);
  input[4].version = 5;
  await wire.send([...input, refundClosure(10)]);
  expect(send.mock.calls[0][0]).toStrictEqual([...batch(100, 6), refundClosure(100)]);
});
it.each([['E6', 2, seven], ['E7', 3, { register: 7 }]] as const)('%s passes refund ids through by identity at precision %i', async (_, precision, caps) => {
  const { wire, send } = setup('EUR', precision, results(), () => caps);
  const input = [...batch(10), refundClosure(10)];
  await wire.send(input);
  expect(send.mock.calls[0][0]).toBe(input);
});

it('C13 scales signed late amounts and taxes but keeps sale counts, rates and version 8', async () => {
  const { wire, send } = setup('EUR', 3, results(), () => ({ ...active, register: 8 }));
  const closure = (unit: number) => envelope('closure.submit', { latePayments: [1, -1].map(sign => ({
    clientOrderId: 'o' + sign, clientPaymentId: 'p' + sign, sessionId: 's', state: 'captured', amountMinor: sign * 12 * unit,
    saleCount: -sign, taxRates: [{ ratePpm: 200000, code: 'VAT', netMinor: -sign * 10 * unit, taxMinor: -sign * 2 * unit }],
  })) }, 8);
  await wire.send([closure(1)]);
  expect(send.mock.calls[0][0]).toStrictEqual([closure(10)]);
});
