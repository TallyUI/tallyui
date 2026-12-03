import { isRequeueableOrder } from '../outbox/order-outbox';
import type { PosOrder } from '../pos-order';
import { isOrderReopenInFlight } from './send-order-reopen';

export type OrderEditLock = 'offline' | 'storage' | 'held' | 'reopen';

/**
 * Why the Edit tab is locked, or null (ADR-100 d5 and d9). Checks run in this order: offline, storage, held, reopen in
 * flight, rows. `'held'`: this till's live or parked sale holds the reopened order (ADR-100 d9); the cashier finishes or
 * discards that sale first. `'reopen'`: a reopen of this order is in flight, or the outbox still sends a reopened sale of
 * it (pending, or rejected and requeueable), which would resend the whole order over the edit. A rejection that needs a
 * fresh reopen does not lock.
 */
export function orderEditLock(input: {
  online: boolean; storageDegraded: boolean; storeOrderId: string;
  /**
   * This till's live or parked sale holds the reopened order; its later order.update would overwrite the edit (ADR-100
   * d9). The host passes `holdsStoreOrder(id, { ignoreReceipt: true })`: the receipt is a sale already sent.
   */
  heldHere?: boolean;
  /** The till's pos_orders rows; the caller may pass only those whose storeOrderId matches. */
  rows: readonly Pick<PosOrder, 'storeOrderId' | 'syncStatus' | 'error' | 'storeSettlement'>[];
}): OrderEditLock | null {
  if (!input.online) return 'offline';
  if (input.storageDegraded) return 'storage';
  if (input.heldHere === true) return 'held';
  if (isOrderReopenInFlight(input.storeOrderId)) return 'reopen';
  const unsent = input.rows.some((row) => row.storeOrderId === input.storeOrderId
    && (row.syncStatus === 'pending' || (row.syncStatus === 'rejected' && isRequeueableOrder(row))));
  return unsent ? 'reopen' : null;
}
