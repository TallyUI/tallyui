/**
 * Ports v2 calculate-refund.ts (calculateLineItemRefund, computeRemainingRefundQuantity).
 * Amounts follow ADR-080 amendment 2's cumulative-share rule.
 */
import type { OrderRefundLine } from '../types'
import type { StoreOrderLine } from '../types/orders'
import { minorUnitDigits } from '../money'
import { DECIMAL_QUANTITY_LIMIT, isWireQuantity, QUANTITY_PLACES, quantityUnits } from '../quantity'
import { roundRatio } from './round-ratio'

/** The fields of an order line this needs; a StoreOrderLine fits. */
export type RefundableOrderLine = Pick<StoreOrderLine, 'id' | 'quantity' | 'totalMinor' | 'taxMinor' | 'soldTotalMinor' | 'soldTaxMinor'>;
/**
 * Each line's totalMinor is what that refund gave it in minor units. Quantities and amounts count by magnitude.
 * With an unrounded basis and totalMinor on every earlier line, each share is capped at what the line has left
 * until any excess must spill across the selection. Missing amounts give no per-line guarantee.
 * A line whose last units are refunded takes its whole remaining amount first when the refund amount covers it;
 * when the amount is below, headroom can be stranded and a later step may spill.
 */
export interface EarlierRefund { lines: ReadonlyArray<Pick<OrderRefundLine, 'orderLineId' | 'quantity'> & { totalMinor?: number }> }

/** The store's unrounded line values (TallyUI#2495, medusapos#1407). */
export interface UnroundedRefundBasis {
  /** ISO 4217 code; its minor-unit digits (minorUnitDigits: 0, 2 or 3) scale grossMajor. */
  currency: string;
  /** Each line's unrounded gross (net plus tax) for its whole quantity, as an exact non-negative major-unit decimal, e.g. "11.781". A line left out uses its basis gross (pricingBase net + tax). */
  lines: ReadonlyArray<{ orderLineId: string; grossMajor: string }>;
  /** What earlier refunds already took on the order's lines (line amounts only: no shipping, adjustment or cash rounding), in minor units. Pass it whenever earlier refunds were priced any other way (old figures, by hand, or by the store). Absent: the earlier refunds are taken to be T(before), what this rule gives their quantities, and no refund gets the one-minor-unit minimum, so the running total never passes the paid figure. Include units returned outside the till in refundedMinor so no refund exceeds paid less refundedMinor, per line or in total. */
  refundedMinor?: number;
  /** The order's line money in minor units: what the customer paid less shipping and fees, rounded once for the order (TallyUI#2722). Absent: the sum of the lines' net plus tax. When it is below the lines' exact unrounded gross, the difference is deducted before flooring, so a refund is what was paid less the exact value of the units kept. Must be within one minor unit per unit of that sum. */
  paidMinor?: number;
}

/** How refund quantities are read. */
export interface RefundQuantityOptions {
  /** Take part quantities (0.5 of a line of 2.5) and price them in proportion. Absent or false: whole quantities only.
   * Pass true only for a store that books part quantities in a refund. With an unrounded basis it changes nothing: whole quantities only. */
  partQuantities?: boolean;
}

/** Remaining quantities and amounts, with earlier refund magnitudes capped at the line quantity. */
export interface RefundableLine {
  orderLineId: string;
  refundedQuantity: number;
  refundableQuantity: number;
  netMinor: number;
  taxMinor: number;
}

/** A selected quantity's cumulative shares of net and tax, and their sum. */
export interface PricedRefundLine {
  orderLineId: string; quantity: number; netMinor: number; taxMinor: number;
  totalMinor: number;
}

/** Payload-ready lines and their amounts; the caller adds shipping and adjustment to totalMinor. */
export interface PricedRefund {
  /** Exactly orderLineId, quantity (>= 1; above 0 with partQuantities), and restock. */
  lines: OrderRefundLine[];
  /** Amounts in the same order as lines. */
  priced: PricedRefundLine[];
  /** Requests cut to availability, including unknown lines cut to zero. */
  clamped: Array<{ orderLineId: string; requestedQuantity: number; quantity: number }>;
  netMinor: number; taxMinor: number; totalMinor: number;
}

