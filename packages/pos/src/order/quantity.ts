/** ADR-091: quantities live on a grid of 10^-6 (v2's QUANTITY_PLACES). */
export const QUANTITY_PLACES = 6;
/** ADR-091 decision 1: finite, > 0 and on the 10^-6 grid; integer unless the store allows decimal quantities. */
export function isValidQuantity(quantity: number, allowDecimal = false): boolean {
  if (!Number.isFinite(quantity) || quantity <= 0) return false;
  if (!allowDecimal) return Number.isInteger(quantity);
  const scaled = quantity * 10 ** QUANTITY_PLACES;
  if (!(scaled <= Number.MAX_SAFE_INTEGER)) return false;
  // A float sum such as 0.1 + 0.2 lands within 1e-6 of the grid; a typed or stored quantity prints with at most six places.
  return Math.abs(scaled - Math.round(scaled)) < 1e-6 || decimalPlaces(quantity) <= QUANTITY_PLACES;
}

/** Places in the shortest decimal that reads back as this number; exponent forms count as too many. */
function decimalPlaces(quantity: number): number {
  const text = String(quantity);
  if (text.includes('e')) return Infinity;
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}
