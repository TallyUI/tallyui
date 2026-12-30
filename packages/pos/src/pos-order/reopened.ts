import type { PosOrder } from './types';

/** Only tells that a reopen was started: a UI hint with no accounting meaning. */
export function isReopened(order: Pick<PosOrder, 'syncStatus' | 'reopenedAt'>): boolean {
  return order.syncStatus === 'rejected' && order.reopenedAt !== undefined;
}

/** Payments count on the successor, so the refused order counts nowhere (ADR-077 R5 amended). Only `orders` is considered; `refused` only links two of them (#3555). */
export function replacedOrderIds(orders: readonly Pick<PosOrder, 'id' | 'saleId' | 'syncStatus'>[], refused: typeof orders = []): Set<string> {
  const links = new Map<string | undefined, string | undefined>(refused.filter((order) => order.syncStatus === 'rejected').map((order) => [order.id, order.saleId]));
  const predecessors = new Set(orders.filter((order) => order.saleId !== order.id).map((order) => order.saleId));
  for (const id of predecessors) predecessors.add(links.get(id)); // The loop also visits what it adds, each id once.
  return new Set(orders.filter((order) => order.syncStatus === 'rejected' && predecessors.has(order.id)).map((order) => order.id));
}
