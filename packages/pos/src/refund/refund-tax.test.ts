import { describe, expect, it } from 'vitest';
import { priceRefund, roundRatio, type EarlierRefund } from '@tallyui/core';
import { apportionLargestRemainders } from '../order/apportion';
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
    const first = refundTaxOf({ lines: [L3], refunds: [], request: [requestA] })!;
    const refunds = [{ lines: [requestA] }];
    const request = [{ ...requestA, quantity: 2 }];
    const second = refundTaxOf({ lines: [L3], refunds, request })!;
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
    const result = refundTaxOf({ lines, refunds: [], request })!;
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
    const withoutShipping = refundTaxOf(args)!;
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
              const result = refundTaxOf({ lines: [line], refunds, request })!;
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
    const first = refundTaxOf({ lines: [sold], refunds: [], request: firstRequest })!;
    const second = refundTaxOf({ lines: [shrunk], refunds, request: secondRequest })!;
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

  it('RT11: records no tax when the shipping amount is outside what is left to refund', () => {
    const lines = [{ totalMinor: 1000, taxMinor: 100, taxLines: [{ ratePpm: 100000, amountMinor: 100 }] }];
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines, refundableMinor: 1100, amountMinor: 1200 },
    })).toBeUndefined();
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines, refundableMinor: 1200, amountMinor: 550 },
    })).toBeUndefined();
    expect(refundTaxOf({
      lines: [], refunds: [], request: [],
      shipping: { lines: [{ totalMinor: 0, taxMinor: 0 }], refundableMinor: 0, amountMinor: 100 },
    })).toBeUndefined();
    expect(refundTaxOf({
      lines: [], refunds: [], request: [], shipping: { lines: [], refundableMinor: 0, amountMinor: 0 },
    })).toStrictEqual({ taxMinor: 0 });
  });

  it('RT12: Sainte-Laguë over random rows and refund sequences never goes negative and lands on the sold rows', { timeout: 60_000 }, () => {
    let seed = 97;
    const randomBelow = (limit: number) => {
      let value = seed = (seed + 0x6d2b79f5) | 0;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return Math.floor(((value ^ (value >>> 14)) >>> 0) / 2 ** 32 * limit);
    };
    for (let caseIndex = 0; caseIndex < 400; caseIndex++) {
      for (const kind of ['line', 'shipping']) {
        const taxLines = Array.from({ length: 1 + randomBelow(5) }, (_, index) => ({
          code: `R${index}`, ratePpm: (index + 1) * 10_000, amountMinor: randomBelow(61),
        }));
        if (taxLines.every(row => row.amountMinor === 0)) taxLines[0].amountMinor = 1 + randomBelow(60);
        const taxMinor = taxLines.reduce((sum, row) => sum + row.amountMinor, 0);
        const line = { id: 'a', quantity: 1 + randomBelow(8), totalMinor: randomBelow(3001), taxLines, taxMinor };
        const whole = kind === 'line' ? line.quantity : line.totalMinor + taxMinor;
        const weights = taxLines.map(row => BigInt(row.amountMinor));
        const cumulative = (amount: number) => Number(roundRatio(BigInt(amount) * BigInt(taxMinor), BigInt(whole), 'half_up'));
        const refunds: EarlierRefund[] = [];
        const totals = taxLines.map(() => 0);
        for (let start = 0; start < whole;) {
          const part = 1 + randomBelow(whole - start), end = start + part;
          const request = [{ ...requestA, quantity: part }];
          const result = kind === 'line' ? refundTaxOf({ lines: [line], refunds, request }) : refundTaxOf({
            lines: [], refunds: [], request: [], shipping: { lines: [line], refundableMinor: whole - start, amountMinor: part },
          });
          const where = `${kind} case ${caseIndex}, rows=${weights}, whole=${whole}, start=${start}, end=${end}`;
          if (!result?.rates || result.rates.length !== weights.length || result.rates.some(row => row.taxMinor < 0)
            || result.rates.reduce((sum, row) => sum + row.taxMinor, 0) !== result.taxMinor) throw new Error(`Row mismatch: ${where}`);
          if (kind === 'line') {
            if (result.taxMinor !== priceRefund([line], refunds, request).taxMinor) throw new Error(`Priced mismatch: ${where}`);
            refunds.push({ lines: request });
          }
          const amounts = taxLines.map(row => result.rates!.find(rate => rate.code === row.code)?.taxMinor);
          if (weights.length <= 2) {
            const before = apportionLargestRemainders(weights, cumulative(start), 0);
            const after = apportionLargestRemainders(weights, cumulative(end), 0);
            if (amounts.some((amount, index) => amount !== after[index] - before[index])) throw new Error(`Largest-remainder mismatch: ${where}`);
          }
          amounts.forEach((amount, index) => {
            if (amount === undefined) throw new Error(`Missing R${index}: ${where}`);
            totals[index] += amount;
          });
          start = end;
        }
        if (totals.some((amount, index) => amount !== taxLines[index].amountMinor)) {
          throw new Error(`Cumulative mismatch: ${kind} case ${caseIndex}, rows=${weights}, totals=${totals}`);
        }
      }
    }
  });

  it('RT13: seven over rows 1/3/3 refunded 2, 1, 1, 1 records no negative rate', () => {
    const line = { id: 'a', quantity: 5, totalMinor: 500, taxMinor: 7, taxLines: [
      { code: 'ST', ratePpm: 40000, amountMinor: 1 }, { code: 'CO', ratePpm: 10000, amountMinor: 3 },
      { code: 'CI', ratePpm: 20000, amountMinor: 3 },
    ] };
    const refunds: EarlierRefund[] = [];
    for (const [quantity, taxMinor, pairs] of [
      [2, 3, [['ST', 1], ['CO', 1], ['CI', 1]]], [1, 1, [['ST', 0], ['CO', 1], ['CI', 0]]],
      [1, 2, [['ST', 0], ['CO', 1], ['CI', 1]]], [1, 1, [['ST', 0], ['CO', 0], ['CI', 1]]],
    ] as const) {
      const request = [{ ...requestA, quantity }];
      const result = refundTaxOf({ lines: [line], refunds, request })!;
      expect(result.rates?.map(rate => [rate.code, rate.taxMinor])).toStrictEqual(pairs);
      expect(result.taxMinor).toBe(taxMinor);
      refunds.push({ lines: request });
    }
  });

  it('RT14: a shipping amount with no shipping lines records no tax', () => {
    const args = { lines: [], refunds: [], request: [] };
    expect(refundTaxOf({ ...args, shipping: { refundableMinor: 1100, amountMinor: 550 } })).toBeUndefined();
    expect(refundTaxOf({ ...args, shipping: { refundableMinor: 1100, amountMinor: 0 } })).toStrictEqual({ taxMinor: 0 });
  });

  it('RT15: shipping is cumulative against what was refunded before, and unassigned without usable rows', () => {
    const charge = { totalMinor: 1000, taxMinor: 100, taxLines: [
      { code: 'GST', ratePpm: 70000, amountMinor: 70 }, { code: 'PST', ratePpm: 30000, amountMinor: 30 },
    ] };
    const args = { lines: [], refunds: [], request: [] };
    expect(refundTaxOf({ ...args, shipping: { lines: [charge], refundableMinor: 550, amountMinor: 550 } })).toStrictEqual({
      taxMinor: 50, rates: [{ code: 'GST', ratePpm: 70000, netMinor: 500, taxMinor: 35 }, { code: 'PST', ratePpm: 30000, netMinor: 500, taxMinor: 15 }],
    });
    expect(refundTaxOf({ ...args, orderTaxLines: charge.taxLines, shipping: {
      lines: [{ ...charge, taxLines: [{ ...charge.taxLines[0], amountMinor: 60 }] }], refundableMinor: 1100, amountMinor: 550,
    } })).toStrictEqual({ taxMinor: 50 });
  });

  it("RT16: two shipping lines refunded 77, 77, 76 land each rate's net on its line", () => {
    const lines = [
      { totalMinor: 100, taxMinor: 10, taxLines: [{ code: 'A', ratePpm: 100000, amountMinor: 10 }] },
      { totalMinor: 100, taxMinor: 20, taxLines: [{ code: 'B', ratePpm: 200000, amountMinor: 20 }] },
    ];
    const results = [[77, 230], [77, 153], [76, 76]].map(([amountMinor, refundableMinor]) => refundTaxOf({
      lines: [], refunds: [], request: [], shipping: { lines, amountMinor, refundableMinor },
    })!);
    expect(results.map(result => result.taxMinor)).toEqual([10, 10, 10]);
    expect(results[0].rates!.map(rate => [rate.code, rate.netMinor])).toEqual([['A', 34], ['B', 33]]);
    const rates = results.flatMap(result => result.rates!);
    for (const rate of rates) {
      expect(rate.netMinor).toBeGreaterThanOrEqual(0);
      expect(rate.taxMinor).toBeGreaterThanOrEqual(0);
    }
    for (const line of lines) {
      const byCode = rates.filter(rate => rate.code === line.taxLines[0].code);
      expect(byCode.reduce((sum, rate) => sum + rate.netMinor, 0)).toBe(line.totalMinor);
      expect(byCode.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(line.taxMinor);
    }
  });

  it('RT17: cumulative shipping nets over random lines and sequences never go negative and land on each line', { timeout: 60_000 }, () => {
    let seed = 1525;
    const randomBelow = (limit: number) => {
      let value = seed = (seed + 0x6d2b79f5) | 0;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return Math.floor(((value ^ (value >>> 14)) >>> 0) / 2 ** 32 * limit);
    };
    for (let caseIndex = 0; caseIndex < 300; caseIndex++) {
      const lines = Array.from({ length: 2 + randomBelow(3) }, (_, index) => {
        const totalMinor = randomBelow(5001), taxMinor = randomBelow(1001);
        return { totalMinor, taxMinor, taxLines: [{ code: `R${index}`, ratePpm: (index + 1) * 10000, amountMinor: taxMinor }] };
      });
      const gross = lines.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0);
      if (gross === 0) continue;
      const rates = [];
      let refundableMinor = gross;
      for (let parts = 1 + randomBelow(Math.min(5, gross)); parts > 0; parts--) {
        const amountMinor = parts === 1 ? refundableMinor : 1 + randomBelow(refundableMinor - parts + 1);
        const result = refundTaxOf({ lines: [], refunds: [], request: [], shipping: { lines, amountMinor, refundableMinor } })!;
        expect(result.rates!.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(result.taxMinor);
        for (const rate of result.rates!) {
          expect(rate.netMinor).toBeGreaterThanOrEqual(0);
          expect(rate.taxMinor).toBeGreaterThanOrEqual(0);
          rates.push(rate);
        }
        refundableMinor -= amountMinor;
      }
      for (const line of lines) {
        const byCode = rates.filter(rate => rate.code === line.taxLines[0].code);
        expect(byCode.reduce((sum, rate) => sum + rate.netMinor, 0)).toBe(line.totalMinor);
        expect(byCode.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(line.taxMinor);
      }
    }
  });

  it('RT18: fractional shipping values record no tax instead of throwing', () => {
    const valid = { totalMinor: 1200, taxMinor: 100 };
    for (const shipping of [
      { lines: [{ ...valid, taxMinor: 50.5 }], refundableMinor: 1000 },
      { lines: [{ ...valid, totalMinor: 999.5 }], refundableMinor: 1000 },
      { lines: [valid], refundableMinor: 1100.5 },
    ]) {
      expect(refundTaxOf({ lines: [], refunds: [], request: [], shipping: { ...shipping, amountMinor: 550 } })).toBeUndefined();
    }
  });

  it('RT19: zero-tax shipping lines 1/3/3 refunded 3, 1, 3 record no negative net (Sainte-Laguë, not largest remainders)', () => {
    const lines = [
      { code: 'A', totalMinor: 1 },
      { code: 'B', totalMinor: 3 },
      { code: 'C', totalMinor: 3 },
    ].map(({ code, totalMinor }) => ({ totalMinor, taxMinor: 0, taxLines: [{ code, ratePpm: 0, amountMinor: 0 }] }));
    const results = [[3, 7], [1, 4], [3, 3]].map(([amountMinor, refundableMinor]) => refundTaxOf({
      lines: [], refunds: [], request: [], shipping: { lines, amountMinor, refundableMinor },
    })!);
    expect(results.map(result => result.taxMinor)).toEqual([0, 0, 0]);
    expect(results[1].rates!.map(rate => [rate.code, rate.netMinor])).toEqual([['A', 0], ['B', 1], ['C', 0]]);
    const rates = results.flatMap(result => result.rates!);
    for (const rate of rates) {
      expect(rate.netMinor).toBeGreaterThanOrEqual(0);
    }
    for (const line of lines) {
      const byCode = rates.filter(rate => rate.code === line.taxLines[0].code);
      expect(byCode.reduce((sum, rate) => sum + rate.netMinor, 0)).toBe(line.totalMinor);
    }
  });

  it('RT20: negative shipping values record no tax instead of throwing', () => {
    const args = { lines: [], refunds: [], request: [] };
    for (const shipping of [
      { lines: [{ totalMinor: -10, taxMinor: 30, taxLines: [{ code: 'A', ratePpm: 100000, amountMinor: 30 }] }], refundableMinor: 19, amountMinor: 1 },
      { lines: [{ totalMinor: 1000, taxMinor: -5 }], refundableMinor: 995, amountMinor: 100 },
    ]) {
      expect(refundTaxOf({ ...args, shipping })).toBeUndefined();
    }
    const lines = [
      { totalMinor: 0, taxMinor: 0, taxLines: [{ code: 'Z', ratePpm: 0, amountMinor: 0 }] },
      { totalMinor: 1000, taxMinor: 100, taxLines: [{ code: 'V', ratePpm: 100000, amountMinor: 100 }] },
    ];
    expect(refundTaxOf({ ...args, shipping: { lines, refundableMinor: 1100, amountMinor: 1100 } })).toStrictEqual({
      taxMinor: 100, rates: [
        { code: 'Z', ratePpm: 0, netMinor: 0, taxMinor: 0 },
        { code: 'V', ratePpm: 100000, netMinor: 1000, taxMinor: 100 },
      ],
    });
  });

  it('RT21: with the unrounded basis the net rows follow the capped line figure', () => {
    const A = {
      id: 'a', quantity: 10, totalMinor: 990, taxMinor: 188,
      taxLines: [{ code: 'VAT', ratePpm: 190000, amountMinor: 188 }],
    };
    const unrounded = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '11.781' }] };
    const args = { lines: [A], refunds: [], request: [requestA] };
    expect(refundTaxOf({ ...args, unrounded })).toStrictEqual({
      taxMinor: 19, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 98, taxMinor: 19 }],
    });
    expect(refundTaxOf(args)).toStrictEqual({
      taxMinor: 19, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 99, taxMinor: 19 }],
    });
  });

  it('RT22: a basis that caps the line below its tax share keeps the rows on the priced tax', () => {
    const A2 = {
      id: 'a', quantity: 10, totalMinor: 990, taxMinor: 188,
      taxLines: [{ code: 'GST', ratePpm: 100000, amountMinor: 120 }, { code: 'PST', ratePpm: 90000, amountMinor: 68 }],
    };
    const refunds = [{ lines: [requestA] }, { lines: [requestA] }, { lines: [requestA] }];
    const unrounded = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '11.781' }], refundedMinor: 500 };
    const result = refundTaxOf({ lines: [A2], refunds, request: [requestA], unrounded })!;
    expect(result.taxMinor).toBe(1);
    expect(result.rates!.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(1);
    expect(result.rates).toStrictEqual([
      { code: 'GST', ratePpm: 100000, netMinor: 0, taxMinor: 1 },
      { code: 'PST', ratePpm: 90000, netMinor: 0, taxMinor: 0 },
    ]);
  });

  it('RT23: a capped refund over three unequal rows splits its tax by Sainte-Laguë, not largest remainders', () => {
    const line = { id: 'a', quantity: 10, totalMinor: 1000, taxMinor: 84, taxLines: [
      { code: 'ST', ratePpm: 40000, amountMinor: 4 },
      { code: 'CO', ratePpm: 10000, amountMinor: 14 },
      { code: 'CI', ratePpm: 20000, amountMinor: 66 },
    ] };
    const refunds = [{ lines: [requestA] }, { lines: [requestA] }, { lines: [requestA] }];
    expect(refundTaxOf({ lines: [line], refunds, request: [requestA] })).toStrictEqual({
      taxMinor: 9,
      rates: [
        { code: 'ST', ratePpm: 40000, netMinor: 100, taxMinor: 1 },
        { code: 'CO', ratePpm: 10000, netMinor: 100, taxMinor: 2 },
        { code: 'CI', ratePpm: 20000, netMinor: 100, taxMinor: 6 },
      ],
    });
    const unrounded = { currency: 'EUR', lines: [], refundedMinor: 426 };
    // Largest remainders would give 1 / 1 / 5 here.
    expect(refundTaxOf({ lines: [line], refunds, request: [requestA], unrounded })).toStrictEqual({
      taxMinor: 7,
      rates: [
        { code: 'ST', ratePpm: 40000, netMinor: 0, taxMinor: 1 },
        { code: 'CO', ratePpm: 10000, netMinor: 0, taxMinor: 2 },
        { code: 'CI', ratePpm: 20000, netMinor: 0, taxMinor: 4 },
      ],
    });
  });

  it('RTP1 and RTP2: part refunds land each rate on its row, only with the option', () => {
    const line = { id: 'a', quantity: 2.5, totalMinor: 2498, taxMinor: 500, taxLines: [
      { code: 'GST', ratePpm: 120000, amountMinor: 300 }, { code: 'PST', ratePpm: 80000, amountMinor: 200 },
    ] };
    const refunds: EarlierRefund[] = [];
    const totals = [0, 0];
    for (const quantity of [0.5, 0.5, 1.5]) {
      const args = { lines: [line], refunds: [...refunds], request: [{ ...requestA, quantity }] };
      const { taxMinor, rates } = refundTaxOf({ ...args, partQuantities: true })!;
      expect(taxMinor).toBe(priceRefund(args.lines, args.refunds, args.request, undefined, { partQuantities: true }).taxMinor);
      expect(rates!.map(rate => rate.code)).toEqual(['GST', 'PST']);
      expect(rates!.reduce((sum, rate) => sum + rate.taxMinor, 0)).toBe(taxMinor);
      rates!.forEach((rate, index) => { totals[index] += rate.taxMinor; });
      expect(() => refundTaxOf(args)).toThrow(RangeError);
      refunds.push({ lines: args.request });
    }
    expect(totals).toEqual([300, 200]);
  });

  it('RTP3: a few cents of tax land on the right row at each half unit, so an earlier part is counted', () => {
    const line = { id: 'a', quantity: 2.5, totalMinor: 25, taxMinor: 5, taxLines: [
      { code: 'GST', ratePpm: 120000, amountMinor: 3 }, { code: 'PST', ratePpm: 80000, amountMinor: 2 },
    ] };
    const refunds: EarlierRefund[] = [];
    const totals = [0, 0];
    for (let step = 0; step < 5; step++) {
      const request = [{ ...requestA, quantity: 0.5 }];
      const { taxMinor, rates } = refundTaxOf({ lines: [line], refunds: [...refunds], request, partQuantities: true })!;
      expect(taxMinor).toBe(1);
      rates!.forEach((rate, index) => { totals[index] += rate.taxMinor; });
      refunds.push({ lines: request });
    }
    expect(totals).toEqual([3, 2]);
  });
});

