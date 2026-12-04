import { expect, it } from 'vitest';
import { paymentLedgerRows, toCheckLedgerRows } from '../register/expected';
import { countedTillPayments, countsAsZTransaction, paymentsToCheck, tillPayments } from './till-payments';
import type { PosOrderPayment } from './types';

it("keeps the till's payments and drops the store's locked legs", () => {
  const cash: PosOrderPayment = { id: 'c', method: 'cash', amountMinor: 500 };
  const card: PosOrderPayment = { id: 'k', method: 'external', amountMinor: 300, reference: 'stripe' };
  const locked: PosOrderPayment = { id: 's', method: 'external', amountMinor: 700, storePaymentId: '901' };
  expect(tillPayments([cash, locked, card])).toEqual([cash, card]);
  expect(tillPayments([locked])).toEqual([]);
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
