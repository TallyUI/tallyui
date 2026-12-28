import { describe, expect, it } from 'vitest';
import { priceRefund, type EarlierRefund, type UnroundedRefundBasis } from './refundable-lines';

const a = { id: 'a', quantity: 10, totalMinor: 990, taxMinor: 188 };
const b = { id: 'b', quantity: 3, totalMinor: 750, taxMinor: 53 };
const c = { id: 'c', quantity: 2, totalMinor: 100, taxMinor: 0 };
const d = { ...c, id: 'd' };
const oneA = { orderLineId: 'a', quantity: 1, restock: true };
const oneB = { orderLineId: 'b', quantity: 1, restock: false };
const twoA = { ...oneA, quantity: 2 };
const tie = [{ ...oneA, orderLineId: 'd' }, { ...oneA, orderLineId: 'c' }];
const basis: UnroundedRefundBasis = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '11.781' }] };
const earlierA = { lines: [oneA] };
const earlierB = { lines: [oneB] };

describe('without the unrounded basis', () => {
  it('prices the first unit', () => {
    const result = priceRefund([a], [], [oneA]);
    expect(result).toStrictEqual({
      lines: [{ orderLineId: 'a', quantity: 1, restock: true }], clamped: [],
      priced: [{ orderLineId: 'a', quantity: 1, netMinor: 99, taxMinor: 19, totalMinor: 118 }],
      netMinor: 99, taxMinor: 19, totalMinor: 118,
    });
    expect(priceRefund([a], [], [oneA], undefined)).toStrictEqual(result);
  });

  it('prices the third unit', () => {
    const refunds = [earlierA, earlierA];
    const result = priceRefund([a], refunds, [oneA]);
    expect(result).toStrictEqual({
      lines: [{ orderLineId: 'a', quantity: 1, restock: true }], clamped: [],
      priced: [{ orderLineId: 'a', quantity: 1, netMinor: 99, taxMinor: 18, totalMinor: 117 }],
      netMinor: 99, taxMinor: 18, totalMinor: 117,
    });
    expect(priceRefund([a], refunds, [oneA], undefined)).toStrictEqual(result);
  });

  it('prices the third request on the mixed order', () => {
    const refunds = [earlierA, earlierB];
    const result = priceRefund([a, b], refunds, [twoA, oneB]);
    expect(result).toStrictEqual({
      lines: [
        { orderLineId: 'a', quantity: 2, restock: true },
        { orderLineId: 'b', quantity: 1, restock: false },
      ],
      clamped: [],
      priced: [
        { orderLineId: 'a', quantity: 2, netMinor: 198, taxMinor: 37, totalMinor: 235 },
        { orderLineId: 'b', quantity: 1, netMinor: 250, taxMinor: 17, totalMinor: 267 },
      ],
      netMinor: 448, taxMinor: 54, totalMinor: 502,
    });
    expect(priceRefund([a, b], refunds, [twoA, oneB], undefined)).toStrictEqual(result);
  });

  it('prices equal lines in request order', () => {
    const result = priceRefund([c, d], [], tie);
    expect(result).toStrictEqual({
      lines: [
        { orderLineId: 'd', quantity: 1, restock: true },
        { orderLineId: 'c', quantity: 1, restock: true },
      ],
      clamped: [],
      priced: [
        { orderLineId: 'd', quantity: 1, netMinor: 50, taxMinor: 0, totalMinor: 50 },
        { orderLineId: 'c', quantity: 1, netMinor: 50, taxMinor: 0, totalMinor: 50 },
      ],
      netMinor: 100, taxMinor: 0, totalMinor: 100,
    });
    expect(priceRefund([c, d], [], tie, undefined)).toStrictEqual(result);
  });
});

