import { describe, it, expect } from 'vitest';
import { paymentMethodOf, type PaymentRounding } from '@tallyui/core';
import type { CashRoundingPart } from '../order/types';
import { cashVoidRefusal, nearestPayableCash, rederiveParts, remainderEntriesMinor, roundToIncrement, roundedPickTarget, roundedDue, roundedRemainder, settlesAtRoundedDue, tenderRounding, writeOffLeg } from './cash-rounding';

describe('rederiveParts (ADR-094 item 8)', () => {
  const nearest = { incrementMinor: 5, mode: 'nearest' } as const;
  const pick: CashRoundingPart = { paymentId: 'p', kind: 'pick', minor: 2, dependsOn: [] };
  const writeOff: CashRoundingPart = { paymentId: 'c2', kind: 'writeOff', minor: -2, dependsOn: ['c1', 'c2'], rule: nearest };
  const settle: CashRoundingPart = { paymentId: 'x', kind: 'settle', minor: -2, dependsOn: ['c1'], rule: nearest };
  const carried = { ...settle, dependsOn: ['p', 'c'] };
  const plusTwo = { ...settle, dependsOn: ['c'], minor: 2 };
  const pickWriteOff = { ...writeOff, paymentId: 'p', dependsOn: ['p', 'c'] };
  const unknown: CashRoundingPart = { paymentId: 'c2', kind: 'unknown', minor: -2, dependsOn: [] };

  function run(goodsMinor: number, legs: Record<string, number>, stoppedLegId: string, parts: CashRoundingPart[]) {
    const payments = Object.entries(legs).map(([id, amountMinor]) => ({ id, amountMinor, ...(id === stoppedLegId ? { status: 'voided' as const } : {}) }));
    return rederiveParts({ goodsMinor, payments, stoppedLegId, parts });
  }

  it('1: drops the write-off when the remaining balance no longer rounds to zero', () => {
    expect(run(1004, { c1: 502, c2: 500 }, 'c1', [writeOff])).toEqual([]);
  });
  it('2: drops the settle when its amount is no longer the rounded remainder', () => {
    expect(run(1004, { c1: 502, x: 500 }, 'c1', [settle])).toEqual([]);
  });
  it('16: carries the pick into the new settle amount', () => {
    expect(run(666, { p: 335, c: 1, x: 330 }, 'c', [pick, carried])).toEqual([pick, { ...carried, minor: -3 }]);
  });
  it('17: reduces a positive settle by the voided cent', () => {
    expect(run(1004, { c: 1, x: 1005 }, 'c', [plusTwo])).toEqual([{ ...plusTwo, minor: 1 }]);
  });
  it.each([['4', 332, -1], ['4b', 331, -2]] as const)('%s: drops only the write-off on the pick leg', (_row, card, minor) => {
    expect(run(666, { p: 335, c: card }, 'c', [pick, { ...pickWriteOff, minor }])).toEqual([pick]);
  });
  it('5: a remainder of three no longer rounds to zero', () => {
    expect(run(24, { c1: 1, c2: 21 }, 'c1', [writeOff])).toEqual([]);
  });
  it('6: a remainder of five rounds down to five', () => {
    expect(run(24, { c1: 1, c2: 19 }, 'c1', [{ ...writeOff, minor: -4, rule: { incrementMinor: 5, mode: 'down' } }])).toEqual([]);
  });
  it.each([5, 10])('W: grows the write-off at increment %i', incrementMinor => {
    const part = { ...writeOff, paymentId: 'x', minor: -1, dependsOn: ['x', 'c1', 'c2'], rule: { ...nearest, incrementMinor } };
    expect(run(1003, { x: 1000, c1: 1, c2: 1 }, 'c2', [part])).toEqual([{ ...part, minor: -2 }]);
  });
  it('10: leaves the stopped leg’s own part in place', () => {
    expect(run(1004, { c1: 502, c2: 500 }, 'c2', [writeOff])).toEqual([writeOff]);
  });
  it('U: keeps unknown parts', () => {
    expect(run(1004, { c1: 502, c2: 500 }, 'c1', [unknown])).toEqual([unknown]);
  });
  it('P: leaves the pick alone', () => {
    expect(run(666, { c: 100, p: 335 }, 'c', [pick])).toEqual([pick]);
  });
  it('S: runs the earlier leg’s write-off before the settle, even when it was appended later', () => {
    expect(run(1004, { c1: 502, c2: 500, x: 505 }, 'c1', [settle, writeOff])).toEqual([{ ...settle, minor: 1 }]);
  });
  it('uses part order within a leg and drops a settle that becomes zero', () => {
    const first = { ...pick, minor: 1, paymentId: 'x' };
    expect(run(1004, { c: 1, x: 1005 }, 'c', [first, plusTwo, { ...plusTwo, minor: -1 }])).toEqual([first, { ...plusTwo, minor: 1 }, { ...plusTwo, minor: -1 }]);
    expect(run(1004, { c: 1, x: 1005 }, 'c', [first, plusTwo])).toEqual([first]);
  });
  it('keeps parts without a rule or without a dependency on the stopped leg', () => {
    const parts = [{ ...writeOff, rule: undefined }, { ...writeOff, dependsOn: ['c2'] }];
    expect(run(1004, { c1: 502, c2: 500 }, 'c1', parts)).toEqual(parts);
  });
});

