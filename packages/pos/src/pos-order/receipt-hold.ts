import { knownWarnings } from '@tallyui/core';
import type { Payment } from '../order/types';
import { countsTowardPaid } from '../tender/payment-legs';
import { captureNotPaid } from './capture-not-paid';
import type { PosOrder } from './types';

/** What a host does with the receipt of a finished sale (#1741 ruling 1). */
export type ReceiptHold = 'print' | 'wait' | 'not_paid';

/** Fail closed (#1795 re-derive): the outbox stores the store's warnings unchecked, so anything but a list of objects with
 * string codes may hide a failed capture. Only known capture warnings have already passed captureNotPaid. */
const warningsClear = (warnings: unknown) => warnings == null || (Array.isArray(warnings) && warnings.every((item) =>
  typeof item === 'object' && item !== null && !Array.isArray(item) && typeof (item as { code?: unknown }).code === 'string'
  && (!(item as { code: string }).code.toLowerCase().startsWith('payment_capture') || knownWarnings([item]).length === 1)));

/** For the receipt stage only: `order` is `stage.order`; `stored` is the live copy of `stage.posOrder`
 * from `useOrderOutbox().recent` or `orders.findOne(id).$`. A reprint reads the stored order.
 * 'wait' has no timeout: an offline till keeps waiting, so offer printing later from the orders list. */
export function receiptHold(order: { payments: readonly Payment[] }, stored: PosOrder | null | undefined): ReceiptHold {
  // A stored order from before schema 27 has no captureMode on its legs; a well-formed capture warning still holds it.
  if (stored?.syncStatus === 'applied' && captureNotPaid(stored)) return 'not_paid';
  if (!order.payments.some((payment) => payment.captureMode === 'server' && countsTowardPaid(payment))) return 'print';
  if (stored?.syncStatus === 'applied') return warningsClear(stored.warnings) ? 'print' : 'not_paid';
  if (stored?.syncStatus === 'rejected') return 'not_paid';
  return 'wait';
}
