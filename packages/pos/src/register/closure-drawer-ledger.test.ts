import { describe, expect, it } from 'vitest';
import { closureDrawerLedger } from './closure-drawer-ledger';

const closure = (breakdowns: Record<string, unknown>, cash: { expected?: unknown; counted?: unknown } = {}) => ({
  breakdowns,
  expected: 'expected' in cash ? { cash: cash.expected } : {},
  counted: 'counted' in cash ? { cash: cash.counted } : {},
}) as unknown as Parameters<typeof closureDrawerLedger>[0];

const base = { opening_float: { counted_minor: 10000 } };
const ledger = {
  floatMinor: 10000, cashSalesMinor: 0, cashRefundsMinor: 0, lateCashRefundsMinor: 0,
  paidInMinor: 0, paidOutMinor: 0, expectedMinor: 10000, countedMinor: 10000,
};
const cashMethods = (sales_minor: number, refunds_minor: number) => ({ cash: { sales_minor, refunds_minor } });
const paidIn = { type: 'paid_in', amountMinor: 500 };
const paidOut = { type: 'paid_out', amountMinor: 700 };
const l2 = {
  ...base, payment_methods: cashMethods(5000, 1200), late_refunds: [{ by_method: { cash: 300, card: 200 } }],
  movements: [paidIn, paidOut],
};
const l2Cash = { expected: 13300, counted: 13250 };
const l3 = (amountMinor: unknown) => ({
  ...base, payment_methods: cashMethods(2000, 0), movements: [
    { ...paidIn, id: 'p1', voided_by: 'v1', amountMinor }, paidOut,
    { type: 'void', id: 'v1', voids: 'p1', amountMinor: 500 },
  ],
});
const l3Cash = { expected: 11300, counted: 11300 };
const l3Ledger = { ...ledger, cashSalesMinor: 2000, paidOutMinor: 700, expectedMinor: 11300, countedMinor: 11300 };

describe('closureDrawerLedger', () => {
  it('O2 leaves cash paid before opening out of this drawer', () => {
    const noted_late_refunds = [{ by_method: { cash: 500 }, answer: 'paid_out' }];
    expect(closureDrawerLedger(closure({ ...base, noted_late_refunds }, { expected: 10000, counted: 10000 }))).toEqual(ledger);
  });
  it('L1: only the opening float contributes', () => {
    expect(closureDrawerLedger(closure(base, { expected: 10000, counted: 10000 }))).toEqual(ledger);
  });

  it('L2: reads each cash term independently of the count', () => {
    expect(closureDrawerLedger(closure(l2, l2Cash))).toEqual({
      floatMinor: 10000, cashSalesMinor: 5000, cashRefundsMinor: 1200, lateCashRefundsMinor: 300,
      paidInMinor: 500, paidOutMinor: 700, expectedMinor: 13300, countedMinor: 13250,
    });
  });

  it('L3: excludes both the voided paid-in and the void itself', () => {
    expect(closureDrawerLedger(closure(l3(500), l3Cash))).toEqual(l3Ledger);
  });

  it('L3b: voided_by alone skips a movement', () => {
    const movements = [{ ...paidIn, id: 'p9', voided_by: 'v9' }, paidOut];
    expect(closureDrawerLedger(closure({ ...base, payment_methods: cashMethods(2000, 0), movements }, l3Cash))).toEqual(l3Ledger);
  });

  it('L3c: a void row alone skips the movement it names, but not another', () => {
    const movements = [
      { ...paidIn, id: 'p1' }, { ...paidIn, id: 'p2' }, { type: 'void', id: 'v1', voids: 'p1', amountMinor: 500 },
    ];
    expect(closureDrawerLedger(closure({ ...base, movements }, { expected: 10500, counted: 10500 })))
      .toEqual({ ...ledger, paidInMinor: 500, expectedMinor: 10500, countedMinor: 10500 });
  });

  it('L4: a void row alone cancels a paid-out', () => {
    const movements = [{ ...paidOut, id: 'o1', voided_by: null }, { type: 'void', voids: 'o1', amountMinor: 700 }];
    expect(closureDrawerLedger(closure({ ...base, movements }, { expected: 10000, counted: 10000 }))).toEqual(ledger);
  });

  it('L5: a card-only late refund and a no-sale do not affect cash', () => {
    const breakdowns = {
      ...base, payment_methods: cashMethods(1000, 0), late_refunds: [{ by_method: { card: 400 } }],
      movements: [{ type: 'no_sale', amountMinor: 0 }],
    };
    expect(closureDrawerLedger(closure(breakdowns, { expected: 11000, counted: 11000 })))
      .toEqual({ ...ledger, cashSalesMinor: 1000, expectedMinor: 11000, countedMinor: 11000 });
  });

  it('L6: card sales and cash rounding are not drawer terms', () => {
    const breakdowns = { ...base, payment_methods: { card: { sales_minor: 900, refunds_minor: 0 } }, cash_rounding_minor: 2 };
    expect(closureDrawerLedger(closure(breakdowns, { expected: 10000, counted: 10000 }))).toEqual(ledger);
  });

  it('L7: rejects a host override that does not match the terms', () => {
    expect(closureDrawerLedger(closure({ ...base, payment_methods: cashMethods(5000, 0) }, { expected: 99999, counted: 99999 }))).toBeNull();
  });

  it('L8: rejects even a one-unit difference in expected cash', () => {
    expect(closureDrawerLedger(closure({ ...base, payment_methods: cashMethods(5000, 0) }, { expected: 15001, counted: 15000 }))).toBeNull();
  });

  const { opening_float: _float, ...withoutFloat } = l2;
  // Each expected cash is the sum with the unreadable term read as 0, so only the read rule, not the guard, gives null.
  it.each([
    ['U1', closure(withoutFloat, { ...l2Cash, expected: 3300 })],
    ['U2', closure({ ...l2, opening_float: { counted_minor: '10000' } }, { ...l2Cash, expected: 3300 })],
    ['U3', closure({ ...l2, payment_methods: cashMethods(5000.5, 1200) }, { ...l2Cash, expected: 8300 })],
    ['U4', closure({ ...l2, payment_methods: { cash: { sales_minor: 5000 } } }, { ...l2Cash, expected: 14500 })],
    ['U5', closure({ ...l2, payment_methods: [] }, { ...l2Cash, expected: 9500 })],
    ['U6', closure({ ...l2, late_refunds: {} }, { ...l2Cash, expected: 13600 })],
    ['U7', closure({ ...l2, late_refunds: [{ by_method: { cash: null, card: 200 } }] }, { ...l2Cash, expected: 13600 })],
    ['U8', closure({ ...l2, movements: [{ ...paidIn, amountMinor: NaN }, paidOut] }, { ...l2Cash, expected: 12800 })],
    ['U9', closure({ ...l2, movements: 'none' }, { ...l2Cash, expected: 13500 })],
    ['U10', closure(l2, { counted: l2Cash.counted })],
    ['U11', closure(l2, { expected: l2Cash.expected })],
  ] as const)('U: an unreadable term gives null (%s)', (_id, input) => {
    expect(closureDrawerLedger(input)).toBeNull();
  });

  it('a voided movement is skipped before its amount is read', () => {
    expect(closureDrawerLedger(closure(l3('x'), l3Cash))).toEqual(l3Ledger);
  });
});
