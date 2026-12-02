import type { StockLevel } from '@tallyui/core';

/**
 * v2's stock guard (WCPOS v2 `stock-guard.ts` `evaluateStockForCartChange`): the refusal to show when `requested`
 * units of a variant (the cart's units of it after the change) would oversell it, or null when the sale may go on.
 * Callers run it only when the store's `preventOverselling` is on.
 * `requested` is rounded to 12 decimal places, as v2 for the tracked stock comparison.
 * Refuse missing stock; for tracked stock, enforce the quantity unless backorders are allowed.
 * For untracked stock, refuse only an explicit out-of-stock status.
 */
export function stockRefusal(stock: StockLevel | undefined, requested: number, name: string): string | null {
  if (stock === undefined) return `Stock for ${name} hasn't loaded on this device yet. Try again in a moment.`;
  if (typeof stock.quantity === 'number' && Number.isFinite(stock.quantity)) {
    const units = Number(requested.toFixed(12)); // float noise from summed decimal quantities (0.1 + 0.2): v2's normalizeDecimal, 12 places
    if (units <= stock.quantity) return null;
    if (stock.backorders === 'yes' || stock.backorders === 'notify' || (stock.backorders === undefined && stock.status === 'backorder')) return null;
    return `Only ${Math.max(0, stock.quantity)} available for ${name}`;
  }
  return stock.status === 'out_of_stock' ? `${name} out of stock` : null;
}

/** WCPOS v2 `stock-guard.ts:127-130`: only tracked stock with notify backorders warns. */
export function stockWarning(stock: StockLevel | undefined, requested: number): 'backorder' | null {
  return stock?.backorders === 'notify' && typeof stock.quantity === 'number' && Number.isFinite(stock.quantity)
    && Number(requested.toFixed(12)) > stock.quantity ? 'backorder' : null;
}