describe('without refundedMinor (#2686)', () => {
  const t = { id: 't', quantity: 5, totalMinor: 1, taxMinor: 0 };
  const oneT = { ...oneA, orderLineId: 't' };
  const threeT = { ...oneT, quantity: 3 };
  const kwd = { currency: 'KWD', lines: [] };

  it('never refunds more than was paid on a sub-minor line', () => {
    const refunds: EarlierRefund[] = [];
    const totals = [[threeT], [oneT], [oneT]].map((request) => {
      const { totalMinor } = priceRefund([t], refunds, request, kwd);
      refunds.push({ lines: request });
      return totalMinor;
    });
    expect(totals).toStrictEqual([0, 0, 1]);
    expect(totals.reduce((sum, total) => sum + total, 0)).toBe(1);
  });

  it('keeps the one-minor minimum when refundedMinor is given', () => {
    const refunds: EarlierRefund[] = [];
    let refundedMinor = 0;
    const totals = [[threeT], [oneT], [oneT]].map((request) => {
      const { totalMinor } = priceRefund([t], refunds, request, { ...kwd, refundedMinor });
      refundedMinor += totalMinor;
      refunds.push({ lines: request });
      return totalMinor;
    });
    expect(totals).toStrictEqual([1, 0, 0]);
    expect(refundedMinor).toBe(1);
  });

  it('keeps the order-wide running total within what was paid on a mixed order', () => {
    const refunds: EarlierRefund[] = [];
    let cumulative = 0;
    for (const request of [[threeT], [oneT, oneB], [oneT], [{ ...oneB, quantity: 2 }]]) {
      cumulative += priceRefund([t, b], refunds, request, { currency: 'EUR', lines: [] }).totalMinor;
      expect(cumulative).toBeLessThanOrEqual(804);
      refunds.push({ lines: request });
    }
    expect(cumulative).toBe(804);
  });

  it('caps the running total at what was paid when the gross is higher', () => {
    const x = { id: 'x', quantity: 2, totalMinor: 10, taxMinor: 0 };
    const c0 = { ...c, quantity: 1, totalMinor: 0 };
    const eur = {
      currency: 'EUR', lines: [{ orderLineId: 'x', grossMajor: '0.12' }, { orderLineId: 'c', grossMajor: '0' }],
    };
    const twoX = { ...twoA, orderLineId: 'x' };
    const oneC = { ...oneA, orderLineId: 'c' };
    const refunds: EarlierRefund[] = [];
    const totals = [[twoX], [oneC]].map((request) => {
      const { totalMinor } = priceRefund([x, c0], refunds, request, eur);
      refunds.push({ lines: request });
      return totalMinor;
    });
    expect(totals).toStrictEqual([10, 0]);
  });

  it('never passes the paid figure in any refund order', () => {
    for (let quantity = 1; quantity <= 5; quantity++) {
      for (let totalMinor = 0; totalMinor <= 3; totalMinor++) {
        const line = { id: 'a', quantity, totalMinor, taxMinor: 0 };
        // Each bit marks a split between adjacent units.
        for (let splits = 0; splits < 2 ** (quantity - 1); splits++) {
          const refunds: EarlierRefund[] = [];
          let cumulative = 0;
          let start = 0;
          for (let end = 1; end <= quantity; end++) {
            if (end < quantity && (splits & (1 << (end - 1))) === 0) continue;
            const request = [{ ...oneA, quantity: end - start }];
            const step = priceRefund([line], refunds, request, kwd);
            expect(step.totalMinor).toBeGreaterThanOrEqual(0);
            cumulative += step.totalMinor;
            expect(cumulative).toBeLessThanOrEqual(totalMinor);
            refunds.push({ lines: request });
            start = end;
          }
          expect(cumulative).toBe(totalMinor);
        }
      }
    }
  });
});