// Sold figures win when present: a store whose live line totals shrink on return still prices from the sale (medusapos#636).
function pricingBase({ totalMinor, taxMinor, soldTotalMinor, soldTaxMinor }: RefundableOrderLine): [number, number] {
  if (soldTotalMinor === undefined && soldTaxMinor === undefined) return [totalMinor, taxMinor];
  if (soldTotalMinor === undefined || soldTaxMinor === undefined || !Number.isSafeInteger(soldTotalMinor) || !Number.isSafeInteger(soldTaxMinor)) {
    throw new RangeError('A line carries both sold figures or neither, as safe integers');
  }
  return [soldTotalMinor, soldTaxMinor];
}

/** The share of `total` that `units` of a line's `lineUnits` take, rounded once. */
function cumulativeShare(total: number, units: bigint, lineUnits: bigint): number {
  return Number(roundRatio(units * BigInt(total), lineUnits, 'half_up'));
}

/** Units of 10^-6 as a clean decimal. */
function fromUnits(units: bigint): number {
  const scale = 10 ** QUANTITY_PLACES;
  return units % BigInt(scale) === 0n ? Number(units / BigInt(scale)) : Number(units) / scale;
}

/** Whether a line's or an earlier refund's quantity can be read. The store may hold more than six places. */
function isStoredQuantity(quantity: number, partQuantities: boolean | undefined): boolean {
  return Number.isSafeInteger(quantity) || (!!partQuantities && Math.abs(quantity) < DECIMAL_QUANTITY_LIMIT);
}

/** Returns the quantities and amounts still refundable, in order-line order. */
export function refundableLines(
  lines: readonly RefundableOrderLine[], refunds: readonly EarlierRefund[], { partQuantities }: RefundQuantityOptions = {},
): RefundableLine[] {
  const earlier = refunds.flatMap((refund) => refund.lines).map(({ orderLineId, quantity }) => {
    if (!isStoredQuantity(quantity, partQuantities)) throw new RangeError(`Earlier refund quantity must be ${partQuantities ? `a safe integer or below ${DECIMAL_QUANTITY_LIMIT}` : 'a safe integer'}`);
    return { orderLineId, units: quantityUnits(Math.abs(quantity)) };
  });
  return lines.map((line) => {
    if (!isStoredQuantity(line.quantity, partQuantities)
      || !Number.isSafeInteger(line.totalMinor) || !Number.isSafeInteger(line.taxMinor)) {
      throw new RangeError(`Order line ${partQuantities ? 'amounts' : 'values'} must be safe integers${partQuantities ? ` and quantity a safe integer or below ${DECIMAL_QUANTITY_LIMIT}` : ''}`);
    }
    // A quantity below 0 is an item the customer handed back in the sale. Its money went back then, so nothing of it is left to refund.
    const lineUnits = line.quantity < 0 ? 0n : quantityUnits(line.quantity);
    const sum = earlier.reduce((total, refund) => refund.orderLineId === line.id ? total + refund.units : total, 0n);
    const refundedUnits = sum < lineUnits ? sum : lineUnits;
    const [netMinor, taxMinor] = pricingBase(line).map((total) => lineUnits === 0n ? 0 : total - cumulativeShare(total, refundedUnits, lineUnits));
    return {
      orderLineId: line.id, refundedQuantity: fromUnits(refundedUnits), refundableQuantity: fromUnits(lineUnits - refundedUnits), netMinor, taxMinor,
    };
  });
}

