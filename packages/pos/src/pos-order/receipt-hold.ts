import type { Payment } from '../order/types';
import { countsTowardPaid } from '../tender/payment-legs';
import { captureNotPaid } from './capture-not-paid';
import type { PosOrder } from './types';

/** What a host does with the receipt of a finished sale (#1741 ruling 1). */
export type ReceiptHold = 'print' | 'wait' | 'not_paid';

/** For the receipt stage only: `order` is `stage.order`; `stored` is the live copy of `stage.posOrder`
 * from `useOrderOutbox().recent` or `orders.findOne(id).$`. A reprint reads the stored order.
 * 'wait' has no timeout: an offline till keeps waiting, so offer printing later from the orders list. */
export function receiptHold(order: { payments: readonly Payment[] }, stored: PosOrder | null | undefined): ReceiptHold {
  if (!order.payments.some((payment) => payment.captureMode === 'server' && countsTowardPaid(payment))) return 'print';
  if (stored?.syncStatus === 'applied') return captureNotPaid(stored) ? 'not_paid' : 'print';
  if (stored?.syncStatus === 'rejected') return 'not_paid';
  return 'wait';
}
