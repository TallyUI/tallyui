import type { Cashier, Correction, StoreClosure } from '@tallyui/core';
import { describe, expect, it } from 'vitest';
import { recountApproval, recountCounted, recountReason, recountTenders, settledOf } from './recount';

const closure: StoreClosure = {
  id: 'c1', number: 1, registerId: 'r1', sessionId: 's1', reason: '', openedAt: '', closedAt: '', printCount: 0, unsyncedCount: 0,
};
const sale: Correction = {
  id: 1, type: 'late_sale', created_at: '2026-12-01T10:00:00Z', actor: { id: '1', name: 'Ana' }, approver: null, reason: '',
  figures: { expected_delta: { stripe: 500 }, sales_delta: 500 },
};
const withSale = { ...closure, expected: { cash: 10000 }, corrections: [sale] };
const movement: Correction = { ...sale, type: 'late_movement', figures: { cash_delta: -500 } };
const recount: Correction = { ...sale, id: 2, created_at: '2026-12-01T11:00:00Z', type: 'recount', figures: { counted: { cash: 9400 } } };
const withVoucher = { ...closure, expected: { cash: 10000 }, counted: { cash: 10000 },
  corrections: [{ ...recount, figures: { counted: { cash: 10000, voucher: 300 } } }] };

describe('recount drawer figures', () => {
  it('T1: lists cash only once', () => {
    expect(recountTenders({ ...closure, expected: { cash: 10000 }, counted: { cash: 10000 } })).toEqual(['cash']);
  });
  it('T2: lists cash first even if another tender was recorded first', () => {
    expect(recountTenders({ ...closure, expected: { external: 2000, cash: 10000 }, counted: { cash: 9900 } })).toEqual(['cash', 'external']);
  });
  it('T3: includes an expected tender introduced by a late sale', () => {
    expect(recountTenders(withSale)).toEqual(['cash', 'stripe']);
  });
  it('T4: includes a counted tender introduced by a recount', () => {
    expect(recountTenders(withVoucher)).toEqual(['cash', 'voucher']);
  });
  it('T5: lists counted tenders but no settled figures on a blind closure', () => {
    const blind = { ...closure, counted: { cash: 5000, external: 100 } };
    expect(recountTenders(blind)).toEqual(['cash', 'external']);
    expect(settledOf(blind)).toBeNull();
  });
  it('T6: settles late sales without returning or marking totals', () => {
    expect(settledOf({ ...withSale, counted: { cash: 10000 } })).toEqual({ expected: { cash: 10000, stripe: 500 }, counted: { cash: 10000 },
      variance: { cash: 0, stripe: -500 }, touched: new Set(['expected.stripe', 'variance.stripe']) });
  });
  it('T15: settles no figures when counted is withheld', () => {
    expect(settledOf(withSale)).toBeNull();
  });
  it('T16: settles the counted and variance of a recount-only tender', () => {
    const settled = settledOf(withVoucher);
    expect(settled?.counted).toEqual({ cash: 10000, voucher: 300 });
    expect(settled?.variance).toEqual({ cash: 0, voucher: 300 });
  });
  it('T17: preserves the recorded figures without corrections', () => {
    const recorded = { ...closure, expected: { cash: 10000 }, counted: { cash: 9900 }, variance: { cash: -100 } };
    const settled = { expected: { cash: 10000 }, counted: { cash: 9900 }, variance: { cash: -100 }, touched: new Set() };
    expect(settledOf(recorded)).toEqual(settled);
    expect(settledOf({ ...recorded, corrections: [] })).toEqual(settled);
  });
  it('T19: reduces expected cash for a late refund without returning totals', () => {
    const refund: Correction = { ...sale, id: 3, type: 'late_refund', figures: { expected_delta: { cash: -1200 }, refunds_delta: 1200 } };
    const recorded = { ...closure, expected: { cash: 10000 }, counted: { cash: 10000 }, variance: { cash: 0 }, corrections: [refund] };
    expect(settledOf(recorded)).toEqual({ expected: { cash: 8800 }, counted: { cash: 10000 }, variance: { cash: 1200 },
      touched: new Set(['expected.cash', 'variance.cash']) });
  });
  it('T20: leaves withheld variance empty until a correction recomputes it', () => {
    const recorded = { ...closure, expected: { cash: 10000 }, counted: { cash: 9900 } };
    expect(settledOf(recorded)?.variance).toEqual({});
    const settled = settledOf({ ...recorded, corrections: [sale] });
    expect(settled?.expected).toEqual({ cash: 10000, stripe: 500 });
    expect(settled?.counted).toEqual({ cash: 9900 });
    expect(settled?.variance).toEqual({ cash: -100, stripe: -500 });
  });
  it.each([
    ['T7: movement then recount', [movement, recount]],
    ['T8: same recount listed twice', [movement, recount, recount]],
  ] as const)('%s', (_, corrections) => {
    const recorded = { ...closure, expected: { cash: 10000 }, counted: { cash: 9800 }, variance: { cash: -200 } };
    expect(settledOf({ ...recorded, corrections: [...corrections] })).toEqual({ expected: { cash: 9500 }, counted: { cash: 9400 },
      variance: { cash: -100 }, touched: new Set(['expected.cash', 'counted.cash', 'variance.cash']) });
  });
});

