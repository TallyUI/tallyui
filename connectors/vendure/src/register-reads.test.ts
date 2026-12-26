import { expect, it, vi } from 'vitest';
import { type VendureMoneyUnits, VendureRegisterPrecisionError, vendureRegisterInfoToIso, vendureStoreClosureToIso, vendureStoreRefundToIso,
  vendureClosureReadToIso, vendurePaymentMethodToIso, vendureRegisterApprovalToStore, vendureRegisterReadToIso, vendureSalesReportToIso,
  vendureSettleOutcomeToIso, vendureCapabilitiesToIso, vendureRecountCountedToStore, vendureSettlePayToStore, vendureSettleReverseToStore } from './index';

const active = { moneyUnits: 'store' } as const;
const jpy = { precision: 2, currency: 'JPY', capabilities: active };
it('17 preserves the correction kind and rounds -1005 as the negative of +1005 at precision 3', () => {
  const units = { precision: 3, capabilities: active };
  const row = { id: 'r', orderId: 'order', refundedAt: 'date', currency: 'EUR', amountMinor: 1005 };
  const refund = vendureStoreRefundToIso(row, units);
  const correction = vendureStoreRefundToIso({ ...row, kind: 'correction', amountMinor: -1005 }, units);
  expect(refund.amountMinor).toBe(101);
  expect(correction).toMatchObject({ kind: 'correction', amountMinor: -refund.amountMinor });
});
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

const kwd = { ...jpy, currency: 'KWD' };
const eur = { ...jpy, currency: 'EUR', precision: 3 };

function closureRead(amount: number) {
  return { number: 12, unsyncedCount: 7, reason: 'end', tillExpected: { cash: amount, card: amount }, counted: { cash: amount },
    expected: { cash: amount }, variance: { cash: -amount }, periodSalesTotalMinor: amount, periodRefundsTotalMinor: amount,
    perpetualSalesTotalMinor: amount, perpetualRefundsTotalMinor: amount, unsyncedTotalMinor: amount, countedFloatMinor: amount,
    paidInMinor: amount, paidOutMinor: amount };
}

function registerRead(amount: number, smaller: number) {
  return { id: 'r', name: 'Till', counters: { perpetualSalesTotalMinor: amount, perpetualRefundsTotalMinor: smaller },
    session: { status: 'open', countedFloatMinor: amount, expected: { cash: amount, external: smaller }, paidInMinor: amount,
      paidOutMinor: smaller, movements: [{ id: 'm', amountMinor: -amount }], failedRefunds: [{ amountMinor: smaller }] },
    closures: { items: [closureRead(amount), closureRead(smaller)] } };
}

function salesReport(amount: number) {
  return { orders: { salesMinor: amount, taxMinor: amount, discountsMinor: amount, medianMinor: amount, largestMinor: null, count: 150 },
    unsettled: { salesMinor: amount, receivedMinor: amount, received: [{ amountMinor: amount }], unexplainedOrderCount: 150 },
    notPaid: { salesMinor: amount, receivedMinor: amount, received: [{ amountMinor: amount }] }, refunds: { totalMinor: amount, count: 150 },
    byMethod: [{ method: 'cash', salesMinor: amount, refundsMinor: amount, orderCount: 150, refundCount: 150 }],
    byDay: [{ salesMinor: amount, refundsMinor: amount }], byHour: [{ salesMinor: amount, refundsMinor: amount }],
    products: [{ salesMinor: amount, quantity: 150 }], taxes: [{ baseMinor: amount, taxMinor: amount, ratePercent: 150 }],
    categories: [{ salesMinor: amount, itemCount: 150 }], cashRounding: { salesMinor: amount, refundedMinor: amount, netMinor: -amount },
    cashiers: [{ salesMinor: amount }], brands: [{ salesMinor: amount }], online: null };
}

it.each([{ ...jpy, capabilities: undefined }, { ...eur, precision: 2 }])('V1: returns inputs by reference when conversion is inactive: %o', units => {
  const raw = Number.MAX_SAFE_INTEGER + 1;
  const approval = { variance: { cash: raw, external: -raw }, reason: 'r', heldPayments: [{ clientPaymentId: 'p', method: 'cash', amountMinor: raw }] };
  const register = registerRead(raw, raw), closure = closureRead(raw), report = salesReport(raw);
  const fullReport = { ...report, orders: { ...report.orders, largestMinor: raw }, online: { salesMinor: raw } };
  const method = { code: 'cash', rounding: { incrementMinor: raw, mode: 'nearest' } };
  expect(vendureRegisterApprovalToStore(approval, units)).toBe(approval);
  expect(vendureRegisterReadToIso(register, units)).toBe(register);
  expect(vendureClosureReadToIso(closure, units)).toBe(closure);
  expect(vendureSalesReportToIso(fullReport, units)).toBe(fullReport);
  expect(vendurePaymentMethodToIso(method, units)).toBe(method);
});

