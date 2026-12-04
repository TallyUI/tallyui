import type { PosOrder } from './types';

/** The platformCode a store stores when an admin rejects a till sale (ADR-038 admin reject; the `TALLY_` prefix is TallyUI's, never a platform's). */
export const TALLY_ADMIN_REJECTED = 'TALLY_ADMIN_REJECTED';

/** Whether the store refused this sale because an admin rejected it: a `platform_error` whose `data.platformCode` is `TALLY_ADMIN_REJECTED`. Terminal (desk, 4 Dec 2026): never requeued. */
export function adminRejected(order: { syncStatus?: string; error?: PosOrder['error'] }): boolean {
  if (order.syncStatus !== 'rejected' || order.error?.code !== 'platform_error') return false;
  const { data } = order.error;
  return typeof data === 'object' && data !== null && data.platformCode === TALLY_ADMIN_REJECTED;
}

/** The ids of the admin-rejected sales among `orders` (item 6): their till refunds leave the Z with them. */
export function adminRejectedOrderIds(orders: readonly ({ id: string } & Parameters<typeof adminRejected>[0])[]): Set<string> {
  return new Set(orders.filter(adminRejected).map(({ id }) => id));
}
