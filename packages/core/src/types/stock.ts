/**
 * Backend-neutral stock state.
 *
 * - `in_stock`: sellable now. `quantity` is set when the backend tracks it.
 * - `out_of_stock`: tracked and none left; not sellable.
 * - `backorder`: none left but the backend accepts orders anyway.
 * - `unknown`: the backend did not say.
 *
 * `quantity` is undefined when stock is not tracked, which is different from
 * a tracked quantity of 0.
 */
export type StockStatus = 'in_stock' | 'out_of_stock' | 'backorder' | 'unknown';

export interface StockLevel {
  status: StockStatus;
  /** Units on hand, when tracked. May be negative on backorder. */
  quantity?: number;
  /**
   * The id of the stock this level is shared from, when several variants sell from one quantity (WooCommerce's
   * parent-managed stock: the parent product). Absent: the variant's own stock. The till's stock guard sums the cart
   * units of every line in the same pool against `quantity`; it finds the other lines of a pool through the host's
   * `stockFor`. A connector sets it only when the platform shares the
   * quantity; Medusa kits (a variant needing several inventory items) are not expressed by it.
   */
  poolId?: string;
  /** Whether the backend takes orders beyond `quantity` (WooCommerce's `backorders`): `no` refuses, `notify` takes them and tells the customer, `yes` takes them. Absent: the backend did not say. */
  backorders?: 'no' | 'notify' | 'yes';
}
