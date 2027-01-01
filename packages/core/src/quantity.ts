import { roundRatio } from './server/round-ratio';

/** ADR-091: quantities live on a grid of 10^-6 (v2's QUANTITY_PLACES). */
export const QUANTITY_PLACES = 6;
/** ADR-091: from 2^33 up one number spans more than 10^-6, so two six-place decimals can share a number; a decimal quantity must stay below this. */
export const DECIMAL_QUANTITY_LIMIT = 2 ** 33;
/** ADR-091 decision 1: finite, > 0 and on the 10^-6 grid; integer unless the store allows decimal quantities. */
export function isValidQuantity(quantity: number, allowDecimal = false): boolean {
  if (!Number.isFinite(quantity) || quantity <= 0) return false;
  if (!allowDecimal) return Number.isInteger(quantity);
  if (!Number.isInteger(quantity) && quantity >= DECIMAL_QUANTITY_LIMIT) return false;
  const scaled = quantity * 10 ** QUANTITY_PLACES;
  if (!(scaled <= Number.MAX_SAFE_INTEGER)) return false;
  if (Math.round(scaled) < 1) return false; // A quantity that rounds to zero units is not on the grid.
  // A float sum such as 0.1 + 0.2 lands within 1e-6 of the grid; a typed or stored quantity prints with at most six places.
  return Math.abs(scaled - Math.round(scaled)) < 1e-6 || decimalPlaces(quantity) <= QUANTITY_PLACES;
}

/** A returned line's quantity: a safe whole number of -1 or less. */
export function isReturnQuantity(quantity: number): boolean {
  return Number.isSafeInteger(quantity) && quantity < 0;
}

/** ADR-091: a quantity as the order.create wire carries it — finite, above 0, at most QUANTITY_PLACES places in its shortest decimal (never an exponent form), and below 2^33 when fractional. Stricter than isValidQuantity, which tolerates a float sum such as 0.1 + 0.2. */
export function isWireQuantity(quantity: number): boolean {
  return Number.isFinite(quantity) && quantity > 0 && decimalPlaces(quantity) <= QUANTITY_PLACES
    && (Number.isInteger(quantity) || quantity < DECIMAL_QUANTITY_LIMIT);
}

/** Places in the shortest decimal that reads back as this number; exponent forms count as too many. */
function decimalPlaces(quantity: number): number {
  const text = String(quantity);
  if (text.includes('e')) return Infinity;
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/** Units of 10^-6 in one whole quantity. */
const UNITS_PER_WHOLE = 10n ** BigInt(QUANTITY_PLACES);
/** A quantity of 0 or more in units of 10^-6: from its shortest decimal when that has at most six places (exact for every decimal below 2^33), else the nearest unit of the scaled float (a float sum such as 0.1 + 0.2). */
export function quantityUnits(quantity: number): bigint {
  if (Number.isSafeInteger(quantity)) return BigInt(quantity) * UNITS_PER_WHOLE;
  if (decimalPlaces(quantity) > QUANTITY_PLACES) return BigInt(Math.round(quantity * 10 ** QUANTITY_PLACES));
  const [whole, fraction = ''] = String(quantity).split('.');
  return BigInt(whole) * 10n ** BigInt(QUANTITY_PLACES) + BigInt(fraction.padEnd(QUANTITY_PLACES, '0'));
}

/** A quantity as text: at most six places, no trailing zeros, no grouping and no exponent; a whole number reads as `String(quantity)`. */
export function formatQuantity(quantity: number, separator = '.'): string {
  if (Number.isInteger(quantity)) return String(quantity);
  return quantity.toFixed(QUANTITY_PLACES).replace(/\.?0+$/, '').replace('.', () => separator);
}

/** ADR-091 decision 3: unitPriceMinor × quantity in whole minor units, on BigInt units of 10^-6, rounded once half away from zero. Throws a RangeError for a quantity off the grid (isValidQuantity(q, true) false), a non-integer price, or a result outside the safe integers. */
export function lineGrossMinor(unitPriceMinor: number, quantity: number): number {
  const price = BigInt(unitPriceMinor);
  let gross: bigint;
  if (Number.isInteger(quantity)) gross = price * BigInt(quantity);
  else {
    if (!isValidQuantity(quantity, true)) throw new RangeError('Quantity must be on the 10^-6 grid and > 0');
    const units = quantityUnits(quantity);
    gross = roundRatio(price * units, 10n ** BigInt(QUANTITY_PLACES));
  }
  if (!Number.isSafeInteger(Number(gross))) throw new RangeError('Line gross must be a safe integer');
  return Number(gross);
}

/** Adds two grid quantities exactly (0.1 + 0.2 === 0.3); throws a RangeError for either off the grid. */
export function addQuantities(a: number, b: number): number {
  if (Number.isInteger(a) && Number.isInteger(b)) return a + b;
  if (!isValidQuantity(a, true) || !isValidQuantity(b, true)) throw new RangeError('Quantity must be on the 10^-6 grid and > 0');
  const scale = 10 ** QUANTITY_PLACES;
  return Number(quantityUnits(a) + quantityUnits(b)) / scale;
}
