import { expect, it, vi } from 'vitest';
import { type VendureMoneyUnits, VendureRegisterPrecisionError, vendureRegisterInfoToIso, vendureStoreClosureToIso, vendureStoreRefundToIso,
  vendureSettleOutcomeToIso, vendureCapabilitiesToIso, vendureRecountCountedToStore, vendureSettlePayToStore, vendureSettleReverseToStore } from './index';

const active = { moneyUnits: 'store' } as const;
const jpy = { precision: 2, currency: 'JPY', capabilities: active };
const request = { storeOrderId: 'order', clientOrderId: 'client', attemptId: 'attempt' };
const closure = { id: 'closure', number: 4, registerId: 'register', sessionId: 'session', openedAt: 'open', closedAt: 'close',
  reason: 'reason', printCount: 1, unsyncedCount: 0 };
function examples(units: VendureMoneyUnits, raw: number, threshold: number, amount: number) {
  const currency = units.currency as string;
  const input = {
    info: { id: 'register', name: 'Till', defaultFloatMinor: raw }, closure: { ...closure, variance: { cash: -raw } },
    refund: { id: 'refund', orderId: 'order', refundedAt: 'date', currency, amountMinor: raw },
    outcome: { kind: 'changed' as const, status: 'paid', capturedMinor: raw }, caps: { ...units.capabilities, registerApproval: { thresholdMinor: threshold } },
    counted: { cash: amount }, pay: { ...request, currency, payments: [{ id: 'pay', method: 'cash' as const, amountMinor: amount, tenderedMinor: amount }] },
    reverse: { ...request, legs: [{ paymentId: 'pay', commandId: 'void', amountMinor: amount }] },
  };
  const convert = {
    info: () => vendureRegisterInfoToIso(input.info, units), closure: () => vendureStoreClosureToIso(input.closure, units),
    refund: () => vendureStoreRefundToIso(input.refund, units), outcome: () => vendureSettleOutcomeToIso(input.outcome, units),
    caps: () => vendureCapabilitiesToIso(input.caps, units), counted: () => vendureRecountCountedToStore(input.counted, units),
    pay: () => vendureSettlePayToStore(input.pay, units), reverse: () => vendureSettleReverseToStore(input.reverse, units),
  };
  return { input, convert, keys: Object.keys(convert) as (keyof typeof convert)[] };
}
it('is the identity without moneyUnits store', () => {
  for (const amount of [11, Number.MAX_SAFE_INTEGER + 1]) {
    const { input, convert, keys } = examples({ currency: 'KWD', precision: 2, capabilities: undefined }, amount, amount, amount);
    for (const key of keys) expect(convert[key](), key).toBe(input[key]);
  }
});
it("keeps amounts when the store precision is the currency's", () => {
  const { input, convert, keys } = examples({ ...jpy, currency: 'EUR' }, 250, 250, 70);
  for (const key of keys) expect(convert[key](), key).toBe(input[key]);
});
const cases = [
  { currency: 'JPY', precision: 2, exponent: 0, raw: 250, iso: 3, threshold: 250, bound: 2, amount: 70, store: 7000 },
  { currency: 'EUR', precision: 3, exponent: 2, raw: 1235, iso: 124, threshold: 1239, bound: 123, amount: 70, store: 700 },
  { currency: 'KWD', precision: 2, exponent: 3, raw: 25, iso: 250, threshold: 25, bound: 250, amount: 250, store: 25 },
];
it.each(cases)('converts register, closure, refund, settlement, threshold and recount at $currency p$precision', row => {
  const { convert, input } = examples({ ...row, capabilities: active }, row.raw, row.threshold, row.amount);
  expect(convert.info().defaultFloatMinor).toBe(row.iso);
  expect(convert.closure()).toStrictEqual({ ...closure, variance: { cash: -row.iso } });
  expect(convert.refund().amountMinor).toBe(row.iso);
  expect(convert.outcome()).toEqual({ ...input.outcome, capturedMinor: row.iso });
  expect(convert.caps().registerApproval.thresholdMinor).toBe(row.bound);
  expect(convert.counted()).toEqual({ cash: row.store });
  expect(convert.pay().payments).toEqual([{ ...input.pay.payments[0], amountMinor: row.store, tenderedMinor: row.store }]);
  expect(convert.reverse().legs).toEqual([{ ...input.reverse.legs[0], amountMinor: row.store }]);
  expect(input.closure.variance.cash).toBe(-row.raw);
  expect(input.pay.payments[0].amountMinor).toBe(row.amount);
});
it.each(cases)("the floor bound keeps the store's gate at $currency p$precision", ({ currency, precision, exponent, threshold }) => {
  const { registerApproval: { thresholdMinor: bound } } = vendureCapabilitiesToIso({ ...active, registerApproval: { thresholdMinor: threshold } }, { currency, precision });
  for (const value of [-bound - 1, -bound, 0, bound, bound + 1]) expect(Math.abs(value) > bound).toBe(
    BigInt(Math.abs(value)) * 10n ** BigInt(precision) > BigInt(threshold) * 10n ** BigInt(exponent));
});
it('drops a threshold that overflows', () => {
  const warn = vi.fn(), caps = { ...active, orderCreate: 1, registerApproval: { thresholdMinor: Math.floor(Number.MAX_SAFE_INTEGER / 100) } };
  expect(vendureCapabilitiesToIso(caps, { precision: 0, currency: 'KWD' }, warn)).toStrictEqual({ ...active, orderCreate: 1 });
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith("The store's register approval threshold does not fit this currency, so the app's own threshold applies");
  expect(caps).toHaveProperty('registerApproval');
});
it('scales every settle payment leg', () => {
  const pay = { ...request, currency: 'KWD', payments: [{ id: 'one', method: 'external' as const, amountMinor: 250 },
    { id: 'two', method: 'cash' as const, amountMinor: 11, tenderedMinor: 100 }] };
  expect(() => vendureSettlePayToStore(pay, jpy)).toThrowError(expect.objectContaining({ field: 'payments[1].amountMinor' }));
  expect(pay.payments[0].amountMinor).toBe(250);
  pay.payments[1].amountMinor = 70;
  expect(vendureSettlePayToStore(pay, jpy).payments).toStrictEqual([{ ...pay.payments[0], amountMinor: 25 }, { ...pay.payments[1], amountMinor: 7, tenderedMinor: 10 }]);
  pay.payments[1].tenderedMinor = 11;
  expect(() => vendureSettlePayToStore(pay, jpy)).toThrowError(expect.objectContaining({ field: 'payments[1].tenderedMinor' }));
});
it.each([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, 0.5])('refuses an amount too large or not a safe integer: %s', amount => {
  const { convert } = examples(jpy, 250, 250, amount);
  for (const [call, field] of [[convert.counted, 'counted.cash'], [convert.pay, 'payments[0].amountMinor'], [convert.reverse, 'legs[0].amountMinor']] as const) {
    expect(call).toThrowError(expect.objectContaining({ field, message: `${field} is too large to send in this store's money units` }));
  }
});
it.each([undefined, '', 'XXX', 'jpy'])('throws for an unknown currency: %s', currency => {
  const { convert, keys } = examples({ ...jpy, currency }, 250, 250, 70);
  for (const key of keys) {
    expect(convert[key]).toThrowError(VendureRegisterPrecisionError);
    expect(convert[key]).toThrowError(expect.objectContaining({ field: 'currency' }));
  }
});
it.each([-1, 2.5, 9])('rejects invalid precision %s only in store units', precision => {
  const { convert, keys } = examples({ ...jpy, precision }, 250, 250, 70);
  for (const key of keys) expect(convert[key]).toThrowError(RangeError);
});
it('leaves absent fields and unchanged settlement outcomes alone', () => {
  const outcome = { kind: 'gone' } as const;
  expect(vendureSettleOutcomeToIso(outcome, jpy)).toBe(outcome);
  expect(vendureStoreClosureToIso({ ...closure, openingFloat: { counted: 0 } }, jpy)).toStrictEqual({ ...closure, openingFloat: { counted: 0 } });
  expect(vendureRegisterInfoToIso({ id: 'r', name: 'Till' }, jpy)).toStrictEqual({ id: 'r', name: 'Till' });
  expect(vendureCapabilitiesToIso(active, jpy)).toStrictEqual(active);
});
