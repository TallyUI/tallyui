// @vitest-environment node
import { defaultPaymentMethods, paymentMethodOf } from '@tallyui/core';
import { expect, it } from 'vitest';
import type { Order, Payment } from '../order/types';
import { discardedWithPayBack, markPayBackCuts, newPaymentFirst, payBackOwedMinor, payBackPlan, planDiscardPayBack, planPayBack, type PayBackCut } from './pay-back';

const cash = { id: 'C1', method: 'cash', amountMinor: 100 };
const cash2 = { ...cash, id: 'C2' };
const external = { id: 'E1', method: 'external', amountMinor: 100 };
const external2 = { ...external, id: 'E2' };
const server = { ...external, id: 'S1', captureMode: 'server' };
const methods = defaultPaymentMethods();
const returned = (paymentId: string, minor: number): PayBackCut => ({ paymentId, minor, kind: 'cash_returned' });
const owed = (paymentId: string, minor: number): PayBackCut => ({ paymentId, minor, kind: 'terminal_refund_owed' });

it.each<[string, Payment[], PayBackCut[]]>([
  ['cash only', [cash], [returned('C1', 100)]],
  ['mixed, in given order', [external, cash], [owed('E1', 100), returned('C1', 100)]],
  ['only counting till legs with money', [{ ...cash2, locked: true }, { ...external, amountMinor: 0 },
    { ...server, status: 'pending' }, { ...external2, storePaymentId: 'store' }, cash], [returned('C1', 100)]],
])('discard: %s', (_name, payments, cuts) => {
  expect(planDiscardPayBack(payments, methods)).toStrictEqual({ cuts });
});

it('discard: a full card refund needs no partial refund capability', () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'manual', partial: false };
  expect(planDiscardPayBack([external], [method])).toStrictEqual({ cuts: [owed('E1', 100)] });
});

it('discard: the first blocked leg refuses the whole plan with its id', () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'none', partial: true };
  expect(planDiscardPayBack([cash, external, server], [method])).toStrictEqual({ refusal: 'leg_not_refundable', paymentId: 'E1' });
  expect(planDiscardPayBack([cash, external], [])).toStrictEqual({ refusal: 'leg_not_refundable', paymentId: 'E1' });
  expect(planDiscardPayBack([cash, server, external], [method])).toStrictEqual({ refusal: 'server_leg', paymentId: 'S1' });
});

it('discard at the provider (#3215): a captured reader payment, a method that cannot refund and one the till does not know', () => {
  const none = paymentMethodOf('external');
  none.capabilities.refunds = { via: 'none', partial: false };
  const known = { ...paymentMethodOf('external'), id: 'bank' }, unknown = { ...external2, methodId: 'gift-card' }, bank = { ...external, id: 'B1', methodId: 'bank' };
  const atProvider = (paymentId: string) => ({ ...owed(paymentId, 100), atProvider: true as const });
  const payments = [cash, server, external, unknown, bank] as Parameters<typeof markPayBackCuts>[0][number][], captured = { capturedReaderIds: new Set(['S1']) };
  const plan = planDiscardPayBack(payments, [none, known], captured);
  expect(plan).toStrictEqual({ cuts: [returned('C1', 100), atProvider('S1'), atProvider('E1'), atProvider('E2'), owed('B1', 100)] });
  const stored = markPayBackCuts(payments, (plan as { cuts: PayBackCut[] }).cuts);
  expect(JSON.stringify(stored)).not.toContain('atProvider');
  expect(stored[1]).toMatchObject({ id: 'S1', amountMinor: 0, paidBackMinor: 100, paidBackKind: 'terminal_refund_owed' });
  // A reader payment that may still be cancelled refuses, whatever the other one is.
  expect(planDiscardPayBack([server, { ...server, id: 'S2' }], [none], captured)).toStrictEqual({ refusal: 'server_leg', paymentId: 'S2' });
  expect(planDiscardPayBack([external, server], [none], { capturedReaderIds: new Set() })).toStrictEqual({ refusal: 'server_leg', paymentId: 'S1' });
});

it('recognizes only a rejected original whose legs were all paid back to zero', () => {
  const payments = [{ amountMinor: 0, paidBackMinor: 100 }];
  expect(discardedWithPayBack({ syncStatus: 'rejected', payments })).toBe(true);
  expect(discardedWithPayBack({ syncStatus: 'rejected', payments: [...payments, { amountMinor: 0 }] })).toBe(true);
  expect(discardedWithPayBack({ syncStatus: 'rejected', payments: [{ amountMinor: 0 }] })).toBe(false);
  expect(discardedWithPayBack({ syncStatus: 'rejected', payments: [...payments, cash] })).toBe(false);
  expect(discardedWithPayBack({ syncStatus: 'rejected', payments: [] })).toBe(false);
  expect(discardedWithPayBack({ syncStatus: 'pending', payments })).toBe(false);
});