describe('recountCounted', () => {
  it('T9: converts each typed amount to minor units', () => {
    expect(recountCounted(['cash', 'external'], { cash: '100.50', external: '20' }, 2)).toEqual({ counted: { cash: 10050, external: 2000 } });
  });
  it.each([
    ['T10: JPY', 0, '1500', '1500.5', 1500],
    ['T11: KWD', 3, '1.234', '1.2345', 1234],
  ] as const)('%s respects the currency digits', (_, digits, valid, invalid, minor) => {
    expect(recountCounted(['cash'], { cash: valid }, digits)).toEqual({ counted: { cash: minor } });
    expect(recountCounted(['cash'], { cash: invalid }, digits)).toEqual({ invalid: ['cash'] });
  });
  it('T12: accepts typed zero, listing empty and missing amounts in tender order', () => {
    expect(recountCounted(['cash', 'external', 'stripe'], { cash: '0', external: '' }, 2)).toEqual({ invalid: ['external', 'stripe'] });
  });
  it.each(['-1', '1,00'])('T13: rejects %s', text => {
    expect(recountCounted(['cash'], { cash: text }, 2)).toEqual({ invalid: ['cash'] });
  });
  it('T14: ignores extra text keys', () => {
    expect(recountCounted(['cash'], { cash: '5', other: 'x' }, 2)).toEqual({ counted: { cash: 500 } });
  });
  it('T18: applies the currency digits to every tender', () => {
    expect(recountCounted(['cash', 'card'], { cash: '1500', card: '20' }, 0)).toEqual({ counted: { cash: 1500, card: 20 } });
    expect(recountCounted(['cash', 'card'], { cash: '1.234', card: '2' }, 3)).toEqual({ counted: { cash: 1234, card: 2000 } });
    expect(recountCounted(['cash', 'card'], { cash: '1.5', card: '2.0001' }, 3)).toEqual({ invalid: ['card'] });
  });
});

describe('recount reason and approval', () => {
  it('R1: requires a reason and returns it trimmed', () => {
    expect(recountReason('  Found a note  ')).toBe('Found a note');
    expect(recountReason('   ')).toBeNull();
  });
  it('R2: checks 500 code points, not UTF-16 units', () => {
    expect(recountReason('é'.repeat(500))).toBe('é'.repeat(500));
    expect(recountReason('é'.repeat(501))).toBeNull();
    expect(recountReason('😀'.repeat(500))).toBe('😀'.repeat(500));
  });
  it.each([null, undefined])('A1: approval starts optional without a cashier (%s)', cashier => {
    expect(recountApproval(cashier, false)).toBe('optional');
    expect(recountApproval(cashier, true)).toBe('required');
  });
  it('A2: hides approval for managers only until the store requires it', () => {
    const manager: Cashier = { id: '1', name: 'Ana', permissions: ['manageClosures'] };
    expect(recountApproval(manager, false)).toBe('hidden');
    expect(recountApproval(manager, true)).toBe('required');
  });
  it('A3: a non-manager must enter credentials', () => {
    expect(recountApproval({ id: '2', name: 'Bo', permissions: ['viewReports'] }, false)).toBe('required');
  });
});
