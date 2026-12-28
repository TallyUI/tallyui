import { expect, it } from 'vitest';
import { refundNeedsAdminLine, refundRouteMissing } from './needs-admin-line';
import type { OrderRefundOutcome } from './send-order-refund';

it('says Not paid only when the session is closed', () => {
  expect(refundNeedsAdminLine('session_closed')).toBe('Not paid. This refund needs a manager to finish it in the store admin.');
});

it.each(['compensation_failed', 'made_up_reason'])('uses the neutral line for %s', (reason) => {
  const line = refundNeedsAdminLine(reason);
  expect(line).toBe('Not finished. A manager must check this refund in the store admin before any money is handed over.');
  expect(line).not.toContain('Not paid');
});

it.each<[string, OrderRefundOutcome, boolean]>([
  ['R1 the read found no route', { kind: 'unknown', reason: 'refund_route_missing' }, true],
  ['R2 the send found no route', { kind: 'refused', status: 404, reason: 'rest_no_route' }, true],
  ['R4 another failed read', { kind: 'unknown', reason: 'refunds_read' }, false],
  ['R5 426', { kind: 'refused', status: 426, reason: 'rest_no_route' }, false],
  ['R5 404 with another reason', { kind: 'refused', status: 404, reason: 'woocommerce_rest_shop_order_invalid_id' }, false],
  ['R5 404 with the reason of the read', { kind: 'refused', status: 404, reason: 'refund_route_missing' }, false],
  ['unknown with the reason of the send', { kind: 'unknown', reason: 'rest_no_route' }, false],
  ['applied', { kind: 'applied', refund: { totalMinor: 100, byMethod: { cash: 100 }, refunds: [] }, duplicate: false }, false],
  ['rejected', { kind: 'rejected', error: { code: 'rest_no_route', message: 'No.' } }, false],
  ['unauthorized', { kind: 'unauthorized' }, false],
])('knows a missing refund route: %s', (_, outcome, expected) => {
  expect(refundRouteMissing(outcome)).toBe(expected);
});
