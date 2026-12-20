import type { Order, ParkedOrderSummary } from '../order';
import { addressPersonName, saleAddresses } from '../order/sale-addresses';

/** One tab of the till's open sales: the current sale or a parked draft (v2 cart/tabs.tsx). */
export interface OpenSale {
  id: string;
  customerName?: string;
  /** The sale's billing first and last name (v2 tab-who.ts); the tab names the sale by it, a customer's too. */
  billingName?: string;
  itemCount: number;
  firstItem?: string;
  /** When the sale was opened (ISO): the current order's `createdAt`, or the parked draft's (`ParkedOrderSummary.openedAt`), never reset by a re-park as `parkedAt` is. Absent only on a parked draft whose data cannot be read or carries no `createdAt`. */
  openedAt?: string;
  /** The sale's line items as name and quantity, in cart order (v2 cartContents' lines), for an open-sales list's item line; `[]` on a sale of fees or shipping only. Absent only on a parked draft whose data cannot be read. */
  lines?: { name: string; quantity: number }[];
  totalMinor: number;
  paidMinor: number;
  balanceDueMinor: number;
  /** When a parked sale was last parked (ISO); absent on the current sale. Parked-sales lists print it; a tab's or a row's age reads `openedAt` instead. */
  parkedAt?: string;
  /** T10: who parked it (ParkedOrderSummary.parkedBy); absent on the current sale and on an unstamped draft. */
  parkedBy?: string;
  /** The sale is paid or sent and waits for the store to confirm it (v2 useAwaitsStore). The app sets it from its upload
   * queue; `openSales` leaves it unset. The tab then reads "Paid · awaiting store", or "Awaiting store · {due} due". */
  awaitingStore?: boolean;
  /** The sale is finished and its receipt shows (v2 stage receipt). The app sets it on the current sale while `sale.stage.kind === 'receipt'`; `openSales` leaves it unset. The tab then reads "Paid · receipt". */
  atReceipt?: boolean;
  /** The sale on the till now. */
  current: boolean;
}

/** v2 cart/tab-chip.tsx: captured money and a balance still due. */
export function isPartlyPaid(sale: Pick<OpenSale, 'paidMinor' | 'balanceDueMinor'>): boolean {
  return sale.paidMinor > 0 && sale.balanceDueMinor > 0;
}

/**
 * The current sale (when it has lines, fees or shipping; a blank cart is no tab) and the parked drafts, in creation
 * order: sorted by id with numeric collation, so a tab keeps its place across switches (a re-park changes
 * `parkedAt`, never the id). A draft with the current sale's id is that sale and is skipped.
 */
export function openSales(order: Order, parked: readonly ParkedOrderSummary[]): OpenSale[] {
  const live = order.lineItems.length > 0 || !!order.fees?.length || !!order.shipping?.length;
  const sales: OpenSale[] = parked.filter((draft) => draft.id !== order.id).map((draft) => ({
    id: draft.id, customerName: draft.customerName, itemCount: draft.itemCount, firstItem: draft.firstItem,
    ...(draft.openedAt ? { openedAt: draft.openedAt } : {}),
    ...(draft.lines ? { lines: draft.lines } : {}),
    ...(draft.billingName ? { billingName: draft.billingName } : {}),
    totalMinor: draft.totalMinor, paidMinor: draft.paidMinor ?? 0, balanceDueMinor: draft.balanceDueMinor ?? 0, current: false,
    parkedAt: draft.parkedAt || undefined, ...(draft.parkedBy ? { parkedBy: draft.parkedBy } : {}),
  }));
  if (live) {
    const billingName = addressPersonName(saleAddresses(order).billing);
    sales.push({
      id: order.id, customerName: order.customer?.name || undefined, itemCount: order.lineItems.length,
      ...(order.createdAt ? { openedAt: order.createdAt } : {}),
      lines: order.lineItems.map(({ name, quantity }) => ({ name, quantity })),
      ...(billingName ? { billingName } : {}),
      firstItem: order.lineItems[0]?.name, totalMinor: order.totalMinor, paidMinor: order.paidMinor,
      balanceDueMinor: order.balanceDueMinor, current: true,
    });
  }
  return sales.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}
