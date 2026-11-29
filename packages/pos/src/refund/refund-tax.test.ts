import { describe, expect, it } from 'vitest';
import { priceRefund, type EarlierRefund } from '@tallyui/core';
import { refundTaxOf } from './refund-tax';

const L3 = {
  id: 'a', quantity: 3, totalMinor: 3000, taxMinor: 391,
  taxLines: [{ code: 'GST', ratePpm: 100000, amountMinor: 301 }, { code: 'PST', ratePpm: 30000, amountMinor: 90 }],
};
const requestA = { orderLineId: 'a', quantity: 1, restock: false };
const single = [{ code: 'GST', ratePpm: 100000 }];

describe('refundTaxOf', () => {
  it('RT1: assigns the whole line to its own stacked rates', () => {
    expect(refundTaxOf({ lines: [L3], refunds: [], request: [{ ...requestA, quantity: 3 }] })).toStrictEqual({
      taxMinor: 391,
      rates: [
        { code: 'GST', ratePpm: 100000, netMinor: 3000, taxMinor: 301 },
        { code: 'PST', ratePpm: 30000, netMinor: 3000, taxMinor: 90 },
      ],
    });
  });

  it('RT2: successive refunds conserve each row and each priced tax share', () => {
    const first = refundTaxOf({ lines: [L3], refunds: [], request: [requestA] });
    const refunds = [{ lines: [requestA] }];
    const request = [{ ...requestA, quantity: 2 }];
    const second = refundTaxOf({ lines: [L3], refunds, request });
    expect(first.rates!.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(130);
    expect(first.rates!.map((rate, index) => rate.taxMinor + second.rates![index].taxMinor)).toStrictEqual([301, 90]);
    for (const [result, priced] of [
      [first, priceRefund([L3], [], [requestA])], [second, priceRefund([L3], refunds, request)],
    ] as const) {
      expect(result.rates!.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(priced.taxMinor);
      expect(result.taxMinor).toBe(priced.taxMinor);
    }
  });

  it('RT3: merges shared rates and leaves missing rows unassigned', () => {
    const lines = [
      { id: 'a', quantity: 1, totalMinor: 1000, taxMinor: 100, taxLines: [{ ...single[0], amountMinor: 100 }] },
      { id: 'b', quantity: 1, totalMinor: 2000, taxMinor: 200, taxLines: [{ ...single[0], amountMinor: 200 }] },
      { id: 'c', quantity: 2, totalMinor: 1000, taxMinor: 200 },
    ];
    const request = lines.map((line) => ({ ...requestA, orderLineId: line.id }));
    const result = refundTaxOf({ lines, refunds: [], request });
    expect(result.rates).toStrictEqual([{ ...single[0], netMinor: 3000, taxMinor: 300 }]);
    expect(result.taxMinor - result.rates!.reduce((sum, rate) => sum + rate.taxMinor, 0))
      .toBe(priceRefund([lines[2]], [], [request[2]]).taxMinor);
  });

  it('RT4: rejects unusable rows without assigning a rate', () => {
    for (const taxLines of [
      [{ ratePpm: 100000, amountMinor: 390 }],
      [{ ratePpm: 100000, amountMinor: 392 }, { ratePpm: 30000, amountMinor: -1 }],
    ]) {
      expect(refundTaxOf({ lines: [{ ...L3, taxLines }], refunds: [], request: [requestA] }))
        .toStrictEqual({ taxMinor: 130 });
    }
  });

  it('RT5: assigns proportional shipping tax only when shipping is supplied', () => {
    const args = { lines: [L3], refunds: [], request: [requestA] };
    const result = refundTaxOf({ ...args, shipping: {
      lines: [{ totalMinor: 1000, taxMinor: 100, taxLines: [{ ratePpm: 100000, amountMinor: 100 }] }],
      refundableMinor: 1100, amountMinor: 550,
    } });
    const withoutShipping = refundTaxOf(args);
    expect(withoutShipping.taxMinor).toBe(priceRefund([L3], [], [requestA]).taxMinor);
    expect(result).toStrictEqual({
      taxMinor: withoutShipping.taxMinor + 50,
      rates: [...withoutShipping.rates!, { ratePpm: 100000, netMinor: 500, taxMinor: 50 }],
    });
  });

  it('RT6: every quantity partition conserves both rows and every priced share', { timeout: 60_000 }, () => {
    for (let quantity = 1; quantity <= 8; quantity++) {
      for (let a = 0; a <= 50; a++) {
        for (let b = 0; b <= 50; b++) {
          if (a + b === 0) continue;
          const line = { ...L3, quantity, taxMinor: a + b, taxLines: [
            { ...L3.taxLines[0], amountMinor: a }, { ...L3.taxLines[1], amountMinor: b },
          ] };
          for (let mask = 0; mask < 2 ** (quantity - 1); mask++) {
            const refunds: EarlierRefund[] = [];
            const totals = [0, 0];
            let start = 0;
            for (let end = 1; end <= quantity; end++) {
              if (end < quantity && !(mask & (1 << (end - 1)))) continue;
              const request = [{ ...requestA, quantity: end - start }];
              const result = refundTaxOf({ lines: [line], refunds, request });
              const priced = priceRefund([line], refunds, request);
              if (result.taxMinor !== priced.taxMinor || result.rates?.length !== 2
                || result.rates.reduce((sum, rate) => sum + rate.taxMinor, 0) !== priced.taxMinor) {
                throw new Error(`Share mismatch: Q=${quantity}, a=${a}, b=${b}, mask=${mask}, start=${start}, end=${end}`);
              }
              result.rates.forEach((rate, index) => { totals[index] += rate.taxMinor; });
              refunds.push({ lines: request });
              start = end;
            }
            if (totals[0] !== a || totals[1] !== b) {
              throw new Error(`Cumulative mismatch: Q=${quantity}, a=${a}, b=${b}, mask=${mask}, totals=${totals}`);
            }
          }
        }
      }
    }
  });

  it('RT7: falls back to the single order rate when line rows are absent', () => {
    expect(refundTaxOf({
      lines: [{ id: 'a', quantity: 2, totalMinor: 2000, taxMinor: 200 }],
      refunds: [], request: [requestA], orderTaxLines: single,
    })).toStrictEqual({ taxMinor: 100, rates: [{ ...single[0], netMinor: 1000, taxMinor: 100 }] });
  });

  it('RT8: prefers rows, leaves mixed orders unassigned, and omits zero-tax fallback', () => {
    const args = { lines: [L3], refunds: [], request: [{ ...requestA, quantity: 3 }] };
    expect(refundTaxOf({ ...args, orderTaxLines: single })).toStrictEqual(refundTaxOf(args));
    expect(refundTaxOf({
      ...args, lines: [{ id: 'a', quantity: 3, totalMinor: 3000, taxMinor: 391 }], orderTaxLines: L3.taxLines,
    })).toStrictEqual({ taxMinor: 391 });
    expect(refundTaxOf({
      ...args, lines: [{ id: 'a', quantity: 3, totalMinor: 3000, taxMinor: 0 }], orderTaxLines: single,
    })).toStrictEqual({ taxMinor: 0 });
  });

  it('RT9: falls back to the single order rate for shipping without rows', () => {
    expect(refundTaxOf({
      lines: [], refunds: [], request: [], orderTaxLines: [{ code: 'VAT', ratePpm: 100000 }],
      shipping: { lines: [{ totalMinor: 1000, taxMinor: 100 }], refundableMinor: 1100, amountMinor: 550 },
    })).toStrictEqual({ taxMinor: 50, rates: [{ code: 'VAT', ratePpm: 100000, netMinor: 500, taxMinor: 50 }] });
  });

  // Desk ruling 29 Nov (Q1): a Medusa line's live totals shrink on return, its sold figures and rows do not (medusapos#636).
  it('RT10: a line with sold figures apportions against them, like priceRefund', () => {
    const sold = { ...L3, soldTotalMinor: 3000, soldTaxMinor: 391 };
    const shrunk = { ...sold, totalMinor: 2000, taxMinor: 261 };
    const firstRequest = [requestA], secondRequest = [{ ...requestA, quantity: 2 }];
    const refunds: EarlierRefund[] = [{ lines: firstRequest }];
    const first = refundTaxOf({ lines: [sold], refunds: [], request: firstRequest });
    const second = refundTaxOf({ lines: [shrunk], refunds, request: secondRequest });
    const sum = (tax: typeof first) => (tax.rates ?? []).reduce((total, rate) => total + rate.taxMinor, 0);
    expect(sum(first)).toBe(priceRefund([sold], [], firstRequest).taxMinor);
    expect(second.taxMinor).toBe(priceRefund([shrunk], refunds, secondRequest).taxMinor);
    expect(sum(second)).toBe(second.taxMinor);
    for (const { code, amountMinor } of L3.taxLines) {
      const rateOf = (tax: typeof first) => tax.rates?.find((rate) => rate.code === code)?.taxMinor ?? 0;
      expect(rateOf(first) + rateOf(second)).toBe(amountMinor);
    }
    expect(second.rates?.map((rate) => rate.netMinor)).toStrictEqual([2000, 2000]);
    const returned = { id: 'a', quantity: 3, totalMinor: 0, taxMinor: 0, soldTotalMinor: 3000, soldTaxMinor: 391 };
    expect(refundTaxOf({ lines: [returned], refunds: [], request: [{ ...requestA, quantity: 3 }], orderTaxLines: single }))
      .toStrictEqual({ taxMinor: 391, rates: [{ code: 'GST', ratePpm: 100000, netMinor: 3000, taxMinor: 391 }] });
  });

  it('RT11: records no shipping tax when the shipping amount is outside what is left to refund', () => {
    const lines = [{ totalMinor: 1000, taxMinor: 100, taxLines: [{ ratePpm: 100000, amountMinor: 100 }] }];
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines, refundableMinor: 1100, amountMinor: 1200 },
    })).toStrictEqual({ taxMinor: 0 });
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines, refundableMinor: 1200, amountMinor: 550 },
    })).toStrictEqual({ taxMinor: 0 });
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines: [{ totalMinor: 0, taxMinor: 0 }], refundableMinor: 0, amountMinor: 100 },
    })).toStrictEqual({ taxMinor: 0 });
  });
});
