/** ADR-091: quantities live on a grid of 10^-6 (v2's QUANTITY_PLACES). */
export const QUANTITY_PLACES = 6;
/** ADR-091 decision 1: finite, > 0 and on the 10^-6 grid; integer unless the store allows decimal quantities. */
export function isValidQuantity(quantity: number, allowDecimal = false): boolean {
  if (!Number.isFinite(quantity) || quantity <= 0) return false;
  if (!allowDecimal) return Number.isInteger(quantity);
  const scaled = quantity * 10 ** QUANTITY_PLACES;
  return scaled <= Number.MAX_SAFE_INTEGER && Math.abs(scaled - Math.round(scaled)) < 1e-6;
}
