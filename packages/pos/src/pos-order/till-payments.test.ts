import type { RxDocument } from 'rxdb';
import { expect, it } from 'vitest';
import { paymentLedgerRows, toCheckLedgerRows } from '../register/expected';
import { countedTillPayments, countsAsZTransaction, payBackSessionOf, paymentsToCheck, saleFigures, tillPayments } from './till-payments';
import type { PosOrder, PosOrderPayment } from './types';

it("keeps the till's payments and drops the store's locked legs", () => {
  const cash: PosOrderPayment = { id: 'c', method: 'cash', amountMinor: 500 };
  const card: PosOrderPayment = { id: 'k', method: 'external', amountMinor: 300, reference: 'stripe' };
  const locked: PosOrderPayment = { id: 's', method: 'external', amountMinor: 700, storePaymentId: '901' };
  expect(tillPayments([cash, locked, card])).toEqual([cash, card]);
  expect(tillPayments([locked])).toEqual([]);
});

it.each<[string, Parameters<typeof payBackSessionOf>[0], Parameters<typeof payBackSessionOf>[1], string | undefined, string | undefined]>([
  ['row 1, S2 asked in S2', { soldInSessionIds: ['s2'] }, { sessionId: 's2' }, 's2', 's2'],
  ['row 2, S2 twice asked in S2', { soldInSessionIds: ['s2', 's2'] }, { sessionId: 's2' }, 's2', 's2'],
  ['row 3, S2 then S3 asked in S3', { soldInSessionIds: ['s2'] }, { sessionId: 's3' }, 's3', 's2'],
  ['row 4, S2 then T asked in T', { soldInSessionIds: ['s2'] }, { sessionId: 't' }, 't', 's2'],
  ['rows 5 and 6, S2 then T asked in S2', { soldInSessionIds: ['s2'] }, { sessionId: 't' }, 's2', 't'],
  ['row 7, S2, T and S2 asked in S2', { soldInSessionIds: ['s2', 't'] }, { sessionId: 's2' }, 's2', 't'],
  ['row 8, late after S2 then S3 asked in S3', { soldInSessionIds: ['s2'] }, { sessionId: 's3' }, 's3', 's2'],
  ['row 8, S2 then late after T asked in S2', { soldInSessionIds: ['s2'] }, { lateSessionId: 't' }, 's2', 't'],
  ['row 9, a session of its own', { sessionId: 's1', soldInSessionIds: ['s2'] }, { sessionId: 't' }, 's1', 's1'],
  ['row 10, no list', {}, { sessionId: 's2' }, 's3', 's2'],
  ['row 10, an empty list', { soldInSessionIds: [] }, { sessionId: 's2' }, 's3', 's2'],
  ['row 10, no list on a late sale', {}, { lateSessionId: 's2' }, 's2', undefined],
  ['no session open', { soldInSessionIds: ['s2'] }, { sessionId: 's2' }, undefined, 's2'],
])('PW91: %s', (_, payment, order, open, expected) => {
  expect(payBackSessionOf(payment, order, open)).toBe(expected);
});

const first: PosOrderPayment = { id: 'a', method: 'external', amountMinor: 400 };
const second: PosOrderPayment = { id: 'b', method: 'external', amountMinor: 600 };
const failed = { code: 'payment_capture_failed', clientPaymentId: second.id, paymentIntentId: 'pi_1', holdReleased: true };
const uncertain = { code: 'payment_capture_uncertain', clientPaymentId: second.id, paymentIntentId: 'pi_2' };
const applied = { sessionId: 's1', syncStatus: 'applied', payments: [first, second] };
const adminRejectedOrder = { ...applied, syncStatus: 'rejected',
  error: { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } } };

it('AR1: an admin-rejected sale has no till payments, cards to check or Z transaction', () => {
  const order = { ...adminRejectedOrder, warnings: [uncertain] };
  expect(countedTillPayments(order)).toEqual([]);
  expect(paymentsToCheck(order)).toEqual([]);
  expect(countsAsZTransaction(order)).toBe(false);
});

it('AR2: a sale rejected with another platform code still counts', () => {
  const order = { ...adminRejectedOrder, error: { ...adminRejectedOrder.error, data: { platformCode: 'OTHER' } } };
  expect(countedTillPayments(order)).toEqual([first, second]);
  expect(countsAsZTransaction(order)).toBe(true);
});

it('AR3: an admin-rejected sale has no payment ledger rows', () => {
  expect(paymentLedgerRows([adminRejectedOrder])).toEqual([]);
});

it('ZT1: counts an applied sale with no warnings', () => {
  expect(countsAsZTransaction(applied)).toBe(true);
});

it.each([failed, uncertain])('ZT2: excludes a sale with $code on a till leg', (warning) => {
  expect(countsAsZTransaction({ ...applied, warnings: [warning] })).toBe(false);
});

it('ZT3: counts a sale with a warning on a locked store leg', () => {
  expect(countsAsZTransaction({ ...applied, payments: [first, { ...second, storePaymentId: '901' }], warnings: [uncertain] })).toBe(true);
});