it.each<[string, Payment[], number, PayBackCut[]]>([
  ['P1', [cash], 30, [returned('C1', 30)]],
  ['P3', [external], 30, [owed('E1', 30)]],
  ['P4', [cash, external], 30, [returned('C1', 30)]],
  ['P5', [cash, external], 130, [returned('C1', 100), owed('E1', 30)]],
  ['P6', [external, external2], 130, [owed('E2', 100), owed('E1', 30)]],
  ['P9', [cash, server], 30, [returned('C1', 30)]],
  ['P26', [cash, cash2], 130, [returned('C2', 100), returned('C1', 30)]],
  ['P27', [external, server], 100, [owed('E1', 100)]],
  ['P29', [cash, external, server], 200, [returned('C1', 100), owed('E1', 100)]],
  ['P32 skip missing method', [external, { ...external2, methodId: 'missing' }], 30, [owed('E1', 30)]],
  ['P1 skip locked and uncounted', [cash, { ...cash2, locked: true }, { ...external, status: 'pending' }], 30, [returned('C1', 30)]],
  ['zero overpayment', [server], 0, []],
])('%s: exact cuts in pay-back order', (_row, payments, overpaid, cuts) => {
  expect(planPayBack(payments, overpaid, methods)).toStrictEqual({ cuts });
});

it.each<[string, Payment[], number]>([
  ['P8', [server], 30],
  ['P8b', [{ ...cash, captureMode: 'server' }], 10],
  ['P10', [cash, server], 130],
  ['P28', [external, server], 130],
  ['P30', [cash, external, server], 230],
  ['P31', [server, { ...server, id: 'S2' }], 30],
])('%s: never cut a server capture', (_row, payments, overpaid) => {
  expect(planPayBack(payments, overpaid, methods)).toStrictEqual({ refusal: 'server_leg' });
});

it('P32: external needs a matching method id and wire kind', () => {
  for (const methodId of ['missing', 'cash']) {
    expect(planPayBack([{ ...external, methodId }], 10, methods)).toStrictEqual({ refusal: 'leg_not_refundable' });
  }
});

it.each([
  { row: 'P33', via: 'none', partial: true, overpaid: 10 },
  { row: 'P34 part', via: 'manual', partial: false, overpaid: 10 },
  { row: 'P34 whole', via: 'manual', partial: false, overpaid: 100 },
] as const)('$row: method must allow partial refunds', ({ via, partial, overpaid }) => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via, partial };
  expect(planPayBack([external], overpaid, [method])).toStrictEqual({ refusal: 'leg_not_refundable' });
});

/** A sale over its total by `over`; a reopened payment carries the session it was taken in, new cash none of the two. */
const over = (payments: Payment[], overMinor: number, sale: Partial<Order> = {}) => {
  const paidMinor = payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
  return { payments, paidMinor, totalMinor: paidMinor - overMinor, ...sale } as Order;
};
const kept = <T extends object>(leg: T) => ({ ...leg, reopened: true as const, sessionId: 's-1' });
const storeOrder = { id: '41', revision: 'r' } as Order['storeOrder'];

it.each<[string, Order, number]>([
  ['a reopened card', over([kept(external)], 30), 30],
  ['reopened cash a session counted', over([kept(cash)], 30), 30],
  ['exactly paid', over([kept(external)], 0), 0],
  ['short', over([kept(external)], -30), 0],
  ['no reopened payment', over([cash, external], 30), 0],
  ['no reopened payment, no cash to give change from', over([external], 30), 0],
  ['a reopened payment that no longer counts', over([{ ...kept(external), status: 'voided', amountMinor: 0 }, cash], 30), 0],
  ['reopened cash no session counted', over([{ ...cash, reopened: true }], 30), 0],
  ['the same, too little beside a card: all of it is paid back', over([{ ...cash, amountMinor: 20, reopened: true }, { ...external, reopened: true }], 50), 50],
  ['new cash that covers it', over([kept(external), cash], 30), 0],
  ['new cash that covers a part stays ordinary change', over([kept(external), { ...cash, amountMinor: 20 }], 50), 30],
  ['tendered new cash already gave its change', over([kept(external), { ...cash, tenderedMinor: 150, changeMinor: 50 }], 30), 30],
  ['locked cash gives none', over([kept(external), { ...cash, locked: true }], 30), 30],
  ['row 21: a store order', over([kept(external)], 30, { storeOrder }), 0],
  ['row 22: a sale counted in a closed session', over([kept(external)], 30, { afterClose: {} as Order['afterClose'] }), 0],
  ['row 23: unknown_variant pays all of it back', over([cash], 30, { reopenedFor: 'unknown_variant' }), 30],
  ['unknown_variant store order', over([cash], 30, { reopenedFor: 'unknown_variant', storeOrder }), 0],
])('payBackOwedMinor: %s', (_name, sale, minor) => {
  expect(payBackOwedMinor(sale)).toBe(minor);
});

