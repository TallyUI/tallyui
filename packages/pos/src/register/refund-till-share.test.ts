import { describe, expect, it } from 'vitest';
import type { RefundRow } from './expected';
import { isOwnPaymentOnly, refundOwnPaymentMinor, tillShareOfRefundTax } from './refund-till-share';

const GST = { ratePpm: 100_000, netMinor: 1000, taxMinor: 100 };
const tax = { taxMinor: 100, rates: [GST] };
const mixed = { tillMinor: 300, roundingMinor: 0, ownMinor: 800 };

describe('refund till share (#1916)', () => {
  it('U1: till-only keeps the same tax object', () => {
    const result = tillShareOfRefundTax(tax, { tillMinor: 1100, roundingMinor: 0, ownMinor: 0 });
    expect(result).toStrictEqual({ tax, exact: true });
    expect(result.tax).toBe(tax);
  });

  it('U2: a mixed refund splits the rate into till net and tax', () => {
    expect(tillShareOfRefundTax(tax, mixed)).toStrictEqual({
      tax: { taxMinor: 27, rates: [{ ratePpm: 100_000, netMinor: 273, taxMinor: 27 }] }, exact: true,
    });
  });

  it('U3: two rates split by remainder and keep their codes', () => {
    const pst = { code: 'PST', ratePpm: 50_000, netMinor: 1000, taxMinor: 50 };
    expect(tillShareOfRefundTax({ taxMinor: 150, rates: [GST, pst] }, { tillMinor: 1000, roundingMinor: 0, ownMinor: 1150 }))
      .toStrictEqual({ tax: { taxMinor: 70, rates: [{ ratePpm: 100_000, netMinor: 465, taxMinor: 47 },
        { code: 'PST', ratePpm: 50_000, netMinor: 465, taxMinor: 23 }] }, exact: true });
  });

  it('U4: negative cash rounding increases the till weight', () => {
    expect(tillShareOfRefundTax({ taxMinor: 100, rates: [{ ...GST, netMinor: 1002 }] }, { ...mixed, roundingMinor: -2 }))
      .toStrictEqual({ tax: { taxMinor: 27, rates: [{ ratePpm: 100_000, netMinor: 275, taxMinor: 27 }] }, exact: true });
  });

  it('U5: unassigned tax splits without adding a rates key', () => {
    expect(tillShareOfRefundTax({ taxMinor: 100 }, mixed)).toStrictEqual({ tax: { taxMinor: 27 }, exact: true });
  });

  it('U6: absent tax stays absent', () => {
    expect(tillShareOfRefundTax(undefined, mixed)).toStrictEqual({ tax: undefined, exact: true });
  });

  it('U7: a fractional amount keeps the original tax as inexact', () => {
    const fractional = { taxMinor: 100, rates: [{ ...GST, netMinor: 1000.5 }] };
    const result = tillShareOfRefundTax(fractional, mixed);
    expect(result).toStrictEqual({ tax: fractional, exact: false });
    expect(result.tax).toBe(fractional);
  });

  it('U8: an own-only refund has zero till net and tax', () => {
    expect(tillShareOfRefundTax(tax, { tillMinor: 0, roundingMinor: 0, ownMinor: 1100 }))
      .toStrictEqual({ tax: { taxMinor: 0, rates: [{ ratePpm: 100_000, netMinor: 0, taxMinor: 0 }] }, exact: true });
  });

  it('U9: only a valid own payment without till money is own-only', () => {
    const base = { totalMinor: 1100, refunds: [] };
    const cases: Array<[RefundRow['result'], number, boolean]> = [
      [{ ...base, byMethod: {}, ownPaymentMinor: 1100 }, 1100, true],
      [{ ...base, byMethod: { cash: 300 }, ownPaymentMinor: 800 }, 800, false],
      [{ ...base, byMethod: { cash: 300 } }, 0, false],
      [{ ...base, byMethod: {}, ownPaymentMinor: -1 }, 0, false],
      [undefined, 0, false],
    ];
    for (const [result, own, only] of cases) {
      const refund = { id: 'refund', sessionId: 'session', status: 'applied' as const, result };
      expect([refundOwnPaymentMinor(refund), isOwnPaymentOnly(refund)]).toStrictEqual([own, only]);
    }
  });
});