it('ZT4: counts a sale with an unmatched warning', () => {
  expect(countsAsZTransaction({ ...applied, warnings: [{ ...failed, clientPaymentId: 'missing' }] })).toBe(true);
});

it('ZT5: counts a pending sale despite a warning', () => {
  expect(countsAsZTransaction({ ...applied, syncStatus: 'pending', warnings: [failed] })).toBe(true);
});

it('ZT6: excludes a sale settled away on the store', () => {
  expect(countsAsZTransaction({ ...applied, storeSettlement: { kind: 'cancel', state: 'done' } as const })).toBe(false);
});

it('ZT7: counts a sale whose capture warning is malformed', () => {
  const { holdReleased: _held, ...malformed } = failed;
  expect(countsAsZTransaction({ ...applied, warnings: [malformed] })).toBe(true);
  expect(countedTillPayments({ ...applied, warnings: [malformed] })).toEqual([first, second]);
});

it('an applied capture warning leaves its leg out', () => {
  const order = { ...applied, warnings: [failed] };
  expect(countedTillPayments(order)).toEqual([first]);
  expect(paymentLedgerRows([order])).toEqual([{ session_id: 's1', kind: 'other', method_id: 'external', status: 'captured', amountMinor: 400 }]);
  expect(toCheckLedgerRows([order])).toEqual([]);

  const unmatched = { ...applied, warnings: [{ ...uncertain, clientPaymentId: 'missing' }] };
  expect(countedTillPayments(unmatched)).toEqual([first, second]);
  expect(toCheckLedgerRows([unmatched])).toEqual([]);

  const locked = { ...applied, payments: [first, { ...second, storePaymentId: '901' }], warnings: [uncertain] };
  expect(countedTillPayments(locked)).toEqual([first]);
  expect(toCheckLedgerRows([locked])).toEqual([]);
});

it('a capture warning counts only on an applied order', () => {
  for (const order of [
    { ...applied, syncStatus: 'pending', warnings: [failed, uncertain] },
    { ...applied, syncStatus: 'rejected', warnings: [failed, uncertain] },
    { ...applied, warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: second.id }] },
  ]) {
    expect(countedTillPayments(order)).toEqual([first, second]);
    expect(toCheckLedgerRows([order])).toEqual([]);
  }
});

it('both warnings on one leg', () => {
  const order = { ...applied, warnings: [failed, uncertain] };
  expect(countedTillPayments(order)).toEqual([first]);
  expect(paymentsToCheck(order)).toEqual([second]);
  expect(toCheckLedgerRows([order])).toEqual([{ session_id: 's1', kind: 'other', method_id: 'external', status: 'capture_uncertain', amountMinor: 600 }]);
});

it('a settled-away order has no payment to check', () => {
  const order = { ...applied, warnings: [uncertain], storeSettlement: { kind: 'cancel', state: 'done' } as const };
  expect(countedTillPayments(order)).toEqual([]);
  expect(toCheckLedgerRows([order])).toEqual([]);
});

const cashLeg: PosOrderPayment = { id: 'cash', method: 'cash', amountMinor: 100 };
const firstFailed = { ...failed, clientPaymentId: first.id };
const failedSale = { ...applied, payments: [first], warnings: [firstFailed] };
const paidBack = { ...first, amountMinor: 0, paidBackMinor: first.amountMinor };

