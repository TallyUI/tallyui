import { expect, it } from 'vitest';
import type { PosOrder } from '../pos-order/types';
import type { PosRefund } from '../refund/pos-refund';
import type { Closure, RegisterSession } from './schemas';
import { unlistedRefunds } from './unlisted-refunds';

const registerId = 'register';
const closedAt = '2026-12-21T11:00:00.000Z';
const appliedAt = '2026-12-21T11:05:00.000Z';
const refund: PosRefund = {
  id: 'r', commandId: 'cmd', orderId: 'sale', sessionId: 'A', registerId, status: 'applied', createdAt: closedAt, updatedAt: appliedAt,
  envelope: {
    id: 'cmd', type: 'order.refund', version: 1, createdAt: closedAt, deviceId: 'till', attempt: 1,
    payload: { clientRefundId: 'r', orderId: 'sale', sessionId: 'A', registerId, createdAt: closedAt, lines: [],
      shippingMinor: 500, adjustmentMinor: 0, totalMinor: 500, destination: 'original_method', reason: 'Return' },
  },
  result: { byMethod: { cash: 500 }, totalMinor: 500, refunds: [] },
};
const origin: Closure = {
  id: 'A', session_id: 'A', register_id: registerId, number: 44, opened_at: '2026-12-21T08:00:00.000Z', closed_at: closedAt,
  till_expected: {}, expected: {}, counted: {}, variance: {}, period_sales_total_minor: 0, period_refunds_total_minor: 0,
  perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0, unsynced_count: 0, unsynced_total_minor: 0,
  software_version: '1', order_ids: [], movement_ids: [], print_count: 0, breakdowns: { refund_ids: [], pending_refund_ids: ['r'] },
};
const later = { ...origin, id: 'B', session_id: 'B', number: 45, breakdowns: { refund_ids: [] } };
const session: RegisterSession = { id: 'B', register_id: registerId, status: 'open', opened_at_gmt: appliedAt, counted_float_minor: 0 };
const lateAnswer = { sessionId: 'B', answer: 'paid_out', by: '7', at: appliedAt } as const;
const row = { refundId: 'r', orderId: 'sale', sessionId: 'A', closureNumber: 44, closedAt,
  amountMinor: 500, cashMinor: 500, byMethod: { cash: 500 }, refundedAt: closedAt, appliedAt };
const find = (input: Partial<Parameters<typeof unlistedRefunds>[0]> = {}) =>
  unlistedRefunds({ registerId, refunds: [refund], orders: [], sessions: [], closures: [origin], ...input });

it('U1 finds a pending refund applied after close, oldest application first then id', () => {
  expect(find()).toStrictEqual([row]);
  expect(find({ refunds: [refund, { ...refund, id: 'z', updatedAt: closedAt }, { ...refund, id: 'a' }] })
    .map(entry => entry.refundId)).toEqual(['z', 'a', 'r']);
});

it('U2 finds a refund applied during the count, with or without a pending entry', () => {
  const during = { ...refund, updatedAt: '2026-12-21T10:59:59.000Z' };
  for (const breakdowns of [origin.breakdowns, { refund_ids: [] }]) {
    expect(find({ refunds: [during], closures: [{ ...origin, breakdowns }] })).toEqual([{ ...row, appliedAt: during.updatedAt }]);
  }
});

it('U3 excludes an own refund on the origin Z', () => {
  expect(find({ closures: [{ ...origin, breakdowns: { refund_ids: ['r'] } }] })).toEqual([]);
});

it.each([['U4', 'late_refunds'], ['U5', 'noted_late_refunds']])('%s excludes a later Z entry in %s', (_, key) => {
  expect(find({ closures: [origin, { ...later, breakdowns: { [key]: [{ refund_id: 'r' }] } }] })).toEqual([]);
});

it('U6 leaves a legacy closure without refund_ids alone', () => {
  expect(find({ closures: [{ ...origin, breakdowns: {} }] })).toEqual([]);
});

it('U7 waits for the origin Z', () => {
  expect(find({ closures: [], sessions: [{ ...session, id: 'A' }] })).toEqual([]);
});

it.each(['open', 'counting'] as const)('U8 waits for the %s counting session', (status) => {
  expect(find({ refunds: [{ ...refund, appliedSessionId: 'B' }], sessions: [{ ...session, status }] })).toEqual([]);
});