describe('nearestPayableCash', () => {
  it.each([
    [501, 5, { belowMinor: 500, aboveMinor: 505 }],
    [500, 5, null],
    [3, 5, { belowMinor: 0, aboveMinor: 5 }],
    [501, 1, null],
    [501, 2.5, null],
  ] as const)('%s at increment %s', (amountMinor, incrementMinor, expected) => {
    expect(nearestPayableCash(amountMinor, incrementMinor)).toEqual(expected);
  });
});

describe('cashVoidRefusal', () => {
  const order = { payments: [{ id: 'a', method: 'external' }, { id: 'b', method: 'cash' }], cashRoundings: [{ paymentId: 'a', minor: -6 }] };
  const netted = (kind: 'pick' | 'unknown' | 'settle' | 'writeOff') => [
    { paymentId: 'b', kind, minor: 3 }, { paymentId: 'b', kind: 'writeOff' as const, minor: -3 },
  ];
  it.each(['pick', 'unknown', 'settle', 'writeOff'] as const)('checks a later %s part even when its entry nets to zero', kind => {
    expect(cashVoidRefusal(order, 'a', netted(kind))).toBe(kind === 'pick' || kind === 'unknown' ? 'later_cash_rounding' : undefined);
  });
  it('does not refuse without parts, without an earlier entry, or for a later card or voided cash', () => {
    expect(cashVoidRefusal(order, 'a')).toBeUndefined();
    expect(cashVoidRefusal({ payments: order.payments }, 'a', netted('pick'))).toBeUndefined();
    for (const later of [{ method: 'external' }, { method: 'cash', status: 'voided' as const }]) {
      expect(cashVoidRefusal({ ...order, payments: [order.payments[0], { id: 'b', ...later }] }, 'a', netted('pick'))).toBeUndefined();
    }
  });
  it('a leg with no entry is not refused', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash', status: 'captured' }] }, 'a')).toBeUndefined();
  });
  it('a later captured leg with an entry refuses the void', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }, { id: 'b', method: 'cash', status: 'captured' }], cashRoundings: [{ paymentId: 'a', minor: -2 }, { paymentId: 'b', minor: 4 }] }, 'a')).toBe('later_cash_rounding');
  });
  it('a later voided leg with an entry does not refuse the void', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }, { id: 'b', method: 'cash', status: 'voided' }], cashRoundings: [{ paymentId: 'a', minor: -2 }, { paymentId: 'b', minor: 4 }] }, 'a')).toBeUndefined();
  });
  it('a later leg with a zero entry does not refuse the void', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }, { id: 'b', method: 'cash', status: 'captured' }], cashRoundings: [{ paymentId: 'a', minor: -2 }, { paymentId: 'b', minor: 0 }] }, 'a')).toBeUndefined();
  });
  it('an entry only on an earlier leg does not refuse the later void', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }, { id: 'b', method: 'cash', status: 'captured' }], cashRoundings: [{ paymentId: 'a', minor: -2 }] }, 'b')).toBeUndefined();
  });
  it('an unknown payment id is not refused', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }], cashRoundings: [{ paymentId: 'a', minor: -2 }] }, 'unknown')).toBeUndefined();
  });
  it('the last of one to four captured entry-carrying legs is never refused', () => {
    for (let count = 1; count <= 4; count++) {
      const payments = Array.from({ length: count }, (_, i) => ({ id: String(i), method: 'cash', status: 'captured' as const }));
      expect(cashVoidRefusal({ payments, cashRoundings: payments.map((leg) => ({ paymentId: leg.id, minor: 1 })) }, String(count - 1))).toBeUndefined();
    }
  });
  it('a later card leg with an entry does not refuse the void', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash' }, { id: 'b', method: 'external', status: 'captured' }], cashRoundings: [{ paymentId: 'a', minor: -2 }, { paymentId: 'b', minor: -3 }] }, 'a')).toBeUndefined();
  });
  it('a later cash leg refuses even when a card leg sits between', () => {
    expect(cashVoidRefusal({ payments: [{ id: 'a', method: 'cash', status: 'captured' }, { id: 'c', method: 'external', status: 'captured' }, { id: 'b', method: 'cash', status: 'captured' }], cashRoundings: [{ paymentId: 'a', minor: -2 }, { paymentId: 'c', minor: -1 }, { paymentId: 'b', minor: 4 }] }, 'a')).toBe('later_cash_rounding');
  });
});