it('payBackPlan cuts only reopened payments, and all of them for unknown_variant', () => {
  const payments = [kept(external), { ...external2, sessionId: 's-1' }];
  expect(payBackPlan(over(payments, 30), methods)).toStrictEqual({ owedMinor: 30, cuts: [owed('E1', 30)] });
  expect(payBackPlan(over(payments, 30, { reopenedFor: 'unknown_variant' }), methods)).toStrictEqual({ owedMinor: 30, cuts: [owed('E2', 30)] });
  expect(payBackPlan(over(payments, 0), methods)).toBeNull();
});

it('payBackPlan names what refuses: the reader, or the payment whose method gives no part refund', () => {
  const method = paymentMethodOf('external');
  method.capabilities.refunds = { via: 'manual', partial: false };
  expect(payBackPlan(over([kept(server)], 30), methods)).toStrictEqual({ owedMinor: 30, refusal: 'server_leg' });
  expect(payBackPlan(over([kept(external), kept(external2)], 30), [method])).toStrictEqual({ owedMinor: 30, refusal: 'leg_not_refundable', paymentId: 'E2' });
});

// REOPEN-CHEAPER part 3 (#3215): the rows of its table, each on 100 reopened, 30 of it over the total, and 50 of new money.
const whole = paymentMethodOf('external');
whole.capabilities.refunds = { via: 'manual', partial: false };
const newCash = { ...cash2, amountMinor: 50 }, tendered = { ...newCash, tenderedMinor: 60, changeMinor: 10 };
const newReader = { ...server, id: 'S2', amountMinor: 50 };
it.each<[string, Payment[], boolean, { refund?: 'whole'; readerTaken?: boolean; code?: 'unknown_variant' }?]>([
  ['words row 1: new cash with no amount handed over', [kept(external), newCash], true],
  ['words row 1: the same beside reopened cash', [kept(cash), newCash], true],
  ['words row 2: once it is voided', [kept(external), { ...newCash, status: 'voided' }], false],
  ['words row 3: new cash with an amount handed over', [kept(external), tendered], false],
  ['words row 3: a new card', [kept(external), { ...external2, amountMinor: 50 }], false],
  ['words row 4: no part refund', [kept(external), newCash], true, { refund: 'whole' }],
  ['words row 4: the same with an amount handed over', [kept(external), tendered], true, { refund: 'whole' }],
  ['words row 4: the same with a new card', [kept(external), { ...external2, amountMinor: 50 }], true, { refund: 'whole' }],
  ['words row 5: once it is voided', [kept(external), { ...newCash, status: 'voided' }], false, { refund: 'whole' }],
  ['words row 5: only the reopened payment', [kept(external)], false, { refund: 'whole' }],
  ['a locked payment is not new', [kept(external), { ...newCash, locked: true }], false, { refund: 'whole' }],
  ['words row 6: a reader payment already taken', [kept(server), newCash], true, { readerTaken: true }],
  ['words row 7: only that payment', [kept(server)], false, { readerTaken: true }],
  ['words row 8: a reader payment that may still be cancelled', [kept(server), newCash], false],
  ['words row 9: a new reader payment', [kept(external), newReader], false, { refund: 'whole' }],
  ['words row 10: unknown_variant, pay-back possible', [kept(external), newCash], false, { code: 'unknown_variant' }],
  ['words row 10: unknown_variant, refused', [kept(external), newCash], false, { code: 'unknown_variant', refund: 'whole' }],
])('newPaymentFirst, %s', (_name, payments, expected, { refund, readerTaken = false, code } = {}) => {
  const extra = payments.filter((leg) => !leg.reopened && !leg.locked && leg.status !== 'voided').reduce((sum, leg) => sum + leg.amountMinor, 0);
  const counting = payments.reduce((sum, leg) => sum + (leg.status === 'voided' ? 0 : leg.amountMinor), 0);
  const sale = { ...over(payments, 0, { reopenedFor: code }), paidMinor: counting, totalMinor: counting - extra - 30 };
  const plan = payBackPlan(sale, refund ? [paymentMethodOf('cash'), whole] : methods);
  expect(plan).not.toBeNull();
  expect(newPaymentFirst(sale, plan, readerTaken)).toBe(expected);
});

it('newPaymentFirst: a sale that owes nothing back has no payment to give back first', () => {
  expect(newPaymentFirst(over([kept(external), newCash], 0), null, true)).toBe(false);
});
