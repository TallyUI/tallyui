import { describe, expect, it } from 'vitest';
import { refundableLines, priceRefund } from './refundable-lines';

const A = { id: 'line-a', quantity: 3, totalMinor: 1000, taxMinor: 200 };
const requestA = { orderLineId: 'line-a', quantity: 1, restock: true };

describe('as-sold refund pricing', () => {
  const line = { ...A, quantity: 2, totalMinor: 840, taxMinor: 159, soldTotalMinor: 1681, soldTaxMinor: 319 };
  const earlier = [{ lines: [requestA] }];

  it.each([
    { selection: 'last unit', refunds: earlier, quantity: 1, netMinor: 840, taxMinor: 159, totalMinor: 999 },
    { selection: 'whole sale', refunds: [], quantity: 2, netMinor: 1681, taxMinor: 319, totalMinor: 2000 },
    { selection: 'first unit', refunds: [], quantity: 1, netMinor: 841, taxMinor: 160, totalMinor: 1001 },
  ])('prices the $selection from sold figures', ({ refunds, quantity, netMinor, taxMinor, totalMinor }) => {
    expect(priceRefund([line], refunds, [{ ...requestA, quantity }])).toMatchObject({ netMinor, taxMinor, totalMinor });
  });

  it('reports the refundable remainder of the sold figures', () => {
    expect(refundableLines([line], earlier)).toStrictEqual([
      { orderLineId: line.id, refundedQuantity: 1, refundableQuantity: 1, netMinor: 840, taxMinor: 159 },
    ]);
  });

  it.each([
    { soldTotalMinor: 100 }, { soldTaxMinor: 0 },
    { soldTotalMinor: 1.5, soldTaxMinor: 0 }, { soldTotalMinor: 100, soldTaxMinor: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects invalid sold figures %j', (figures) => {
    const lines = [{ ...A, ...figures }];
    expect(() => refundableLines(lines, [])).toThrow(RangeError);
    expect(() => priceRefund(lines, [], [requestA])).toThrow(RangeError);
  });
});

describe('refundable lines and refund pricing', () => {
  it('full refund', () => {
    const result = priceRefund([A], [], [{ ...requestA, quantity: 3 }]);
    expect(result).toStrictEqual({
      lines: [{ orderLineId: 'line-a', quantity: 3, restock: true }],
      priced: [{ orderLineId: 'line-a', quantity: 3, netMinor: 1000, taxMinor: 200, totalMinor: 1200 }],
      clamped: [], netMinor: 1000, taxMinor: 200, totalMinor: 1200,
    });
  });

  it('partial quantity', () => {
    expect(priceRefund([A], [], [requestA])).toMatchObject({ netMinor: 333, taxMinor: 67, totalMinor: 400 });
    expect(refundableLines([A], [])).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 0, refundableQuantity: 3, netMinor: 1000, taxMinor: 200 },
    ]);
  });

  it('second refund after a first', () => {
    const refunds = [{ lines: [{ orderLineId: 'line-a', quantity: -1 }] }];
    expect(refundableLines([A], refunds)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 1, refundableQuantity: 2, netMinor: 667, taxMinor: 133 },
    ]);
    expect(priceRefund([A], refunds, [requestA])).toMatchObject({ netMinor: 334, taxMinor: 66, totalMinor: 400 });
  });

  it('rounds half up on an odd split', () => {
    const line = { id: 'line-b', quantity: 2, totalMinor: 1001, taxMinor: 201 };
    const request = [{ orderLineId: 'line-b', quantity: 1, restock: true }];
    expect(priceRefund([line], [], request)).toMatchObject({ netMinor: 501, taxMinor: 101 });
    expect(priceRefund([line], [{ lines: request }], request)).toMatchObject({ netMinor: 500, taxMinor: 100 });
  });

  it('cumulative shares add up to the line total', () => {
    const line = { id: 'line-c', quantity: 3, totalMinor: 1249, taxMinor: 0 };
    const request = [{ orderLineId: 'line-c', quantity: 1, restock: true }];
    const amounts = [0, 1, 2].map((quantity) => priceRefund(
      [line], [{ lines: [{ orderLineId: 'line-c', quantity }] }], request,
    ).netMinor);
    expect(amounts).toStrictEqual([416, 417, 416]);
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(1249);
  });

  it('line already fully refunded', () => {
    const refunds = [
      { lines: [{ orderLineId: 'line-a', quantity: 1 }] },
      { lines: [{ orderLineId: 'line-a', quantity: 2 }] },
    ];
    expect(refundableLines([A], refunds)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 3, refundableQuantity: 0, netMinor: 0, taxMinor: 0 },
    ]);
    expect(priceRefund([A], refunds, [requestA])).toStrictEqual({
      lines: [], priced: [], netMinor: 0, taxMinor: 0, totalMinor: 0,
      clamped: [{ orderLineId: 'line-a', requestedQuantity: 1, quantity: 0 }],
    });
  });

  it('over-request clamped', () => {
    const result = priceRefund([A], [{ lines: [requestA] }], [{ ...requestA, quantity: 5, restock: false }]);
    expect(result).toStrictEqual({
      lines: [{ orderLineId: 'line-a', quantity: 2, restock: false }],
      priced: [{ orderLineId: 'line-a', quantity: 2, netMinor: 667, taxMinor: 133, totalMinor: 800 }],
      clamped: [{ orderLineId: 'line-a', requestedQuantity: 5, quantity: 2 }],
      netMinor: 667, taxMinor: 133, totalMinor: 800,
    });
  });

  it('unknown line and zero quantity', () => {
    expect(priceRefund([A], [], [
      { orderLineId: 'nope', quantity: 1, restock: true }, { ...requestA, quantity: 0 },
    ])).toStrictEqual({
      lines: [], priced: [], netMinor: 0, taxMinor: 0, totalMinor: 0,
      clamped: [{ orderLineId: 'nope', requestedQuantity: 1, quantity: 0 }],
    });
  });

  it('rejects bad input and leaves nothing of a returned line', () => {
    expect(() => priceRefund([A], [], [requestA, requestA])).toThrow(RangeError);
    expect(() => priceRefund([A], [], [{ ...requestA, quantity: 1.5 }])).toThrow(RangeError);
    expect(() => priceRefund([A], [], [{ ...requestA, quantity: -1 }])).toThrow(RangeError);
    expect(() => refundableLines([{ ...A, totalMinor: 10.5 }], [])).toThrow(RangeError);
    expect(refundableLines([{ ...A, quantity: -1 }], [])).toMatchObject([{ refundableQuantity: 0, netMinor: 0, taxMinor: 0 }]);
  });

  it.each([1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects non-safe integer values: %s', (value) => {
    for (const field of ['quantity', 'totalMinor', 'taxMinor']) {
      expect(() => refundableLines([{ ...A, [field]: value }], [])).toThrow(RangeError);
    }
    expect(() => refundableLines([], [{ lines: [{ orderLineId: 'unknown', quantity: value }] }])).toThrow(RangeError);
    expect(() => priceRefund([A], [], [{ ...requestA, quantity: value }])).toThrow(RangeError);
  });

  it('caps earlier quantities and gives zero amounts for zero-quantity lines', () => {
    const zero = { id: 'zero', quantity: 0, totalMinor: 100, taxMinor: 20 };
    const refunds = [{ lines: [
      { orderLineId: 'line-a', quantity: Number.MAX_SAFE_INTEGER },
      { orderLineId: 'line-a', quantity: -Number.MAX_SAFE_INTEGER },
    ] }];
    expect(refundableLines([A, zero], refunds)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 3, refundableQuantity: 0, netMinor: 0, taxMinor: 0 },
      { orderLineId: 'zero', refundedQuantity: 0, refundableQuantity: 0, netMinor: 0, taxMinor: 0 },
    ]);
    expect(priceRefund([zero], [], [{ orderLineId: 'zero', quantity: 1, restock: true }])).toStrictEqual({
      lines: [], priced: [], netMinor: 0, taxMinor: 0, totalMinor: 0,
      clamped: [{ orderLineId: 'zero', requestedQuantity: 1, quantity: 0 }],
    });
  });

  it('preserves input order and inputs, ignores unknown earlier lines, and sums selected amounts', () => {
    const lines = [A, { id: 'line-b', quantity: 2, totalMinor: 1001, taxMinor: 201 }];
    const refunds = [{ lines: [{ orderLineId: 'unknown', quantity: -5 }] }];
    const request = [{ orderLineId: 'line-b', quantity: 1, restock: false }, requestA];
    const before = structuredClone({ lines, refunds, request });
    expect(refundableLines(lines, refunds)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 0, refundableQuantity: 3, netMinor: 1000, taxMinor: 200 },
      { orderLineId: 'line-b', refundedQuantity: 0, refundableQuantity: 2, netMinor: 1001, taxMinor: 201 },
    ]);
    expect(priceRefund(lines, refunds, request)).toStrictEqual({
      lines: [
        { orderLineId: 'line-b', quantity: 1, restock: false },
        { orderLineId: 'line-a', quantity: 1, restock: true },
      ],
      priced: [
        { orderLineId: 'line-b', quantity: 1, netMinor: 501, taxMinor: 101, totalMinor: 602 },
        { orderLineId: 'line-a', quantity: 1, netMinor: 333, taxMinor: 67, totalMinor: 400 },
      ],
      clamped: [], netMinor: 834, taxMinor: 168, totalMinor: 1002,
    });
    expect({ lines, refunds, request }).toStrictEqual(before);
  });

  it('uses exact products beyond safe integer range', () => {
    const line = { ...A, totalMinor: Number.MAX_SAFE_INTEGER, taxMinor: 0 };
    expect(priceRefund([line], [{ lines: [requestA] }], [requestA])).toMatchObject({
      netMinor: 3002399751580331, taxMinor: 0, totalMinor: 3002399751580331,
    });
  });
});

