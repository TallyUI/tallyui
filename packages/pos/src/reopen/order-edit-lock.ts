import { isRequeueableOrder } from '../outbox/order-outbox';
import type { PosOrder } from '../pos-order';
import { isOrderReopenInFlight } from './send-order-reopen';

export type OrderEditLock = 'offline' | 'storage' | 'reopen';

/**
 * Why the Edit tab is locked, or null (ADR-100 d5 and d9). Checks run in this order: offline, storage, reopen.
 * A reopened sale of this order that the outbox still sends (pending, or rejected and requeueable) would resend the
 * whole order over the edit, so it locks; a rejection that needs a fresh reopen does not.
 */
export function orderEditLock(input: {
  online: boolean; storageDegraded: boolean; storeOrderId: string;
  /** The till's pos_orders rows; the caller may pass only those whose storeOrderId matches. */
  rows: readonly Pick<PosOrder, 'storeOrderId' | 'syncStatus' | 'error' | 'storeSettlement'>[];
}): OrderEditLock | null {
  if (!input.online) return 'offline';
  if (input.storageDegraded) return 'storage';
  if (isOrderReopenInFlight(input.storeOrderId)) return 'reopen';
  const unsent = input.rows.some((row) => row.storeOrderId === input.storeOrderId
    && (row.syncStatus === 'pending' || (row.syncStatus === 'rejected' && isRequeueableOrder(row))));
  return unsent ? 'reopen' : null;
}