/** Prices requested quantities with cumulative shares, clamping them to what remains refundable. */
export function priceRefund(
  lines: readonly RefundableOrderLine[], refunds: readonly EarlierRefund[], request: readonly OrderRefundLine[],
  unrounded?: UnroundedRefundBasis, options?: RefundQuantityOptions,
): PricedRefund {
  const partQuantities = options?.partQuantities === true && unrounded === undefined;
  const available = refundableLines(lines, refunds, { partQuantities });
  const seen = new Set<string>();
  const emptying: string[] = [];
  const result: PricedRefund = { lines: [], priced: [], clamped: [], netMinor: 0, taxMinor: 0, totalMinor: 0 };
  for (const { orderLineId, quantity: requestedQuantity, restock } of request) {
    const readable = partQuantities ? requestedQuantity === 0 || isWireQuantity(requestedQuantity)
      : Number.isSafeInteger(requestedQuantity) && requestedQuantity >= 0;
    if (!readable || seen.has(orderLineId)) {
      throw new RangeError(`Request quantities must be non-negative ${partQuantities ? 'with at most six places' : 'safe integers'} and line ids unique`);
    }
    seen.add(orderLineId);
    const index = lines.findIndex((line) => line.id === orderLineId);
    const quantity = Math.min(requestedQuantity, available[index]?.refundableQuantity ?? 0);
    if (quantity < requestedQuantity) result.clamped.push({ orderLineId, requestedQuantity, quantity });
    if (quantity === 0) continue;
    const line = lines[index];
    const lineUnits = quantityUnits(line.quantity);
    const refundedUnits = quantityUnits(available[index].refundedQuantity);
    const [netMinor, taxMinor] = pricingBase(line).map((total) =>
      cumulativeShare(total, refundedUnits + quantityUnits(quantity), lineUnits) - cumulativeShare(total, refundedUnits, lineUnits));
    const totalMinor = netMinor + taxMinor;
    result.lines.push({ orderLineId, quantity, restock });
    result.priced.push({ orderLineId, quantity, netMinor, taxMinor, totalMinor });
    if (quantity === available[index].refundableQuantity) emptying.push(orderLineId);
    result.netMinor += netMinor;
    result.taxMinor += taxMinor;
    result.totalMinor += totalMinor;
  }
  if (unrounded === undefined) return result;

  const scale = 10n ** BigInt(minorUnitDigits(unrounded.currency));
  const gross = new Map<string, { numerator: bigint; denominator: bigint }>();
  for (const { orderLineId, grossMajor } of unrounded.lines) {
    if (gross.has(orderLineId) || !lines.some((line) => line.id === orderLineId)) {
      throw new RangeError('Unrounded line ids must be unique and belong to the order');
    }
    if (typeof grossMajor !== 'string' || !/^\d+(\.\d+)?$/.test(grossMajor)) {
      throw new RangeError('Unrounded gross must be a non-negative decimal');
    }
    const [whole, fraction = ''] = grossMajor.split('.');
    gross.set(orderLineId, { numerator: BigInt(whole + fraction) * scale, denominator: 10n ** BigInt(fraction.length) });
  }

  // Use the least common denominator of unit values so only the order-wide sum is floored.
  let paid = 0n;
  let totalQuantity = 0n;
  let denominator = 1n;
  const units = new Map<string, { numerator: bigint; denominator: bigint }>();
  const caps = new Map<string, bigint>();
  for (const line of lines) {
    if (line.quantity < 0) throw new RangeError('An unrounded basis cannot price an order with a returned line');
    if (line.quantity === 0) continue;
    const [net, tax] = pricingBase(line);
    if (net < 0 || tax < 0) throw new RangeError('Refund basis net and tax must be non-negative');
    const linePaid = BigInt(net) + BigInt(tax);
    caps.set(line.id, linePaid);
    paid += linePaid;
    totalQuantity += BigInt(line.quantity);
    const value = gross.get(line.id) ?? { numerator: linePaid, denominator: 1n };
    const divisor = value.denominator * BigInt(line.quantity);
    if (gross.has(line.id)) {
      const difference = value.numerator - linePaid * value.denominator;
      if ((difference < 0n ? -difference : difference) > divisor) {
        throw new RangeError('Unrounded gross must be within one minor unit per unit of the line\'s paid figure');
      }
    }
    units.set(line.id, { numerator: value.numerator, denominator: divisor });
    let gcd = denominator, remainder = divisor;
    while (remainder !== 0n) [gcd, remainder] = [remainder, gcd % remainder];
    denominator = denominator / gcd * divisor;
  }
  const { paidMinor, refundedMinor } = unrounded;
  if (paidMinor !== undefined) {
    if (!Number.isSafeInteger(paidMinor) || paidMinor < 0
      || BigInt(paidMinor) < paid - totalQuantity || BigInt(paidMinor) > paid + totalQuantity) {
      throw new RangeError('Paid line money must be a safe integer within one minor unit per unit of the lines\' paid figures');
    }
    paid = BigInt(paidMinor);
  }
  if (refundedMinor !== undefined && (!Number.isSafeInteger(refundedMinor) || refundedMinor < 0 || BigInt(refundedMinor) > paid)) {
    throw new RangeError('Earlier line refunds must be a safe integer between zero and the paid amount');
  }
  let complete = true;
  for (const { orderLineId, totalMinor } of refunds.flatMap((refund) => refund.lines)) {
    if (totalMinor === undefined) { complete = false; continue; }
    if (!Number.isSafeInteger(totalMinor)) throw new RangeError('Earlier refund line amounts must be safe integers');
    const amount = BigInt(totalMinor);
    const left = (caps.get(orderLineId) ?? 0n) - (amount < 0n ? -amount : amount);
    caps.set(orderLineId, left > 0n ? left : 0n);
  }
  if (result.priced.length === 0) return result;

  const quantities = new Map(result.priced.map((line) => [line.orderLineId, line.quantity]));
  const weights = new Map<string, bigint>();
  let before = 0n;
  let exactGross = 0n;
  let last = true;
  for (const { orderLineId, refundedQuantity, refundableQuantity } of available) {
    const unit = units.get(orderLineId);
    if (!unit) continue;
    const scaled = unit.numerator * (denominator / unit.denominator);
    const quantity = quantities.get(orderLineId) ?? 0;
    before += BigInt(refundedQuantity) * scaled;
    weights.set(orderLineId, BigInt(quantity) * scaled);
    exactGross += BigInt(refundedQuantity + refundableQuantity) * scaled;
    if (quantity !== refundableQuantity) last = false;
  }
  const selected = [...weights.values()].reduce((sum, weight) => sum + weight, 0n);
  const excess = exactGross > paid * denominator ? exactGross - paid * denominator : 0n;
  // A nonempty selection means at least one unit was outstanding before this refund.
  const beforeFloor = (before > excess ? before - excess : 0n) / denominator;
  const already = refundedMinor === undefined ? (beforeFloor < paid ? beforeFloor : paid) : BigInt(refundedMinor);
  const remaining = paid - already;
  let refund = remaining;
  if (!last) {
    // Without refundedMinor the earlier refunds are taken to be T(before), so a minimum would pay past it (#2686).
    const minimum = refundedMinor !== undefined && selected > 0n && remaining > 0n ? 1n : 0n;
    const difference = (before + selected > excess ? before + selected - excess : 0n) / denominator - already;
    refund = difference < minimum ? minimum : difference > remaining ? remaining : difference;
  }

  if (complete && emptying.length) {
    const amounts = new Map<string, bigint>();
    let floorSum = 0n;
    for (const orderLineId of emptying) {
      const cap = caps.get(orderLineId)!;
      amounts.set(orderLineId, cap);
      floorSum += cap;
    }
    if (refund >= floorSum) {
      const open = result.priced.filter(({ orderLineId }) => !amounts.has(orderLineId));
      return splitRefund(result, weights, refund - floorSum, caps, open, amounts);
    }
  }
  return splitRefund(result, weights, refund, complete ? caps : undefined);
}