describe('part quantities', () => {
  const parts = { partQuantities: true };
  const L = { id: 'line-a', quantity: 2.5, totalMinor: 2498, taxMinor: 500 };
  const ask = (quantity: number, orderLineId = 'line-a') => ({ orderLineId, quantity, restock: true });
  const past = (...quantities: number[]) => quantities.map((quantity) => ({ lines: [{ orderLineId: 'line-a', quantity }] }));
  const seeded = (seed: number) => (limit: number) => {
    let value = seed = (seed + 0x6d2b79f5) | 0;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return Math.floor(((value ^ (value >>> 14)) >>> 0) / 2 ** 32 * limit);
  };

  it.each([
    ['P1', L, [], 0.5, 500, 100],
    ['P2', L, [0.5], 0.5, 499, 100],
    ['P3', L, [0.5, 0.5], 1.5, 1499, 300],
    ['P5 first', { ...L, quantity: 0.75, totalMinor: 100, taxMinor: 0 }, [], 0.333333, 44, 0],
    ['P5 rest', { ...L, quantity: 0.75, totalMinor: 100, taxMinor: 0 }, [0.333333], 0.416667, 56, 0],
    ['P6', { ...L, quantity: 0.3, totalMinor: 30, taxMinor: 0 }, [0.1], 0.2, 20, 0],
    ['P7', A, [], 0.5, 167, 33],
    ['P13', { ...L, totalMinor: 10, taxMinor: 2, soldTotalMinor: 2498, soldTaxMinor: 500 }, [], 0.5, 500, 100],
  ] as const)('%s prices a part in proportion, only with the option', (_id, line, earlier, quantity, netMinor, taxMinor) => {
    const totalMinor = netMinor + taxMinor;
    expect(priceRefund([line], past(...earlier), [ask(quantity)], undefined, parts)).toStrictEqual({
      lines: [ask(quantity)], priced: [{ orderLineId: 'line-a', quantity, netMinor, taxMinor, totalMinor }],
      clamped: [], netMinor, taxMinor, totalMinor,
    });
    for (const off of [undefined, {}, { partQuantities: false }]) {
      expect(() => priceRefund([line], past(...earlier), [ask(quantity)], undefined, off)).toThrow(RangeError);
    }
  });

  it('P3 three part refunds add up to the line', () => {
    const shares = [0.5, 0.5, 1.5].map((quantity, i) => priceRefund([L], past(...[0.5, 0.5].slice(0, i)), [ask(quantity)], undefined, parts));
    expect(shares.reduce((sum, share) => sum + share.netMinor, 0)).toBe(2498);
    expect(shares.reduce((sum, share) => sum + share.taxMinor, 0)).toBe(500);
  });

  it('P4 clamps a request to the part that is left', () => {
    expect(priceRefund([L], past(0.5), [ask(2.5)], undefined, parts)).toStrictEqual({
      lines: [ask(2)], priced: [{ orderLineId: 'line-a', quantity: 2, netMinor: 1998, taxMinor: 400, totalMinor: 2398 }],
      clamped: [{ orderLineId: 'line-a', requestedQuantity: 2.5, quantity: 2 }], netMinor: 1998, taxMinor: 400, totalMinor: 2398,
    });
    expect(() => priceRefund([L], past(0.5), [ask(2.5)])).toThrow(RangeError);
  });

  it.each([
    ['P5', 0.75, 0.333333, 0.416667],
    ['P6', 0.3, 0.1, 0.2],
  ])('%s hands out clean decimals', (_id, quantity, refundedQuantity, refundableQuantity) => {
    const line = { ...L, quantity };
    expect(refundableLines([line], past(refundedQuantity), parts)).toMatchObject([{ refundedQuantity, refundableQuantity }]);
    for (const off of [undefined, {}, { partQuantities: false }]) {
      expect(() => refundableLines([line], [], off)).toThrow(RangeError);
      expect(() => refundableLines([A], past(refundedQuantity), off)).toThrow(RangeError);
    }
  });

  it('P8 prices whole quantities as before', () => {
    const expected = priceRefund([A], past(1), [requestA]);
    expect(expected).toMatchObject({ netMinor: 334, taxMinor: 66 });
    expect(priceRefund([A], past(1), [requestA], undefined, parts)).toStrictEqual(expected);
  });

  it('P9 adds a part of one line and the whole of another', () => {
    const lines = [L, { id: 'line-b', quantity: 1, totalMinor: 1000, taxMinor: 199 }];
    const request = [ask(0.5), ask(1, 'line-b')];
    expect(priceRefund(lines, [], request, undefined, parts)).toMatchObject({
      priced: [{ quantity: 0.5, totalMinor: 600 }, { quantity: 1, totalMinor: 1199 }], netMinor: 1500, taxMinor: 299, totalMinor: 1799,
    });
    expect(() => priceRefund(lines, [], request)).toThrow(RangeError);
  });

  it.each([0.0000001, 1.0000001, 0.30000000000000004, -0.5, NaN, Infinity])('P10 refuses a request of %s', (quantity) => {
    for (const line of [L, A]) {
      for (const options of [parts, undefined]) expect(() => priceRefund([line], [], [ask(quantity)], undefined, options)).toThrow(RangeError);
    }
    expect(() => priceRefund([A], [], [ask(0.5), ask(0.5)], undefined, parts)).toThrow(RangeError);
  });

  it('P10 refuses stored quantities that are no number and a fraction from 2^33, and leaves nothing of a returned part line', () => {
    for (const quantity of [NaN, Infinity, 2 ** 33 + 0.5]) {
      expect(() => refundableLines([{ ...L, quantity }], [], parts)).toThrow(RangeError);
      expect(() => refundableLines([L], past(quantity), parts)).toThrow(RangeError);
    }
    expect(refundableLines([{ ...L, quantity: -0.5 }], [], parts)).toMatchObject([{ refundableQuantity: 0, netMinor: 0, taxMinor: 0 }]);
  });

  it.each([
    ['I1', 1e21, []],
    ['I2', 3, [1e21]],
    ['I3', 3, [-1e21]],
    ['I4', 2 ** 53, []],
  ])('%s refuses a stored quantity above the safe integers', (_id, quantity, earlier) => {
    expect(() => refundableLines([{ ...L, quantity }], past(...earlier), parts)).toThrow(RangeError);
  });

  it.each([
    ['I5', Number.MAX_SAFE_INTEGER, [], Number.MAX_SAFE_INTEGER],
    ['I6', 2 ** 33 + 1, [2 ** 33], 1],
  ])('%s reads a stored safe integer from 2^33', (_id, quantity, earlier, refundableQuantity) => {
    expect(refundableLines([{ ...L, quantity }], past(...earlier), parts)).toMatchObject([{ refundableQuantity }]);
  });

  it('P11 and P12 leave out a zero request and a line with nothing left', () => {
    const empty = { lines: [], priced: [], netMinor: 0, taxMinor: 0, totalMinor: 0 };
    expect(priceRefund([L], [], [ask(0)], undefined, parts)).toStrictEqual({ ...empty, clamped: [] });
    expect(priceRefund([A], [], [ask(0)])).toStrictEqual({ ...empty, clamped: [] });
    expect(priceRefund([L], past(2.5), [ask(0.5)], undefined, parts)).toStrictEqual({
      ...empty, clamped: [{ orderLineId: 'line-a', requestedQuantity: 0.5, quantity: 0 }],
    });
    expect(() => priceRefund([L], past(2.5), [ask(0.5)])).toThrow(RangeError);
  });

  it('P14 and P15 take whole quantities only with an unrounded basis', () => {
    const basis = { currency: 'EUR', lines: [{ orderLineId: 'line-a', grossMajor: '12.004' }] };
    expect(() => priceRefund([L], [], [ask(0.5)], { currency: 'EUR', lines: [] }, parts)).toThrow(RangeError);
    expect(() => priceRefund([A], [], [ask(0.5)], basis, parts)).toThrow(RangeError);
    // Two halves make a whole unit, which the basis could price.
    expect(() => priceRefund([A], past(0.5, 0.5), [ask(1)], basis, parts)).toThrow(RangeError);
    expect(priceRefund([A], past(1), [ask(1)], basis, parts)).toStrictEqual(priceRefund([A], past(1), [ask(1)], basis));
  });

  it('P16 random part refunds add up to the line and leave nothing', () => {
    const below = seeded(16);
    for (let n = 0; n < 1500; n++) {
      const units = 1 + below([10, 1000, 50_000_000][n % 3]);
      const line = { ...L, quantity: units / 1e6, totalMinor: below(100_001), taxMinor: below(20_001) };
      const taken: number[] = [];
      const sums = [0, 0];
      for (let left = units; left > 0;) {
        const part = taken.length < 6 ? 1 + below(left) : left;
        const { netMinor, taxMinor, clamped, lines } = priceRefund([line], past(...taken), [ask(part / 1e6)], undefined, parts);
        const where = `case ${n}: ${JSON.stringify({ line, taken, part })}`;
        if (clamped.length || lines[0]?.quantity !== part / 1e6) throw new Error(`Quantity: ${where}`);
        if (![netMinor, taxMinor].every((share) => Number.isSafeInteger(share) && share >= 0)) throw new Error(`Share: ${where}`);
        sums[0] += netMinor;
        sums[1] += taxMinor;
        taken.push(part / 1e6);
        left -= part;
        const [rest] = refundableLines([line], past(...taken), parts);
        if (rest.refundableQuantity !== left / 1e6 || rest.netMinor !== line.totalMinor - sums[0] || rest.taxMinor !== line.taxMinor - sums[1]) {
          throw new Error(`Rest: ${where}`);
        }
      }
      expect(sums).toStrictEqual([line.totalMinor, line.taxMinor]);
    }
  });

  it('P17 the option changes nothing for whole quantities', () => {
    const below = seeded(17);
    for (let n = 0; n < 1000; n++) {
      const lines = ['line-a', 'line-b'].map((id) => ({ id, quantity: below(12), totalMinor: below(20_001) - 5000, taxMinor: below(4001) - 1000 }));
      const refunds = past(...Array.from({ length: below(4) }, () => below(9) - 4));
      const request = lines.map(({ id }) => ask(below(14), id));
      expect(refundableLines(lines, refunds, parts)).toStrictEqual(refundableLines(lines, refunds));
      expect(priceRefund(lines, refunds, request, undefined, parts)).toStrictEqual(priceRefund(lines, refunds, request));
    }
  });

  it('P18 a line below one unit is a zero-quantity line', () => {
    const line = { ...L, quantity: 0.0000001 };
    expect(refundableLines([line], [], parts)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 0, refundableQuantity: 0, netMinor: 0, taxMinor: 0 },
    ]);
    expect(priceRefund([line], [], [ask(1)], undefined, parts)).toMatchObject({ lines: [], totalMinor: 0 });
  });

  it('P19 counts an earlier part by its magnitude', () => {
    expect(refundableLines([L], past(-0.5), parts)).toStrictEqual([
      { orderLineId: 'line-a', refundedQuantity: 0.5, refundableQuantity: 2, netMinor: 1998, taxMinor: 400 },
    ]);
  });

  it('P20 refunds a seven-place line in full by what it hands out', () => {
    const line = { ...L, quantity: 0.3333333 };
    const [{ refundableQuantity }] = refundableLines([line], [], parts);
    expect(refundableQuantity).toBe(0.333333);
    expect(priceRefund([line], [], [ask(refundableQuantity)], undefined, parts)).toMatchObject({ clamped: [], netMinor: 2498, taxMinor: 500 });
    expect(refundableLines([line], past(refundableQuantity), parts)).toMatchObject([{ refundableQuantity: 0, netMinor: 0, taxMinor: 0 }]);
  });
});

