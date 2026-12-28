import type { OrderRefundOutcome } from './send-order-refund';

/** The till's lead line for a refund parked needs_admin, by reason (TallyUI #1280). Only session_closed means that no money had moved, and only until the refund is sent again: submitOrderRefund then stores another reason (#3250). */
export function refundNeedsAdminLine(reason: string): string {
  return reason === 'session_closed'
    ? 'Not paid. This refund needs a manager to finish it in the store admin.'
    : 'Not finished. A manager must check this refund in the store admin before any money is handed over.';
}

/** Does this outcome mean that the store's refund route is missing, because the plugin that owns it is off or gone (#3424)?
 * It says nothing about whether the refund was paid. Ask it only while the refund's record is `pending`: a first send that was refused did nothing. */
export function refundRouteMissing(outcome: OrderRefundOutcome): boolean {
  return (outcome.kind === 'unknown' && outcome.reason === 'refund_route_missing')
    || (outcome.kind === 'refused' && outcome.status === 404 && outcome.reason === 'rest_no_route');
}