it('V2: writes signed approval variances without mutating the request', () => {
  const body = { variance: { cash: -7, external: 3 }, reason: 'r' };
  expect(vendureRegisterApprovalToStore(body, jpy)).toStrictEqual({ variance: { cash: -700, external: 300 }, reason: 'r' });
  expect(body).toStrictEqual({ variance: { cash: -7, external: 3 }, reason: 'r' });
});

it('V3: names the inexact approval variance', () => {
  const convert = () => vendureRegisterApprovalToStore({ variance: { cash: 255 } }, kwd);
  expect(convert).toThrowError(VendureRegisterPrecisionError);
  expect(convert).toThrowError(expect.objectContaining({ field: 'variance.cash' }));
});

it('V4: a closureId approval has no variance to convert', () => {
  const body = { closureId: 'c' };
  expect(vendureRegisterApprovalToStore(body, jpy)).toBe(body);
});

it('V4a: converts approval variance and held payments without changing the body', () => {
  const body = { variance: { cash: -7 }, reason: 'r', heldPayments: [
    { clientPaymentId: 'p', method: 'cash', amountMinor: 3 }, { clientPaymentId: 'q', method: 'external', amountMinor: 12 },
  ] };
  const before = structuredClone(body);
  expect(vendureRegisterApprovalToStore(body, jpy)).toStrictEqual({ variance: { cash: -700 }, reason: 'r', heldPayments: [
    { clientPaymentId: 'p', method: 'cash', amountMinor: 300 }, { clientPaymentId: 'q', method: 'external', amountMinor: 1200 },
  ] });
  expect(body).toStrictEqual(before);
});

it('V4b: names the inexact held payment in an approval', () => {
  const body = { variance: { cash: 250 }, heldPayments: [{ clientPaymentId: 'p', method: 'cash', amountMinor: 255 }] };
  const convert = () => vendureRegisterApprovalToStore(body, kwd);
  expect(convert).toThrowError(VendureRegisterPrecisionError);
  expect(convert).toThrowError(expect.objectContaining({ field: 'heldPayments[0].amountMinor' }));
});

it('V4c: preserves an empty list of held payments in an approval', () => {
  expect(vendureRegisterApprovalToStore({ variance: { cash: -7 }, heldPayments: [] }, jpy))
    .toStrictEqual({ variance: { cash: -700 }, heldPayments: [] });
});

it('V4d: leaves held payments absent from an approval', () => {
  expect(vendureRegisterApprovalToStore({ variance: { cash: -7 } }, jpy)).toStrictEqual({ variance: { cash: -700 } });
});

it('V5: rounds each register figure and both embedded closures', () => {
  const register = registerRead(250, 249);
  expect(vendureRegisterReadToIso(register, jpy)).toStrictEqual(registerRead(3, 2));
  expect(register).toStrictEqual(registerRead(250, 249));
});

it('V6: multiplies the live session figures on a partial register read', () => {
  expect(vendureRegisterReadToIso({ session: { countedFloatMinor: 25, expected: { cash: 7 } } }, kwd))
    .toStrictEqual({ session: { countedFloatMinor: 250, expected: { cash: 70 } } });
});

it('V7: rounds signed figures on a standalone closure', () => {
  expect(vendureClosureReadToIso(closureRead(1235), eur)).toStrictEqual(closureRead(124));
});

it('V8: scales every v6 report figure, leaving nulls, counts and rates alone', () => {
  expect(vendureSalesReportToIso(salesReport(250), jpy)).toStrictEqual(salesReport(3));
});

it('V8b: converts largest and online figures when present', () => {
  expect(vendureSalesReportToIso({ orders: { largestMinor: 250 }, online: { salesMinor: 250 } }, jpy))
    .toStrictEqual({ orders: { largestMinor: 3 }, online: { salesMinor: 3 } });
});

it('V9: converts the store total independently of its rounded parts', () => {
  const report = { orders: { salesMinor: 300 }, byMethod: [{ method: 'cash', salesMinor: 150 }, { method: 'card', salesMinor: 150 }] };
  expect(vendureSalesReportToIso(report, jpy)).toStrictEqual({ orders: { salesMinor: 3 },
    byMethod: [{ method: 'cash', salesMinor: 2 }, { method: 'card', salesMinor: 2 }] });
});

it('V10: converts a v1 report without manufacturing later sections', () => {
  const v1 = (amount: number) => ({ orders: { salesMinor: amount, taxMinor: amount, discountsMinor: amount }, refunds: { totalMinor: amount },
    byMethod: [{ salesMinor: amount, refundsMinor: amount }], byDay: [{ salesMinor: amount, refundsMinor: amount }] });
  expect(vendureSalesReportToIso(v1(250), jpy)).toStrictEqual(v1(3));
});