const cash = (rounding: PaymentRounding) => ({
  ...paymentMethodOf('cash'),
  defaults: { ...paymentMethodOf('cash').defaults, rounding },
});

describe('roundToIncrement', () => {
  it.each([
    // minor, increment, nearest, up, down
    [1002, 5, 1000, 1005, 1000],
    [1003, 5, 1005, 1005, 1000],
    [1025, 10, 1030, 1030, 1020], // half-up: the midpoint goes up
    [1024, 10, 1020, 1030, 1020],
    [1000, 5, 1000, 1000, 1000],
    [2, 5, 0, 5, 0],
  ])('%i to %i: nearest %i, up %i, down %i', (minor, increment, nearest, up, down) => {
    expect(roundToIncrement(minor, increment, 'nearest')).toBe(nearest);
    expect(roundToIncrement(minor, increment, 'up')).toBe(up);
    expect(roundToIncrement(minor, increment, 'down')).toBe(down);
  });

  it('rounds nothing for an increment of one minor unit, zero, or a non-integer', () => {
    expect(roundToIncrement(1003, 1, 'up')).toBe(1003);
    expect(roundToIncrement(1003, 0, 'nearest')).toBe(1003);
    expect(roundToIncrement(1003, 2.5, 'nearest')).toBe(1003);
  });
});

describe('roundedDue', () => {
  it('rounds the unrounded remainder after a void, accounting for live entries', () => {
    expect(roundedDue(501, cash({ incrementMinor: 5, mode: 'nearest' }), -2)).toStrictEqual({ dueMinor: 505, roundingMinor: 4 });
  });

  it('clamps a nonpositive unrounded remainder and leaves a zero balance unchanged', () => {
    expect(roundedDue(1, cash({ incrementMinor: 5, mode: 'up' }), 3)).toStrictEqual({ dueMinor: 0, roundingMinor: -1 });
    expect(roundedDue(0, cash({ incrementMinor: 5, mode: 'up' }), -2)).toStrictEqual({ dueMinor: 0, roundingMinor: 0 });
  });

  it('does not round a non-cash method (#1277)', () => {
    const card = paymentMethodOf('external');
    card.defaults.rounding = { incrementMinor: 5, mode: 'nearest' };
    expect(roundedDue(1002, card)).toEqual({ dueMinor: 1002, roundingMinor: 0 });
  });

  it('is the identity without a method or rounding', () => {
    expect(roundedDue(1003, null)).toEqual({ dueMinor: 1003, roundingMinor: 0 });
    expect(roundedDue(1003, paymentMethodOf('cash'))).toEqual({ dueMinor: 1003, roundingMinor: 0 });
  });

  it('reports the signed difference in integer minor units', () => {
    const method = cash({ incrementMinor: 5, mode: 'nearest' });
    expect(roundedDue(1003, method)).toEqual({ dueMinor: 1005, roundingMinor: 2 });
    expect(roundedDue(1002, method)).toEqual({ dueMinor: 1000, roundingMinor: -2 });
    expect(roundedDue(1002, cash({ incrementMinor: 1, mode: 'up' }))).toEqual({
      dueMinor: 1002,
      roundingMinor: 0,
    });
  });

  it('rounds a currency with no decimals (HUF to the 5)', () => {
    expect(roundedDue(1233, cash({ incrementMinor: 5, mode: 'nearest' }))).toEqual({
      dueMinor: 1235,
      roundingMinor: 2,
    });
    expect(roundedDue(1232, cash({ incrementMinor: 5, mode: 'down' }))).toEqual({
      dueMinor: 1230,
      roundingMinor: -2,
    });
  });

  it('does not round a device capture method', () => {
    const method = cash({ incrementMinor: 5, mode: 'nearest' });
    expect(roundedDue(1003, { ...method, capture: { ...method.capture, mode: 'device' } })).toEqual({
      dueMinor: 1003,
      roundingMinor: 0,
    });
  });
});

