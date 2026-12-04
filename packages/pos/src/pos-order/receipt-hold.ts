import type { Payment } from '../order/types';
import { countsTowardPaid } from '../tender/payment-legs';
import { captureNotPaid } from './capture-not-paid';
import type { PosOrder } from './types';

/** What a host does with the receipt of a finished sale (#1741 ruling 1). */
export type ReceiptHold = 'print' | 'wait' | 'not_paid';

/** A `payment_capture_*` warning that knownWarnings dropped as malformed still means the capture may have failed (#1795 review). */
const rawCaptureWarning = (warnings: unknown) => Array.isArray(warnings) && warnings.some((item) => typeof item === 'object' && item !== null && typeof (item as { code?: unknown }).code === 'string' && (item as { code: string }).code.startsWith('payment_capture'));

/** For the receipt stage only: `order` is `stage.order`; `stored` is the live copy of `stage.posOrder`
 * from `useOrderOutbox().recent` or `orders.findOne(id).$`. A reprint reads the stored order.
 * 'wait' has no timeout: an offline till keeps waiting, so offer printing later from the orders list. */
export function receiptHold(order: { payments: readonly Payment[] }, stored: PosOrder | null | undefined): ReceiptHold {
  if (!order.payments.some((payment) => payment.captureMode === 'server' && countsTowardPaid(payment))) return 'print';
  if (stored?.syncStatus === 'applied') return captureNotPaid(stored) || rawCaptureWarning(stored.warnings) ? 'not_paid' : 'print';
  if (stored?.syncStatus === 'rejected') return 'not_paid';
  return 'wait';
}