const cashOk = { code: 'cash', rounding: { incrementMinor: 1000, mode: 'nearest' } };
const cashBad = { code: 'cash-jp', rounding: { incrementMinor: 50 } };
const card = { code: 'card', rounding: null };

it('V11: converts an exact cash increment', () => {
  expect(vendurePaymentMethodToIso(cashOk, jpy)).toStrictEqual({ code: 'cash', rounding: { incrementMinor: 10, mode: 'nearest' } });
});

it.each([
  [cashBad, jpy, 'paymentMethods.cash-jp.rounding.incrementMinor', 0],
  [{ rounding: { incrementMinor: 5 } }, eur, 'rounding.incrementMinor', 2],
] as const)('V12: refuses the off-grid increment on %o', (method, units, field, needed) => {
  const convert = () => vendurePaymentMethodToIso(method, units);
  expect(convert).toThrowError(VendureRegisterPrecisionError);
  expect(convert).toThrowError(expect.objectContaining({ field, message: `This cash method's rounding cannot be paid in ${units.currency}; fix it in the store.`,
    data: { currency: units.currency, precision: units.precision, amountMinor: method.rounding.incrementMinor, needed } }));
});

it.each([card, { code: 'card' }])('V13: preserves an unrounded method by reference: %o', method => {
  expect(vendurePaymentMethodToIso(method, jpy)).toBe(method);
});

it('V14: multiplies a cash increment for KWD', () => {
  expect(vendurePaymentMethodToIso({ rounding: { incrementMinor: 5 } }, kwd)).toStrictEqual({ rounding: { incrementMinor: 50 } });
});

it('V15: an unusable cash method does not stop other tenders', () => {
  const results = [cashBad, cashOk, card].map(method => {
    try { return vendurePaymentMethodToIso(method, jpy); } catch (error) { return error; }
  });
  expect(results[0]).toBeInstanceOf(VendureRegisterPrecisionError);
  expect(results[1]).toStrictEqual({ code: 'cash', rounding: { incrementMinor: 10, mode: 'nearest' } });
  expect(results[2]).toBe(card);
});

it('copies only changed paths and skips nonnumeric leaves and non-object branches', () => {
  const unchanged = { amountMinor: '250' };
  const session = { expected: undefined, movements: [unchanged, null, { amountMinor: 250 }] };
  const register = { session, counters: { perpetualSalesTotalMinor: 0 }, closures: false };
  const result = vendureRegisterReadToIso(register, jpy);
  expect(result.session.movements).toStrictEqual([unchanged, null, { amountMinor: 3 }]);
  expect(result.session.movements[0]).toBe(unchanged);
  expect(result.counters).toBe(register.counters);
});

const counted = { id: 'r', name: 'Till', counters: { lastClosureNumber: 250, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 } };
it("V1 (register counters): converts a register's totals with its float, never the closure number", () => {
  expect(vendureRegisterInfoToIso({ ...counted, defaultFloatMinor: 15000 }, jpy)).toStrictEqual({ id: 'r', name: 'Till', defaultFloatMinor: 150,
    counters: { lastClosureNumber: 250, perpetualSalesTotalMinor: 1235, perpetualRefundsTotalMinor: 10 } });
});

it('V2 (register counters): converts the totals of a register without a float', () => {
  expect(vendureRegisterInfoToIso(counted, kwd)).toStrictEqual({ id: 'r', name: 'Till',
    counters: { lastClosureNumber: 250, perpetualSalesTotalMinor: 1234500, perpetualRefundsTotalMinor: 10000 } });
});

it('V3 (register counters): a register without counters converts as before', () => {
  expect(vendureRegisterInfoToIso({ id: 'r', name: 'Till', defaultFloatMinor: 15000 }, jpy)).toStrictEqual({ id: 'r', name: 'Till', defaultFloatMinor: 150 });
  const bare = { id: 'r', name: 'Till' };
  expect(vendureRegisterInfoToIso(bare, jpy)).toBe(bare);
});

it('V4 (register counters): gives the same object back when there is nothing to scale', () => {
  expect(vendureRegisterInfoToIso(counted, { ...jpy, currency: 'EUR' })).toBe(counted);
  expect(vendureRegisterInfoToIso(counted, { ...jpy, capabilities: undefined })).toBe(counted);
});

it('T17 (register counters): converts the totals that are there, and a missing one stays missing', () => {
  const partly = (counters: object) => vendureRegisterInfoToIso({ id: 'r', name: 'Till', counters: { lastClosureNumber: 250, ...counters } }, jpy).counters;
  expect(partly({ perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 })).toStrictEqual(
    { lastClosureNumber: 250, perpetualSalesTotalMinor: 1235, perpetualRefundsTotalMinor: 10 });
  expect(partly({})).toStrictEqual({ lastClosureNumber: 250 });
  expect(partly({ perpetualSalesTotalMinor: 123450 })).toStrictEqual({ lastClosureNumber: 250, perpetualSalesTotalMinor: 1235 });
});
