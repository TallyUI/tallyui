import { describe, expect, it } from 'vitest';
import type { PosRefund } from './pos-refund';
import { refundPartsOf } from './refund-parts';

const owed = (totalMinor: number, methodId = 'card') => ({ paymentId: 'p', methodId, totalMinor });
const leg = (state: string, totalMinor: number) => ({ id: 'r', paymentId: 'p', state, totalMinor });
const applied = (result: unknown) => ({ orderId: 'store', status: 'applied', result }) as PosRefund;
const partial = { totalMinor: 600, byMethod: { card: 600 }, refunds: [leg('succeeded', 600)], owed: [owed(400)] };
const pending = { totalMinor: 1000, byMethod: { card: 1000 }, refunds: [leg('pending', 1000)] };
const card = { methodId: 'card', amountMinor: 400 };
const empty = { owed: [], unconfirmedMinor: 0 };

describe('refundPartsOf', () => {
  it('2: keeps the owed part separate from the successful leg', () => {
    expect(refundPartsOf([applied(partial)], 'store')).toStrictEqual({ owed: [card], unconfirmedMinor: 0 });
  });

  it('5: counts a pending card leg as unconfirmed', () => {
    expect(refundPartsOf([applied(pending)], 'store')).toStrictEqual({ owed: [], unconfirmedMinor: 1000 });
  });

  it('7: cash waits for no provider', () => {
    const cash = { ...pending, byMethod: { cash: 1000 }, refunds: [leg('Pending', 1000)] };
    expect(refundPartsOf([applied(cash)], 'store')).toStrictEqual(empty);
  });

  it('1: no records', () => {
    expect(refundPartsOf([], 'store')).toStrictEqual(empty);
  });

  it('3: preserves the first occurrence of each method', () => {
    expect(refundPartsOf([applied({ owed: [owed(300), owed(200, 'gift')] })], 'store')).toStrictEqual({
      owed: [{ methodId: 'card', amountMinor: 300 }, { methodId: 'gift', amountMinor: 200 }], unconfirmedMinor: 0,
    });
  });

  it('4: sums the same method across refunds', () => {
    const refund = applied({ owed: [owed(100)] });
    expect(refundPartsOf([refund, refund], 'store')).toStrictEqual({ owed: [{ methodId: 'card', amountMinor: 200 }], unconfirmedMinor: 0 });
  });

  it('6: ignores case in the pending state', () => {
    const refund = applied({ ...pending, refunds: [leg('Pending', 1000)] });
    expect(refundPartsOf([refund], 'store')).toStrictEqual({ owed: [], unconfirmedMinor: 1000 });
  });

  it('8: excludes cash taken on the payment page and caps each refund separately', () => {
    const pageMethods = { cod: { methodId: 'cod', name: 'Cash', cash: true } };
    const page = { ...pending, byMethod: { cod: 1000 }, pageMethods };
    expect(refundPartsOf([applied(page)], 'store')).toStrictEqual(empty);
    const mixed = applied({ ...page, byMethod: { cod: 200, cash: 100, card: 700 } });
    expect(refundPartsOf([mixed, applied(partial)], 'store')).toStrictEqual({ owed: [card], unconfirmedMinor: 700 });
    const excess = applied({ ...page, byMethod: { cash: 1100 } });
    expect(refundPartsOf([mixed, applied(pending), excess], 'store')).toStrictEqual({ owed: [], unconfirmedMinor: 1700 });
  });

  it('9: reports owed and pending together', () => {
    const refund = applied({ ...partial, refunds: [leg('pending', 600)] });
    expect(refundPartsOf([refund], 'store')).toStrictEqual({ owed: [card], unconfirmedMinor: 600 });
  });

  it.each(['pending', 'rejected', 'unsent'] as const)('10: skips %s records', (status) => {
    expect(refundPartsOf([{ ...applied({ ...pending, owed: [owed(400)] }), status }], 'store')).toStrictEqual(empty);
  });

  it('11: ignores another order', () => {
    expect(refundPartsOf([applied({ ...pending, owed: [owed(400)] })], 'other')).toStrictEqual(empty);
  });

  it('12: skips malformed entries and keeps valid parts', () => {
    const bad = [null, { ...owed(0, 'gift'), state: 'pending' },
      ...[-1, 0.5, '20', Number.MAX_SAFE_INTEGER + 1].map((totalMinor) => ({ ...owed(1), state: 'pending', totalMinor }))];
    const refunds = [null, applied({ owed: {} }), applied({ owed: [...bad, owed(400)] }),
      applied({ ...pending, refunds: [...bad, leg('PENDING', 100), leg('pending', 200)] })] as PosRefund[];
    expect(refundPartsOf(refunds, 'store')).toStrictEqual({ owed: [card], unconfirmedMinor: 300 });
  });
});