function splitRefund(result: PricedRefund, weights: Map<string, bigint>, refund: bigint, caps: Map<string, bigint> | undefined,
  open = result.priced, amounts = new Map<string, bigint>()): PricedRefund {
  const selected = open.reduce((sum, line) => sum + weights.get(line.orderLineId)!, 0n);
  const totalWeight = selected || BigInt(open.length);
  let leftover = refund;
  const shares = open.map((line) => {
    const weight = selected === 0n ? 1n : weights.get(line.orderLineId)!;
    const product = refund * weight;
    const share = product / totalWeight;
    leftover -= share;
    return { line, share, remainder: product % totalWeight };
  });
  // Stable sort preserves request order for equal remainders without reordering priced.
  shares.sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : 0);
  let over = open.length ? 0n : leftover;
  for (const { line: { orderLineId }, share } of shares) {
    const total = (amounts.get(orderLineId) ?? 0n) + share + (leftover > 0n ? 1n : 0n);
    if (leftover > 0n) leftover--;
    const cap = caps?.get(orderLineId) ?? total;
    if (total > cap) over += total - cap;
    amounts.set(orderLineId, total > cap ? cap : total);
  }
  if (over > 0n) {
    // Each pass closes at least one line. When none remain, spill once across the original selection.
    const next = open.filter(({ orderLineId: id }) => amounts.get(id)! < caps!.get(id)!);
    return splitRefund(result, weights, over, next.length ? caps : undefined, next.length ? next : result.priced, amounts);
  }
  result.netMinor = 0;
  result.taxMinor = 0;
  result.totalMinor = 0;
  for (const line of result.priced) {
    line.totalMinor = Number(amounts.get(line.orderLineId)!);
    line.taxMinor = Math.min(line.taxMinor, line.totalMinor);
    line.netMinor = line.totalMinor - line.taxMinor;
    result.netMinor += line.netMinor;
    result.taxMinor += line.taxMinor;
    result.totalMinor += line.totalMinor;
  }
  return result;
}
