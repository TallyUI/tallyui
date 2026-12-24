/** The till's lead line for a refund parked needs_admin, by reason (TallyUI #1280). Only session_closed means that no money had moved, and only until the refund is sent again: submitOrderRefund then stores another reason (#3250). */
export function refundNeedsAdminLine(reason: string): string {
  return reason === 'session_closed'
    ? 'Not paid. This refund needs a manager to finish it in the store admin.'
    : 'Not finished. A manager must check this refund in the store admin before any money is handed over.';
}
