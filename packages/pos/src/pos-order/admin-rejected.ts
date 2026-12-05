import { storeOrderLeft } from './store-order-left';
import type { PosOrder } from './types';

/** The platformCode a store stores when an admin rejects a till sale (ADR-038 admin reject; the `TALLY_` prefix is TallyUI's, never a platform's). */
export const TALLY_ADMIN_REJECTED = 'TALLY_ADMIN_REJECTED';

/** Whether the store refused this sale because an admin rejected it: a `platform_error` whose `data.platformCode` is `TALLY_ADMIN_REJECTED`. Terminal (desk, 4 Dec 2026): never requeued. */
export function adminRejected(order: { syncStatus?: string; error?: PosOrder['error'] }): boolean {
  if (order.syncStatus !== 'rejected' || order.error?.code !== 'platform_error') return false;
  const { data } = order.error;
  return typeof data === 'object' && data !== null && data.platformCode === TALLY_ADMIN_REJECTED;
}

/** The ids an admin-rejected sale is known by (item 6): its local id (a refund's `clientOrderId`) and any store order id (`storeOrderId` of a reopened sale, the order `storeOrderLeft` reads), which a refund's `orderId` names. Its till refunds leave the Z with it. */
export function adminRejectedOrderIds(orders: readonly Pick<PosOrder, 'id' | 'syncStatus' | 'storeOrderId' | 'error' | 'payments'>[]): Set<string> {
  return new Set(orders.filter(adminRejected).flatMap((order) => {
    const left = storeOrderLeft(order)?.orderId;
    return [order.id, ...(typeof order.storeOrderId === 'string' && order.storeOrderId ? [order.storeOrderId] : []), ...(left !== undefined ? [left] : [])];
  }));
}