describe('with the unrounded basis', () => {
  it.each([
    { quantity: 3, totalMinor: 297, taxMinor: 56, grossMajor: '3.5343', numerator: 35343n, denominator: 100n },
    { quantity: 7, totalMinor: 693, taxMinor: 132, grossMajor: '8.2467', numerator: 82467n, denominator: 100n },
    { quantity: 10, totalMinor: 990, taxMinor: 188, grossMajor: '11.781', numerator: 11781n, denominator: 10n },
    { quantity: 20, totalMinor: 1980, taxMinor: 376, grossMajor: '23.562', numerator: 23562n, denominator: 10n },
  ])('refunds $quantity units one at a time under the unrounded floor', ({
    quantity, totalMinor, taxMinor, grossMajor, numerator, denominator,
  }) => {
    const line = { id: 'a', quantity, totalMinor, taxMinor };
    const refunds: EarlierRefund[] = [];
    let cumulative = 0;
    for (let k = 1; k <= quantity; k++) {
      const step = priceRefund([line], refunds, [oneA], { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor }] });
      expect(step.totalMinor).toBeGreaterThan(0);
      cumulative += step.totalMinor;
      if (k < quantity) {
        expect(BigInt(cumulative)).toBeLessThanOrEqual(BigInt(k) * numerator / (denominator * BigInt(quantity)));
      }
      refunds.push(earlierA);
    }
    expect(cumulative).toBe(totalMinor + taxMinor);
  });

  it('pins the 10-unit sequence', () => {
    const refunds: EarlierRefund[] = [];
    let cumulative = 0;
    const steps = Array.from({ length: 10 }, () => {
      const { netMinor, taxMinor, totalMinor } = priceRefund([a], refunds, [oneA], basis);
      cumulative += totalMinor;
      refunds.push(earlierA);
      return [netMinor, taxMinor, totalMinor, cumulative];
    });
    expect(steps).toStrictEqual([
      [98, 19, 117, 117], [99, 19, 118, 235], [100, 18, 118, 353], [99, 19, 118, 471], [98, 19, 117, 588],
      [99, 19, 118, 706], [99, 19, 118, 824], [100, 18, 118, 942], [99, 19, 118, 1060], [99, 19, 118, 1178],
    ]);
  });

  it('prices interleaved returns on a mixed order', () => {
    const mixed = { currency: 'EUR', lines: [...basis.lines, { orderLineId: 'b', grossMajor: '8.025' }] };
    const refunds: EarlierRefund[] = [];
    const steps = [[oneA], [oneB], [twoA, oneB], [{ ...oneA, quantity: 7 }, oneB]].map((request) => {
      const { priced, netMinor, taxMinor, totalMinor } = priceRefund([a, b], refunds, request, mixed);
      refunds.push({ lines: request });
      return { priced, netMinor, taxMinor, totalMinor };
    });
    expect(steps).toStrictEqual([
      {
        priced: [{ orderLineId: 'a', quantity: 1, netMinor: 98, taxMinor: 19, totalMinor: 117 }],
        netMinor: 98, taxMinor: 19, totalMinor: 117,
      },
      {
        priced: [{ orderLineId: 'b', quantity: 1, netMinor: 250, taxMinor: 18, totalMinor: 268 }],
        netMinor: 250, taxMinor: 18, totalMinor: 268,
      },
      {
        priced: [
          { orderLineId: 'a', quantity: 2, netMinor: 199, taxMinor: 37, totalMinor: 236 },
          { orderLineId: 'b', quantity: 1, netMinor: 250, taxMinor: 17, totalMinor: 267 },
        ],
        netMinor: 449, taxMinor: 54, totalMinor: 503,
      },
      {
        priced: [
          { orderLineId: 'a', quantity: 7, netMinor: 693, taxMinor: 132, totalMinor: 825 },
          { orderLineId: 'b', quantity: 1, netMinor: 250, taxMinor: 18, totalMinor: 268 },
        ],
        netMinor: 943, taxMinor: 150, totalMinor: 1093,
      },
    ]);
    expect(steps.reduce((sum, step) => sum + step.totalMinor, 0)).toBe(1981);
  });

  it('does not treat a full refund of one line as the last refund of the order', () => {
    const mixed = { currency: 'EUR', lines: [...basis.lines, { orderLineId: 'b', grossMajor: '8.025' }] };
    const first = priceRefund([a, b], [], [{ ...oneB, quantity: 3 }], mixed);
    expect(first.totalMinor).toBe(802);
    expect(first.netMinor + first.taxMinor).toBe(first.totalMinor);

    const history = [{ lines: [{ ...oneB, quantity: 3 }] }];
    const last = priceRefund([a, b], history, [{ ...oneA, quantity: 10 }], mixed);
    expect(last.totalMinor).toBe(1981 - 802);
  });

  it('catches up with old-figure history and keeps a positive minimum', () => {
    const refunds = [earlierA, earlierA];
    expect(priceRefund([a], refunds, [oneA], { ...basis, refundedMinor: 236 })).toMatchObject({
      netMinor: 99, taxMinor: 18, totalMinor: 117,
    });
    expect(priceRefund([a], [...refunds, earlierA], [oneA], { ...basis, refundedMinor: 500 })).toMatchObject({
      netMinor: 0, taxMinor: 1, totalMinor: 1,
    });
  });

  it('keeps the last unit when old-figure history exhausts the paid amount', () => {
    const tiny = { id: 't', quantity: 4, totalMinor: 4, taxMinor: 0 };
    const request = [{ ...oneA, orderLineId: 't' }];
    const earlier = { lines: request };
    const values = { currency: 'EUR', lines: [{ orderLineId: 't', grossMajor: '0.04' }] };
    expect(priceRefund([tiny], [earlier, earlier], request, { ...values, refundedMinor: 3 })).toMatchObject({
      netMinor: 1, taxMinor: 0, totalMinor: 1,
    });
    expect(priceRefund([tiny], [earlier, earlier, earlier], request, { ...values, refundedMinor: 4 })).toStrictEqual({
      lines: request, clamped: [],
      priced: [{ orderLineId: 't', quantity: 1, netMinor: 0, taxMinor: 0, totalMinor: 0 }],
      netMinor: 0, taxMinor: 0, totalMinor: 0,
    });
  });

  it.each([
    {
      currency: 'JPY', line: { id: 'j', quantity: 7, totalMinor: 693, taxMinor: 69 }, grossMajor: '762.3',
      totals: [108, 109, 109, 109, 109, 109, 109], taxes: [10, 10, 10, 9, 10, 10, 10], cumulative: 762,
      nets: [98, 99, 99, 100, 99, 99, 99],
    },
    {
      currency: 'KWD', line: { id: 'k', quantity: 3, totalMinor: 2985, taxMinor: 149 }, grossMajor: '3.13425',
      totals: [1044, 1045, 1045], taxes: [50, 49, 50], cumulative: 3134, nets: [994, 996, 995],
    },
  ])('takes the minor unit from the currency $currency', ({ currency, line, grossMajor, totals, taxes, nets, cumulative }) => {
    const request = [{ ...oneA, orderLineId: line.id }];
    const refunds: EarlierRefund[] = [];
    const steps = Array.from({ length: line.quantity }, () => {
      const step = priceRefund([line], refunds, request, { currency, lines: [{ orderLineId: line.id, grossMajor }] });
      refunds.push({ lines: request });
      return step;
    });
    expect(steps.map((step) => step.totalMinor)).toStrictEqual(totals);
    expect(steps.map((step) => step.taxMinor)).toStrictEqual(taxes);
    expect(steps.map((step) => step.netMinor)).toStrictEqual(nets);
    expect(steps.reduce((sum, step) => sum + step.totalMinor, 0)).toBe(cumulative);
  });

  it('prices a tax-inclusive line', () => {
    const line = { id: 'i', quantity: 3, totalMinor: 252, taxMinor: 48 };
    const request = [{ ...oneA, orderLineId: 'i' }];
    const refunds: EarlierRefund[] = [];
    for (let k = 0; k < line.quantity; k++) {
      expect(priceRefund([line], refunds, request, { currency: 'EUR', lines: [{ orderLineId: 'i', grossMajor: '3.00' }] }))
        .toMatchObject({ netMinor: 84, taxMinor: 16, totalMinor: 100 });
      refunds.push({ lines: request });
    }
  });

  it('breaks a split tie by request order', () => {
    const result = priceRefund([c, d], [], tie, {
      currency: 'EUR', lines: [{ orderLineId: 'c', grossMajor: '1.01' }, { orderLineId: 'd', grossMajor: '1.01' }],
    });
    expect(result.totalMinor).toBe(99);
    expect(result.priced).toStrictEqual([
      { orderLineId: 'd', quantity: 1, netMinor: 50, taxMinor: 0, totalMinor: 50 },
      { orderLineId: 'c', quantity: 1, netMinor: 49, taxMinor: 0, totalMinor: 49 },
    ]);
  });

  it('clamps with the basis', () => {
    const result = priceRefund([a], [], [{ ...oneA, quantity: 12 }], basis);
    expect(result.clamped).toStrictEqual([{ orderLineId: 'a', requestedQuantity: 12, quantity: 10 }]);
    expect(result.totalMinor).toBe(1178);
  });

  it('uses the sold gross for an omitted line and ignores zero-quantity lines', () => {
    const sold = { ...a, totalMinor: 99, taxMinor: 19, soldTotalMinor: 990, soldTaxMinor: 188 };
    const lines = [sold, { ...b, quantity: 0 }];
    const values = { currency: 'EUR', lines: [] };
    expect(priceRefund(lines, [], [oneA], values).totalMinor).toBe(117);
    expect(priceRefund(lines, [], [{ ...oneA, quantity: 10 }], values).totalMinor).toBe(1178);
  });

  it('keeps decimal precision immediately below a minor-unit boundary', () => {
    const lines = [{ orderLineId: 'a', grossMajor: '11.79999999999999999999' }];
    const line = { ...a, totalMinor: 1000, taxMinor: 180 };
    expect(priceRefund([line], [], [oneA], { currency: 'EUR', lines }).totalMinor).toBe(117);
  });

  it('splits the final balance equally when all selected weights are zero', () => {
    const c0 = { id: 'c', quantity: 2, totalMinor: 2, taxMinor: 0 };
    const d0 = { ...c0, id: 'd' };
    const lines = [{ orderLineId: 'c', grossMajor: '0' }, { orderLineId: 'd', grossMajor: '0' }];
    const result = priceRefund([c0, d0], [{ lines: tie }], tie, { currency: 'EUR', lines, refundedMinor: 1 });
    expect(result.priced.map((line) => line.totalMinor)).toStrictEqual([2, 1]);
  });

  it('rejects an implausible gross', () => {
    const j = { id: 'j', quantity: 7, totalMinor: 693, taxMinor: 69 };
    const request = [{ orderLineId: 'j', quantity: 1, restock: true }];
    const lines = [{ orderLineId: 'j', grossMajor: '762.3' }];
    expect(() => priceRefund([j], [], request, { currency: 'EUR', lines })).toThrow(RangeError);
    expect(priceRefund([j], [], request, { currency: 'JPY', lines }).totalMinor).toBe(108);
    const oversized = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '1178.1' }] };
    expect(() => priceRefund([a], [], [oneA], oversized)).toThrow(RangeError);
    expect(() => priceRefund([a], [], [], oversized)).toThrow(RangeError);
  });

  it('rejects an implausible gross when refundedMinor is given', () => {
    const j = { id: 'j', quantity: 7, totalMinor: 693, taxMinor: 69 };
    const request = [{ orderLineId: 'j', quantity: 1, restock: true }];
    const lines = [{ orderLineId: 'j', grossMajor: '762.3' }];
    expect(() => priceRefund([j], [], request, { currency: 'EUR', lines, refundedMinor: 0 })).toThrow(RangeError);
  });

  it('accepts a gross up to one minor unit per unit from the paid figure', () => {
    for (const grossMajor of ['11.88', '11.68']) {
      expect(() => priceRefund([a], [], [oneA], { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor }] })).not.toThrow();
    }
    for (const grossMajor of ['11.8801', '11.6799']) {
      expect(() => priceRefund([a], [], [oneA], { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor }] })).toThrow(RangeError);
    }
  });

  it('validates the basis even when no units remain', () => {
    const refunds = [{ lines: [{ ...oneA, quantity: 10 }] }];
    expect(priceRefund([a], refunds, [oneA], basis)).toStrictEqual(priceRefund([a], refunds, [oneA]));
    expect(() => priceRefund([a], refunds, [oneA], { ...basis, refundedMinor: -1 })).toThrow(RangeError);
  });

  it('rejects an invalid basis', () => {
    for (const grossMajor of ['1.2.3', '-1', '1e3']) {
      expect(() => priceRefund([a], [], [oneA], { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor }] }))
        .toThrow(RangeError);
    }
    expect(() => priceRefund([b], [], [oneB], basis)).toThrow(RangeError);
    expect(() => priceRefund([a], [], [oneA], { ...basis, lines: [...basis.lines, ...basis.lines] })).toThrow(RangeError);
    for (const refundedMinor of [-1, 1.5, 1179]) {
      expect(() => priceRefund([a], [], [oneA], { ...basis, refundedMinor })).toThrow(RangeError);
    }
    expect(() => priceRefund([{ ...a, totalMinor: -1 }], [], [oneA], basis)).toThrow(RangeError);
    expect(() => priceRefund([{ ...a, taxMinor: -1 }], [], [oneA], basis)).toThrow(RangeError);
  });
});