it('F1: counts applied cash', () => {
  expect(saleFigures({ ...applied, payments: [cashLeg] })).toEqual({
    counts: true, taken: [cashLeg], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F2: a failed card counts only as failed money', () => {
  expect(saleFigures(failedSale)).toEqual({ counts: false, taken: [], toCheckMinor: 0, failedMinor: 400 });
});

it('F3: an uncertain card counts only as money to check', () => {
  const order = { ...applied, payments: [{ ...second, amountMinor: 800 }], warnings: [uncertain] };
  expect(saleFigures(order)).toEqual({ counts: false, taken: [], toCheckMinor: 800, failedMinor: 0 });
});

it('F4: keeps cash beside a failed card', () => {
  const cash = { ...cashLeg, amountMinor: 1600 };
  const order = { ...applied, payments: [cash, { ...second, amountMinor: 3200 }], warnings: [failed] };
  expect(saleFigures(order)).toEqual({ counts: false, taken: [cash], toCheckMinor: 0, failedMinor: 3200 });
});

it('F5: separates a failed card, an uncertain card and cash', () => {
  const cash = { ...cashLeg, amountMinor: 200 };
  const payments = [{ ...first, amountMinor: 500 }, { ...second, amountMinor: 300 }, cash];
  expect(saleFigures({ ...applied, payments, warnings: [firstFailed, uncertain] })).toEqual({
    counts: false, taken: [cash], toCheckMinor: 300, failedMinor: 500,
  });
});

it('F6: ignores the same failure while pending', () => {
  expect(saleFigures({ ...failedSale, syncStatus: 'pending' })).toEqual({
    counts: true, taken: [first], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F7: excludes admin rejections, completed cancellations and reversals, and paid-back discards', () => {
  const warnings = [firstFailed, uncertain];
  for (const order of [
    adminRejectedOrder,
    { ...applied, storeSettlement: { kind: 'cancel', state: 'done' } as const },
    { ...applied, storeSettlement: { kind: 'reverse', state: 'done' } as const },
    { ...applied, syncStatus: 'rejected', payments: [paidBack, { ...second, amountMinor: 0, paidBackMinor: 600 }] },
  ]) {
    expect(saleFigures({ ...order, warnings })).toEqual({ counts: false, taken: [], toCheckMinor: 0, failedMinor: 0 });
  }
});

it('F8: counts a refusal by the store for another reason', () => {
  const order = { ...applied, syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'Refused' } };
  expect(saleFigures(order)).toEqual({ counts: true, taken: [first, second], toCheckMinor: 0, failedMinor: 0 });
});

it('F9: takes both a pay-page card and till cash', () => {
  const page = { ...first, orderPayAttemptId: 'attempt', storePaymentId: '901' };
  expect(saleFigures({ ...applied, payments: [page, cashLeg] })).toEqual({
    counts: true, taken: [page, cashLeg], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F10: leaves earlier store money out of till takings', () => {
  const order = { ...applied, payments: [{ ...second, storePaymentId: '901' }, first] };
  expect(saleFigures(order)).toEqual({ counts: true, taken: [first], toCheckMinor: 0, failedMinor: 0 });
});

it('F11: leaves out a fully paid-back leg beside cash', () => {
  expect(saleFigures({ ...applied, payments: [paidBack, cashLeg] })).toEqual({
    counts: true, taken: [cashLeg], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F12: counts a reversal under way but leaves out its completed leg', () => {
  const legs = [{ paymentId: first.id, commandId: 'reverse', done: true }];
  const order = { ...applied, storeSettlement: { kind: 'reverse', state: 'sending', legs } as const };
  expect(saleFigures(order)).toEqual({ counts: true, taken: [second], toCheckMinor: 0, failedMinor: 0 });
});

it('F13: a card with both warnings counts once as failed', () => {
  const order = { ...applied, payments: [second], warnings: [failed, uncertain] };
  expect(saleFigures(order)).toEqual({ counts: false, taken: [], toCheckMinor: 0, failedMinor: 600 });
});

it('F14: ignores unmatched and malformed warnings', () => {
  for (const warning of [{ ...failed, clientPaymentId: 'missing' }, { ...failed, holdReleased: 'yes' }]) {
    expect(saleFigures({ ...applied, warnings: [warning] })).toEqual({
      counts: true, taken: [first, second], toCheckMinor: 0, failedMinor: 0,
    });
  }
});

it('F15: leaves the order intact and returns its own payment objects', () => {
  const order = structuredClone({ ...applied, payments: [cashLeg, first, second], warnings: [failed] });
  const before = structuredClone(order);
  const [cash, card] = order.payments;
  const { taken } = saleFigures(order);
  expect(order).toEqual(before);
  expect(taken).toHaveLength(2);
  expect(taken[0]).toBe(cash);
  expect(taken[1]).toBe(card);
});

it('F16: a pay-page payment named by a failed warning is in none of the figures, and the sale still counts', () => {
  const page = { ...first, orderPayAttemptId: 'attempt', storePaymentId: '901' };
  expect(saleFigures({ ...applied, payments: [page], warnings: [firstFailed] })).toEqual({
    counts: true, taken: [], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F17: earlier store money named by a failed warning is in none of the figures, and the sale still counts', () => {
  const earlier = { ...first, storePaymentId: '901' };
  expect(saleFigures({ ...applied, payments: [earlier, cashLeg], warnings: [firstFailed] })).toEqual({
    counts: true, taken: [cashLeg], toCheckMinor: 0, failedMinor: 0,
  });
});

it('F18: reads a reversal under way from stored order JSON just like a plain order', () => {
  const at = '2026-01-01T00:00:00Z';
  const order: PosOrder = {
    id: 'sale', commandId: 'create', createdAt: at, updatedAt: at, syncStatus: 'rejected',
    currency: 'EUR', pricesIncludeTax: false, customer: null, payments: [first, second],
    lines: [{
      id: 'line', productId: 'shirt', name: 'Shirt', sku: 'S', quantity: 1,
      unitPriceMinor: 1000, discountMinor: 0, netMinor: 1000, taxLines: [],
    }],
    subtotalMinor: 1000, discountMinor: 0, taxMinor: 0, totalMinor: 1000,
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    storeSettlement: {
      kind: 'reverse', state: 'sending', attemptId: 'reverse', at,
      legs: [
        { paymentId: first.id, commandId: 'void-a', done: true },
        { paymentId: second.id, commandId: 'void-b' },
      ],
    },
  };
  const json: ReturnType<RxDocument<PosOrder>['toJSON']> = order;
  expect(saleFigures(json)).toEqual(saleFigures(order));
  expect(countedTillPayments(json)).toEqual(countedTillPayments(order));
  expect(countsAsZTransaction(json)).toBe(countsAsZTransaction(order));
});