describe('settlesAtRoundedDue', () => {
  it.each([
    // amount, tendered, balance, due, settles
    [1003, 1005, 1003, 1005, true],
    [1003, 1003, 1003, 1005, false],
    [1000, 1000, 1002, 1000, true],
    [1001, 2000, 1002, 1000, true],
    [500, 2000, 1003, 1005, false],
  ])('amount %i, tendered %i on %i due %i: %s', (amountMinor, tenderedMinor, balanceMinor, dueMinor, settles) => {
    expect(settlesAtRoundedDue({ amountMinor, tenderedMinor, balanceMinor, dueMinor })).toBe(settles);
  });
});

describe('tenderRounding', () => {
  it('prefills and applies the sale\'s single rounding after a void', () => {
    expect(tenderRounding({ entryMinor: 501, entryDirty: false }, 501, cash({ incrementMinor: 5, mode: 'nearest' }), -2)).toStrictEqual({
      roundedDueMinor: 505, roundingMinor: 4, entryMinor: 505, appliedMinor: 505,
    });
  });

  it('keeps an untouched prefill at the exact due for a non-cash method (#1277)', () => {
    const card = paymentMethodOf('external');
    card.defaults.rounding = { incrementMinor: 5, mode: 'nearest' };
    expect(tenderRounding({ entryMinor: 1002, entryDirty: false }, 1002, card)).toEqual({
      roundedDueMinor: 1002,
      roundingMinor: 0,
      entryMinor: 1002,
      appliedMinor: 1002,
    });
  });

  it.each([
    ['untouched prefill rounds up', 1003, false, 1003, 1005, 2, 1005, 1005],
    ['untouched prefill rounds down', 1002, false, 1002, 1000, -2, 1000, 1000],
    ['exact unrounded entry', 1003, true, 1003, 1005, 0, 1003, 1003],
    ['notes over the due', 2000, true, 1003, 1005, 2, 2000, 1005],
    ['partial entry', 500, true, 1003, 1005, 0, 500, 500],
    ['balance under half the increment', 2, false, 2, 0, -2, 0, 0],
  ] as const)('%s', (_name, entryMinor, entryDirty, balanceMinor, due, rounding, entry, applied) => {
    expect(tenderRounding({ entryMinor, entryDirty }, balanceMinor, cash({ incrementMinor: 5, mode: 'nearest' }))).toEqual({
      roundedDueMinor: due,
      roundingMinor: rounding,
      entryMinor: entry,
      appliedMinor: applied,
    });
  });

  it.each([
    ['between the due and the balance', 101, 102, 100, -2, 101, 100, 100],
    ['below the due', 99, 102, 100, 0, 99, 99, 99],
    ['at the due', 100, 102, 100, -2, 100, 100, 100],
    ['of a rest that rounds up', 102, 103, 105, 0, 102, 102, 102],
    ['of a rest that rounds to 0', 1, 2, 0, -2, 1, 0, 0],
  ] as const)('a share %s', (_name, entryMinor, balanceMinor, due, rounding, typedEntry, shareEntry, applied) => {
    const method = cash({ incrementMinor: 5, mode: 'nearest' });
    const figures = { roundedDueMinor: due, roundingMinor: rounding, appliedMinor: applied };
    expect(tenderRounding({ entryMinor, entryDirty: true }, balanceMinor, method)).toEqual({ ...figures, entryMinor: typedEntry });
    expect(tenderRounding({ entryMinor, entryDirty: true, share: true }, balanceMinor, method)).toEqual({ ...figures, entryMinor: shareEntry });
  });

  it('keeps an untouched prefill when the method has no rounding', () => {
    expect(tenderRounding({ entryMinor: 1003, entryDirty: false }, 1003, paymentMethodOf('cash'))).toEqual({
      roundedDueMinor: 1003,
      roundingMinor: 0,
      entryMinor: 1003,
      appliedMinor: 1003,
    });
  });
});

