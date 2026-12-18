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
      [98, 19, 117, 117], [99, 19, 118, 235], [100, 18, 118, 353], [99, 19, 118, 471], [99, 19, 118, 589],
      [98, 19, 117, 706], [99, 19, 118, 824], [100, 18, 118, 942], [99, 19, 118, 1060], [99, 19, 118, 1178],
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
    expect(result.totalMinor).toBe(101);
    expect(result.priced).toStrictEqual([
      { orderLineId: 'd', quantity: 1, netMinor: 51, taxMinor: 0, totalMinor: 51 },
      { orderLineId: 'c', quantity: 1, netMinor: 50, taxMinor: 0, totalMinor: 50 },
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
    expect(priceRefund([a], [], [oneA], { currency: 'EUR', lines }).totalMinor).toBe(117);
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