// An exchange: the customer bought the mugs and handed the cap back in the same sale.
describe('an order with a returned line', () => {
  const mug = { id: 'mug', quantity: 3, totalMinor: 4500, taxMinor: 0 };
  const cap = { id: 'cap', quantity: -1, totalMinor: -500, taxMinor: 0 };
  const ask = (orderLineId: string, quantity: number) => ({ orderLineId, quantity, restock: true });
  const nothing = { orderLineId: 'cap', refundedQuantity: 0, refundableQuantity: 0, netMinor: 0, taxMinor: 0 };
  const ofMug = (quantity: number, totalMinor: number) => ({
    lines: [ask('mug', quantity)], priced: [{ orderLineId: 'mug', quantity, netMinor: totalMinor, taxMinor: 0, totalMinor }],
    clamped: [], netMinor: totalMinor, taxMinor: 0, totalMinor,
  });

  it('N1 leaves the sold line to refund and nothing of the returned one', () => {
    expect(refundableLines([{ ...mug, quantity: 1, totalMinor: 1500 }, cap], [])).toStrictEqual([
      { orderLineId: 'mug', refundedQuantity: 0, refundableQuantity: 1, netMinor: 1500, taxMinor: 0 }, nothing,
    ]);
  });

  it('N2 and N3 price the sold line as usual, also after an earlier refund', () => {
    expect(priceRefund([mug, cap], [], [ask('mug', 1)])).toStrictEqual(ofMug(1, 1500));
    expect(priceRefund([mug, cap], [{ lines: [ask('mug', 1)] }], [ask('mug', 2)])).toStrictEqual(ofMug(2, 3000));
  });

  it('N4 cuts a request for the returned line to nothing', () => {
    expect(priceRefund([mug, cap], [], [ask('cap', 1)])).toStrictEqual({
      lines: [], priced: [], clamped: [{ orderLineId: 'cap', requestedQuantity: 1, quantity: 0 }], netMinor: 0, taxMinor: 0, totalMinor: 0,
    });
  });

  it('N5 counts no earlier refund on the returned line', () => {
    expect(refundableLines([mug, cap], [{ lines: [ask('cap', 1)] }])).toStrictEqual([
      { orderLineId: 'mug', refundedQuantity: 0, refundableQuantity: 3, netMinor: 4500, taxMinor: 0 }, nothing,
    ]);
  });

  it('N6 and N7 read a returned part quantity only with the option', () => {
    const lines = [mug, { ...cap, quantity: -0.5 }];
    expect(refundableLines(lines, [], { partQuantities: true })).toStrictEqual([
      { orderLineId: 'mug', refundedQuantity: 0, refundableQuantity: 3, netMinor: 4500, taxMinor: 0 }, nothing,
    ]);
    expect(priceRefund(lines, [], [ask('mug', 1)], undefined, { partQuantities: true })).toStrictEqual(ofMug(1, 1500));
    for (const off of [undefined, {}, { partQuantities: false }]) {
      expect(() => refundableLines(lines, [], off)).toThrow(RangeError);
      expect(() => priceRefund(lines, [], [ask('mug', 1)], undefined, off)).toThrow(RangeError);
    }
  });

  it.each(['totalMinor', 'taxMinor'])('N8 refuses a returned line with an unreadable %s', (field) => {
    expect(() => refundableLines([mug, { ...cap, [field]: NaN }], [])).toThrow(RangeError);
  });
});