describe('roundedRemainder', () => {
  it('keeps cash payable and the sale rounding bounded across live entries', () => {
    for (const mode of ['nearest', 'up', 'down'] as const) {
      for (let unrounded = -6; unrounded <= 30; unrounded++) {
        for (let entries = -4; entries <= 4; entries++) {
          const balance = unrounded + entries;
          if (balance <= 0) continue;
          const due = roundedRemainder(balance, entries, { incrementMinor: 5, mode });
          expect(due % 5).toBe(0);
          if (unrounded <= 0) {
            expect(due).toBe(0);
          } else {
            expect(due).toBe(roundToIncrement(unrounded, 5, mode));
            if (mode === 'nearest') {
              expect(Math.abs(due - unrounded)).toBeLessThanOrEqual(2);
            } else if (mode === 'up') {
              expect(due - unrounded).toBeGreaterThanOrEqual(0);
              expect(due - unrounded).toBeLessThan(5);
            } else {
              expect(due - unrounded).toBeGreaterThan(-5);
              expect(due - unrounded).toBeLessThanOrEqual(0);
            }
          }
        }
      }
    }
  });
});

describe('writeOffLeg (ADR-094 item 1, #1365)', () => {
  it('P1: card 10, then a cash pick (units) 40: the write-off goes on the cash pick, the last cash leg', () => {
    expect(writeOffLeg({ payments: [{ id: 'card', method: 'external', amountMinor: 10 }, { id: 'pick', method: 'cash', amountMinor: 40, units: { l1: 1 } }] })?.id).toBe('pick');
  });
  it('P2: plain cash 10, then a card pick (units) 40: the plain cash leg, the last cash leg', () => {
    expect(writeOffLeg({ payments: [{ id: 'cash', method: 'cash', amountMinor: 10 }, { id: 'cardPick', method: 'external', amountMinor: 40, units: { l1: 1 } }] })?.id).toBe('cash');
  });
  it('P3: two cash picks: the last cash leg, pick B', () => {
    expect(writeOffLeg({ payments: [{ id: 'a', method: 'cash', units: { l1: 1 } }, { id: 'b', method: 'cash', units: { l2: 1 } }] })?.id).toBe('b');
  });
  it('P4: a voided card 10, then a cash pick 40: the voided card does not count, so the cash pick', () => {
    expect(writeOffLeg({ payments: [{ id: 'card', method: 'external', status: 'voided' }, { id: 'pick', method: 'cash', units: { l1: 1 } }] })?.id).toBe('pick');
  });
  it('P5: remainderEntriesMinor counts every live entry, a cash pick\'s included (the carry rule)', () => {
    const payments: { id: string; method: string; units?: Record<string, number> }[] = [{ id: 'cashPick', method: 'cash', units: { l1: 1 } }, { id: 'cardPick', method: 'external', units: { l2: 1 } }, { id: 'cash', method: 'cash' }];
    expect(remainderEntriesMinor({ payments, cashRoundings: [{ paymentId: 'cashPick', minor: 2 }, { paymentId: 'cardPick', minor: -3 }, { paymentId: 'cash', minor: 1 }] })).toBe(0);
  });
  it('P6: with no leg counting toward paid there is no write-off leg', () => {
    expect(writeOffLeg({ payments: [] })).toBeUndefined();
    expect(writeOffLeg({ payments: [{ id: 'card', method: 'external', status: 'voided' }, { id: 'p', method: 'cash', status: 'pending' }] })).toBeUndefined();
  });
  it('P7: with no counting cash leg the write-off falls back to the last counting leg', () => {
    expect(writeOffLeg({ payments: [{ id: 'cash', method: 'cash', status: 'voided' }, { id: 'a', method: 'external' }, { id: 'b', method: 'external' }] })?.id).toBe('b');
  });
});

describe('roundedPickTarget (ADR-094 item 7, the carry rule)', () => {
  const five: PaymentRounding = { incrementMinor: 5, mode: 'nearest' };
  it.each([
    [333, 0, five, 335], [333, 2, five, 330], [333, -3, five, 335], [101, 4, { incrementMinor: 5, mode: 'up' } as PaymentRounding, 100],
    [333, 2, { incrementMinor: 5, mode: 'down' } as PaymentRounding, 330], [333, -2, { incrementMinor: 5, mode: 'down' } as PaymentRounding, 335],
    [2, 2, five, 0], [1, 4, five, 0], [333, 2, null, 333],
  ])('goods %i less entries %i, rule %j: %i', (target, entries, rule, expected) => {
    expect(roundedPickTarget(target, rule, entries)).toBe(expected);
  });
  it('a two-argument call is the 5.0.0 per-pick rounding', () => {
    expect(roundedPickTarget(333, { incrementMinor: 5, mode: 'nearest' })).toBe(335);
    expect(roundedPickTarget(333, null)).toBe(333);
  });
});