it('U9 keeps A as origin when closed B missed the stamped refund', () => {
  expect(find({ refunds: [{ ...refund, appliedSessionId: 'B' }], sessions: [{ ...session, status: 'closed' }],
    closures: [origin, later] })).toEqual([row]);
});

it('U10 finds answers for a session that was never inserted', () => {
  expect(find({ refunds: [{ ...refund, lateAnswer }] })).toEqual([row]);
  expect(find({ refunds: [{ ...refund, appliedSessionId: 'B', lateAnswer: { ...lateAnswer, answer: 'not_yet' } }] })).toEqual([row]);
});

it('U11 waits for the answering session to close', () => {
  expect(find({ refunds: [{ ...refund, lateAnswer }], sessions: [session] })).toEqual([]);
});

it.each(['superseded', 'abandoned'] as const)('W1 lists both answers for %s B against closure 44 of A', (status) => {
  const sessions = [{ ...session, status }];
  const stamped = { ...refund, appliedSessionId: 'B', lateAnswer: { ...lateAnswer, answer: 'not_yet' } } as const;
  expect(find({ sessions, refunds: [{ ...refund, lateAnswer }] })).toEqual([row]);
  expect(find({ sessions, refunds: [stamped] })).toEqual([row]);
});

it.each(['superseded', 'abandoned'] as const)('W2 lists an unanswered refund stamped for %s B', (status) => {
  expect(find({ sessions: [{ ...session, status }], refunds: [{ ...refund, appliedSessionId: 'B' }] })).toEqual([row]);
});

it.each(['open', 'counting', 'conflict'] as const)('W3 waits for %s B after an answer', (status) => {
  expect(find({ sessions: [{ ...session, status }], refunds: [{ ...refund, lateAnswer }] })).toEqual([]);
});

it('W18 waits for a conflict B that only stamped the refund', () => {
  expect(find({ refunds: [{ ...refund, appliedSessionId: 'B' }], sessions: [{ ...session, status: 'conflict' }] })).toEqual([]);
});

it('W4 another register can neither list the refund nor supply its origin', () => {
  expect(find({ closures: [origin, { ...later, register_id: 'other', breakdowns: { refund_ids: ['r'] } }] })).toEqual([row]);
  expect(find({ closures: [{ ...origin, register_id: 'other' }] })).toEqual([]);
});

it('W5 separates the refund time from the application time', () => {
  const createdAt = '2026-12-21T10:58:00.000Z';
  expect(find({ refunds: [{ ...refund, createdAt }] })).toMatchObject([{ refundedAt: createdAt, appliedAt: refund.updatedAt }]);
});

it('U12 excludes outstanding, rejected, unsent, foreign, admin-refused and own-payment-only refunds', () => {
  const rejected: PosOrder = {
    id: 'sale', saleId: 'sale', currency: 'EUR', createdAt: closedAt, updatedAt: closedAt, sessionId: 'A',
    lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
    subtotalMinor: 500, discountMinor: 0, taxMinor: 0, totalMinor: 500, commandId: 'sale', syncStatus: 'rejected',
    error: { code: 'platform_error', message: 'Refused', data: { platformCode: 'TALLY_ADMIN_REJECTED' } },
  };
  expect(find({ orders: [rejected] })).toEqual([]);
  for (const status of ['pending', 'rejected', 'unsent'] as const) expect(find({ refunds: [{ ...refund, status }] })).toEqual([]);
  expect(find({ refunds: [{ ...refund, registerId: 'other' }] })).toEqual([]);
  expect(find({ refunds: [{ ...refund, result: { byMethod: {}, ownPaymentMinor: 500, totalMinor: 500, refunds: [] } }] })).toEqual([]);
});

it('U13 includes card, cash and escaped page method amounts', () => {
  const result = { byMethod: { cash: 100, card: 250, web: 150 }, totalMinor: 500, refunds: [],
    pageMethods: { web: { methodId: 'my.gate', name: 'Page', cash: false } } };
  expect(find({ refunds: [{ ...refund, result }] })).toEqual([{ ...row, cashMinor: 100,
    byMethod: { cash: 100, card: 250, 'external:my%2Egate': 150 } }]);
});