describe('with the paid basis (#2722)', () => {
  const lines = [
    { id: 'A', quantity: 1, totalMinor: 50, taxMinor: 10 },
    { id: 'B', quantity: 1, totalMinor: 50, taxMinor: 10 },
    { id: 'C', quantity: 1, totalMinor: 70, taxMinor: 13 },
  ];
  const values = {
    currency: 'EUR',
    lines: [
      { orderLineId: 'A', grossMajor: '0.595' },
      { orderLineId: 'B', grossMajor: '0.595' },
      { orderLineId: 'C', grossMajor: '0.833' },
    ],
  };
  const requests = lines.map(({ id }) => [{ ...oneA, orderLineId: id }]);

  it('prices against the order paid figure and deducts the excess', () => {
    const refunds: EarlierRefund[] = [];
    const steps = requests.map((request) => {
      const step = priceRefund(lines, refunds, request, { ...values, paidMinor: 202 });
      refunds.push({ lines: request });
      return step;
    });
    expect(steps.map((step) => step.priced)).toStrictEqual([
      [{ orderLineId: 'A', quantity: 1, netMinor: 49, taxMinor: 10, totalMinor: 59 }],
      [{ orderLineId: 'B', quantity: 1, netMinor: 49, taxMinor: 10, totalMinor: 59 }],
      [{ orderLineId: 'C', quantity: 1, netMinor: 71, taxMinor: 13, totalMinor: 84 }],
    ]);
    expect(steps.reduce((sum, step) => sum + step.totalMinor, 0)).toBe(202);
  });

  it('falls back to the line sum when paidMinor is absent', () => {
    const refunds: EarlierRefund[] = [];
    const totals = requests.map((request) => {
      const { totalMinor } = priceRefund(lines, refunds, request, values);
      refunds.push({ lines: request });
      return totalMinor;
    });
    expect(totals).toStrictEqual([59, 60, 84]);
    expect(totals.reduce((sum, total) => sum + total, 0)).toBe(203);
  });

  it('prices the same with paidMinor equal to the line sum', () => {
    const refunds: EarlierRefund[] = [];
    for (let k = 0; k < a.quantity; k++) {
      expect(priceRefund([a], refunds, [oneA], { ...basis, paidMinor: 1178 }).totalMinor)
        .toBe(priceRefund([a], refunds, [oneA], basis).totalMinor);
      refunds.push(earlierA);
    }
  });

  it('gives the last refund what is left of paidMinor', () => {
    const paid = { ...basis, paidMinor: 1179 };
    const nine = [{ ...oneA, quantity: 9 }];
    expect([
      priceRefund([a], [], nine, paid).totalMinor,
      priceRefund([a], [{ lines: nine }], [oneA], paid).totalMinor,
    ]).toStrictEqual([1060, 119]);
  });

  it('clamps the cumulative at zero below the excess', () => {
    const t = { id: 't', quantity: 4, totalMinor: 4, taxMinor: 0 };
    const request = [{ ...oneA, orderLineId: 't' }];
    const eur = { currency: 'EUR', lines: [{ orderLineId: 't', grossMajor: '0.0799' }] };
    const refunds: EarlierRefund[] = [];
    const totals = Array.from({ length: t.quantity }, () => {
      const { totalMinor } = priceRefund([t], refunds, request, eur);
      refunds.push({ lines: request });
      return totalMinor;
    });
    expect(totals).toStrictEqual([0, 0, 2, 2]);
    expect(totals.reduce((sum, total) => sum + total, 0)).toBe(4);
  });

  it('rejects refundedMinor above paidMinor', () => {
    expect(() => priceRefund(lines, [], requests[0], { ...values, paidMinor: 202, refundedMinor: 203 })).toThrow(RangeError);
  });

  it('rejects an implausible paidMinor', () => {
    for (const paidMinor of [-1, 1.5, NaN, 199, 207]) {
      expect(() => priceRefund(lines, [], requests[0], { ...values, paidMinor })).toThrow(RangeError);
    }
    for (const paidMinor of [200, 206]) {
      expect(() => priceRefund(lines, [], requests[0], { ...values, paidMinor })).not.toThrow();
    }
    expect(() => priceRefund(lines, [], [], { ...values, paidMinor: 207 })).toThrow(RangeError);
  });

  it('keeps every running total within paid less the exact value kept', () => {
    let seed = 2722;
    const draw = (min: number, max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return min + Math.floor(seed / 2 ** 32 * (max - min + 1));
    };
    // Each quantity divides 60, so fractions of a thousandth stay exact.
    const denominator = 60n;
    for (let i = 0; i < 2000; i++) {
      const order = Array.from({ length: draw(1, 3) }, (_, index) => {
        const quantity = draw(1, 5);
        const totalMinor = draw(0, 500);
        const taxMinor = draw(0, 100);
        const gross = Math.max(0, (totalMinor + taxMinor) * 1000 + draw(-quantity * 1000, quantity * 1000));
        return { id: String(index), quantity, totalMinor, taxMinor, gross };
      });
      const units = order.reduce((sum, line) => sum + line.quantity, 0);
      const lineSum = order.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0);
      const eur = {
        currency: 'EUR',
        lines: order.map(({ id, gross }) => ({
          orderLineId: id, grossMajor: `${Math.floor(gross / 100000)}.${String(gross % 100000).padStart(5, '0')}`,
        })),
        ...(i % 2 === 0 ? {} : { paidMinor: Math.max(0, lineSum + draw(-units, units)) }),
      };
      const paid = BigInt(eur.paidMinor ?? lineSum);
      const kept = order.map((line) => ({ ...line, remaining: line.quantity }));
      const refunds: EarlierRefund[] = [];
      let running = 0n;
      while (kept.length > 0) {
        const index = draw(0, kept.length - 1);
        const line = kept[index];
        const quantity = draw(1, line.remaining);
        const request = [{ ...oneA, orderLineId: line.id, quantity }];
        const step = priceRefund(order, refunds, request, eur);
        expect(step.totalMinor).toBeGreaterThanOrEqual(0);
        running += BigInt(step.totalMinor);
        refunds.push({ lines: request });
        line.remaining -= quantity;
        if (line.remaining === 0) kept.splice(index, 1);
        if (kept.length > 0) {
          const exactKept = kept.reduce((sum, item) =>
            sum + BigInt(item.gross) * BigInt(item.remaining) * denominator / BigInt(item.quantity), 0n);
          const bound = paid * 1000n * denominator - exactKept;
          expect(running * 1000n * denominator).toBeLessThanOrEqual(bound > 0n ? bound : 0n);
        }
      }
      expect(running).toBe(paid);
    }
  });
});

