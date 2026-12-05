// @vitest-environment node
import { defaultPaymentMethods, paymentMethodOf } from '@tallyui/core';
import { expect, it } from 'vitest';
import type { Payment } from '../order/types';
import { planPayBack, type PayBackCut } from './pay-back';

const cash = { id: 'C1', method: 'cash', amountMinor: 100 };
const cash2 = { ...cash, id: 'C2' };
const external = { id: 'E1', method: 'external', amountMinor: 100 };
const external2 = { ...external, id: 'E2' };
const server = { ...external, id: 'S1', captureMode: 'server' };
const methods = defaultPaymentMethods();
const returned = (paymentId: string, minor: number): PayBackCut => ({ paymentId, minor, kind: 'cash_returned' });
const owed = (paymentId: string, minor: number): PayBackCut => ({ paymentId, minor, kind: 'terminal_refund_owed' });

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