it.each([1, 2, 3])('a returned line does not change the tax split of %i of the sold line', (quantity) => {
  const vat = { code: 'VAT', ratePpm: 100000 };
  const mug = { id: 'mug', quantity: 3, totalMinor: 4500, taxMinor: 450, taxLines: [{ ...vat, amountMinor: 450 }] };
  const cap = { id: 'cap', quantity: -1, totalMinor: -500, taxMinor: -50, taxLines: [{ ...vat, amountMinor: -50 }] };
  const request = [{ orderLineId: 'mug', quantity, restock: true }];
  const expected = { taxMinor: 150 * quantity, rates: [{ ...vat, netMinor: 1500 * quantity, taxMinor: 150 * quantity }] };
  for (const lines of [[mug], [mug, cap], [cap, mug]]) expect(refundTaxOf({ lines, refunds: [], request })).toStrictEqual(expected);
});

describe('refundTaxOf with the figures of a store quote', () => {
  const plain = { id: 'b', quantity: 1, totalMinor: 1000, taxMinor: 200 };
  const chosen = { orderLineId: 'b', quantity: 1, restock: true };

  it('takes net and tax from the figures at the order\'s single rate', () => {
    const figures = [{ orderLineId: 'b', netMinor: 700, taxMinor: 140 }];
    expect(refundTaxOf({ lines: [plain], refunds: [], request: [chosen], orderTaxLines: single, figures }))
      .toStrictEqual({ taxMinor: 140, rates: [{ ...single[0], netMinor: 700, taxMinor: 140 }] });
  });

  it('splits a lower tax over the line\'s own rows, and adds up over the lines', () => {
    const figures = [{ orderLineId: 'b', netMinor: 1000, taxMinor: 200 }, { orderLineId: 'a', netMinor: 1500, taxMinor: 200 }];
    // 200 over 301 and 90: 154 and 46.
    expect(refundTaxOf({ lines: [L3, plain], refunds: [], request: [{ ...requestA, quantity: 3 }, chosen], figures })).toStrictEqual({ taxMinor: 400,
      rates: [{ code: 'GST', ratePpm: 100000, netMinor: 1500, taxMinor: 154 }, { code: 'PST', ratePpm: 30000, netMinor: 1500, taxMinor: 46 }] });
  });

  it.each([
    ['no figure for a chosen line', [{ orderLineId: 'a', netMinor: 700, taxMinor: 140 }]],
    ['a net that is not a whole number', [{ orderLineId: 'b', netMinor: 0.5, taxMinor: 0 }]],
    ['a tax that is not a number', [{ orderLineId: 'b', netMinor: 700, taxMinor: NaN }]],
    ['a net below 0', [{ orderLineId: 'b', netMinor: -1, taxMinor: 0 }]],
    ['a tax below 0', [{ orderLineId: 'b', netMinor: 1, taxMinor: -1 }]],
  ])('refuses %s', (_, figures) => {
    expect(() => refundTaxOf({ lines: [plain], refunds: [], request: [chosen], figures })).toThrow(RangeError);
  });

  it('takes a net below 0 for a line sold for less than 0, but not its tax', () => {
    const lines = [{ ...plain, totalMinor: -500, taxMinor: 0 }];
    const args = { lines, refunds: [], request: [chosen] };
    expect(refundTaxOf({ ...args, figures: [{ orderLineId: 'b', netMinor: -500, taxMinor: 0 }] })).toStrictEqual({ taxMinor: 0 });
    expect(() => refundTaxOf({ ...args, figures: [{ orderLineId: 'b', netMinor: -500, taxMinor: -1 }] })).toThrow(RangeError);
  });
});