describe('with earlier line amounts (#2705)', () => {
  const A = { id: 'A', quantity: 2, totalMinor: 1, taxMinor: 0 };
  const B = { ...A, id: 'B' };
  const req = [{ ...oneA, orderLineId: 'A' }, { ...oneB, orderLineId: 'B' }];
  const eur = { currency: 'EUR', lines: [] };
  const history = [{ lines: [{ ...req[0], totalMinor: 1 }, { ...req[1], totalMinor: 0 }] }];
  const first = [
    { orderLineId: 'A', quantity: 1, netMinor: 1, taxMinor: 0, totalMinor: 1 },
    { orderLineId: 'B', quantity: 1, netMinor: 0, taxMinor: 0, totalMinor: 0 },
  ];
  const second = [
    { orderLineId: 'A', quantity: 1, netMinor: 0, taxMinor: 0, totalMinor: 0 },
    { orderLineId: 'B', quantity: 1, netMinor: 1, taxMinor: 0, totalMinor: 1 },
  ];

  it('caps each line at what it has left when history carries line amounts', () => {
    const initial = priceRefund([A, B], [], req, eur);
    expect(initial.priced).toStrictEqual(first);
    expect(priceRefund([A, B], [{ lines: initial.priced }], req, eur).priced).toStrictEqual(second);
  });

  it('keeps the split when history carries no line amounts', () => {
    expect(priceRefund([A, B], [{ lines: req }], req, eur).priced).toStrictEqual(first);
  });

  it('treats mixed history as absent', () => {
    const mixed = [{ lines: [history[0].lines[0], req[1]] }];
    expect(priceRefund([A, B], mixed, req, eur).priced).toStrictEqual(first);
  });

  it('spills by weight when the order amount cannot fit', () => {
    const P = { id: 'P', quantity: 1, totalMinor: 50, taxMinor: 0 };
    const Q = { ...P, id: 'Q' };
    const request = [{ ...oneA, orderLineId: 'P' }, { ...oneB, orderLineId: 'Q' }];
    expect(priceRefund([P, Q], [], request, { ...eur, paidMinor: 101 }).priced).toStrictEqual([
      { orderLineId: 'P', quantity: 1, netMinor: 51, taxMinor: 0, totalMinor: 51 },
      { orderLineId: 'Q', quantity: 1, netMinor: 50, taxMinor: 0, totalMinor: 50 },
    ]);
  });

  it('spills by unequal weight', () => {
    const P = { id: 'P', quantity: 1, totalMinor: 20, taxMinor: 0 };
    const Q = { id: 'Q', quantity: 1, totalMinor: 80, taxMinor: 0 };
    const request = [{ ...oneA, orderLineId: 'P' }, { ...oneB, orderLineId: 'Q' }];
    expect(priceRefund([P, Q], [], request, { ...eur, paidMinor: 102 }).priced).toStrictEqual([
      { orderLineId: 'P', quantity: 1, netMinor: 20, taxMinor: 0, totalMinor: 20 },
      { orderLineId: 'Q', quantity: 1, netMinor: 82, taxMinor: 0, totalMinor: 82 },
    ]);
  });

  it('gives an emptying line its whole remaining amount so later steps need no spill', () => {
    const L0 = { id: 'L0', quantity: 2, totalMinor: 148, taxMinor: 0 };
    const L1 = { id: 'L1', quantity: 6, totalMinor: 4, taxMinor: 0 };
    const first = priceRefund([L0, L1], [], [{ ...oneA, orderLineId: 'L0', quantity: 2 }, { ...oneB, orderLineId: 'L1', quantity: 4 }], eur);
    expect(first.priced.map((line) => line.totalMinor)).toStrictEqual([148, 2]);
    const second = priceRefund([L0, L1], [{ lines: first.priced }], [{ ...oneB, orderLineId: 'L1', quantity: 2 }], eur);
    expect(second.priced.map((line) => line.totalMinor)).toStrictEqual([2]);
  });

  it('redistributes a capped line over the others by weight', () => {
    const A = { id: 'A', quantity: 4, totalMinor: 100, taxMinor: 0 };
    const B = { id: 'B', quantity: 2, totalMinor: 60, taxMinor: 0 };
    const C = { id: 'C', quantity: 2, totalMinor: 180, taxMinor: 0 };
    const history = [{ lines: [{ ...oneA, orderLineId: 'A', totalMinor: 98 }] }];
    const request = [{ ...oneA, orderLineId: 'A' }, { ...oneB, orderLineId: 'B' }, { ...oneB, orderLineId: 'C' }];
    expect(priceRefund([A, B, C], history, request, eur).priced.map((line) => line.totalMinor)).toStrictEqual([2, 36, 107]);
  });

  it('floors an emptying line when the amount equals its remaining amount exactly', () => {
    const L0 = { id: 'L0', quantity: 1, totalMinor: 148, taxMinor: 0 };
    const L1 = { id: 'L1', quantity: 6, totalMinor: 4, taxMinor: 0 };
    const request = [{ ...oneA, orderLineId: 'L0' }, { ...oneB, orderLineId: 'L1' }];
    expect(priceRefund([L0, L1], [], request, eur).priced.map((line) => line.totalMinor)).toStrictEqual([148, 0]);
  });

  it('keeps the other lines capped after the floor', () => {
    const A = { id: 'A', quantity: 4, totalMinor: 100, taxMinor: 0 };
    const B = { id: 'B', quantity: 2, totalMinor: 60, taxMinor: 0 };
    const C = { id: 'C', quantity: 2, totalMinor: 180, taxMinor: 0 };
    const D = { id: 'D', quantity: 1, totalMinor: 50, taxMinor: 0 };
    const history = [{ lines: [{ ...oneA, orderLineId: 'A', totalMinor: 98 }] }];
    const request = [{ ...oneA, orderLineId: 'A' }, { ...oneB, orderLineId: 'B' }, { ...oneB, orderLineId: 'C' }, { ...oneB, orderLineId: 'D' }];
    expect(priceRefund([A, B, C, D], history, request, eur).priced.map((line) => line.totalMinor)).toStrictEqual([2, 36, 107, 50]);
  });

  it('counts negative line amounts by magnitude', () => {
    const negative = [{ lines: [{ ...req[0], quantity: -1, totalMinor: -1 }, { ...req[1], quantity: -1, totalMinor: 0 }] }];
    expect(priceRefund([A, B], negative, req, eur).priced).toStrictEqual(second);
  });

  it('caps at zero when history passes the line paid', () => {
    const above = [{ lines: [{ ...req[0], totalMinor: 5 }, history[0].lines[1]] }];
    expect(priceRefund([A, B], above, req, eur).priced).toStrictEqual(second);
  });

  it('rejects a line amount that is not a safe integer', () => {
    for (const totalMinor of [1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = [{ lines: [{ ...req[0], totalMinor }] }];
      expect(() => priceRefund([A, B], invalid, [], eur)).toThrow(RangeError);
    }
  });

  it('never returns more than paid less refundedMinor (outside the till)', () => {
    const A4 = { ...A, id: 'A4', quantity: 4, totalMinor: 4 };
    const B0 = { ...B, id: 'B0', quantity: 1, totalMinor: 0 };
    const values = { currency: 'EUR', lines: [{ orderLineId: 'A4', grossMajor: '0.08' }], refundedMinor: 3 };
    const unit = { ...oneA, orderLineId: 'A4' };
    expect(priceRefund([A4, B0], [], [unit], values).totalMinor).toBe(1);
    expect(priceRefund([A4, B0], [], [{ ...unit, quantity: 4 }], values).totalMinor).toBe(1);
  });

  it('ignores earlier line amounts without an unrounded basis', () => {
    expect(priceRefund([A, B], history, req)).toStrictEqual(priceRefund([A, B], [{ lines: req }], req));
  });

  it('sweeps: same order totals, lines within caps unless the amount cannot fit', () => {
    let seed = 2705;
    const draw = (min: number, max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return min + Math.floor(seed / 2 ** 32 * (max - min + 1));
    };
    let spills = 0, steps = 0;
    for (let i = 0; i < 3000; i++) {
      const currency = ['EUR', 'JPY', 'KWD'][draw(0, 2)];
      const digits = 3 + (currency === 'EUR' ? 2 : currency === 'JPY' ? 0 : 3);
      const lines: { orderLineId: string; grossMajor: string }[] = [];
      let exact = 0;
      const order = Array.from({ length: draw(1, 4) }, (_, index) => {
        const id = String(index);
        const quantity = draw(index === 0 ? 2 : 1, 5);
        const totalMinor = draw(5, 500), taxMinor = draw(0, 100);
        const paid = (totalMinor + taxMinor) * 1000;
        if (draw(0, 2) === 0) exact += paid;
        else {
          const gross = paid + draw(1 - quantity * 1000, quantity * 1000);
          exact += gross;
          const value = String(gross).padStart(digits + 1, '0');
          lines.push({ orderLineId: id, grossMajor: `${value.slice(0, -digits)}.${value.slice(-digits)}` });
        }
        return { id, quantity, totalMinor, taxMinor };
      });
      const units = order.reduce((sum, line) => sum + line.quantity, 0);
      const lineSum = order.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0);
      const values: UnroundedRefundBasis = { currency, lines };
      const mode = draw(0, 19);
      if (mode === 0) values.paidMinor = lineSum + draw(1, units);
      else if (mode <= 6) values.paidMinor = Math.min(lineSum - 1, Math.floor((exact - 1) / 1000));
      else if (mode <= 12) values.paidMinor = lineSum;

      // Mix orders that keep a unit of each line for the last step with unrestricted partitions.
      const reserve = draw(0, 4) === 0 ? 0 : 1;
      const pool = order.flatMap(({ id, quantity }) => Array<string>(quantity - reserve).fill(id));
      const count = draw(2, Math.min(5, pool.length + reserve));
      const batches = Array.from({ length: count }, () => new Map<string, number>());
      if (reserve) for (const line of order) batches[count - 1].set(line.id, 1);
      for (let k = 0; pool.length; k++) {
        const [id] = pool.splice(draw(0, pool.length - 1), 1);
        const batch = batches[k < count - reserve ? k : draw(0, count - 1)];
        batch.set(id, (batch.get(id) ?? 0) + 1);
      }

      const refunds: EarlierRefund[] = [];
      const left = order.map((line) => line.totalMinor + line.taxMinor);
      let cumulative = 0;
      for (const batch of batches) {
        const request = Array.from(batch, ([orderLineId, quantity]) => ({ orderLineId, quantity, restock: true }));
        if (i % 3 === 0) values.refundedMinor = cumulative;
        const step = priceRefund(order, refunds, request, values);
        const stripped = refunds.map((refund) => ({
          lines: refund.lines.map(({ orderLineId, quantity }) => ({ orderLineId, quantity })),
        }));
        expect(step.totalMinor).toBe(priceRefund(order, stripped, request, values).totalMinor);
        const capSum = request.reduce((sum, line) => sum + left[Number(line.orderLineId)], 0);
        const spill = step.totalMinor > capSum;
        steps++;
        if (spill) spills++;
        let excess = 0;
        for (const line of step.priced) {
          const index = Number(line.orderLineId);
          const cap = left[index];
          expect(line.totalMinor >= 0).toBe(true);
          expect(line.netMinor + line.taxMinor).toBe(line.totalMinor);
          expect(spill ? line.totalMinor >= cap : line.totalMinor <= cap).toBe(true);
          excess += Math.max(0, line.totalMinor - cap);
          left[index] = Math.max(0, cap - line.totalMinor);
        }
        if (spill) expect(excess).toBe(step.totalMinor - capSum);
        refunds.push({ lines: step.priced });
        cumulative += step.totalMinor;
      }
      if (values.refundedMinor === undefined) expect(cumulative).toBe(values.paidMinor ?? lineSum);
    }
    expect(spills / steps < 0.05).toBe(true);
  });
});

it.each([-500, 0])('N9 refuses a basis on an order with a returned line of %i', (totalMinor) => {
  const lines = [{ id: 'mug', quantity: 3, totalMinor: 4500, taxMinor: 0 }, { id: 'cap', quantity: -1, totalMinor, taxMinor: 0 }];
  for (const values of [[], [{ orderLineId: 'mug', grossMajor: '45.00' }]]) {
    for (const request of [[], [{ ...oneA, orderLineId: 'mug' }], [{ ...oneA, orderLineId: 'cap' }]]) {
      const price = () => priceRefund(lines, [], request, { currency: 'EUR', lines: values });
      expect(price).toThrow(RangeError);
      expect(price).toThrow('An unrounded basis cannot price an order with a returned line');
    }
  }
});
