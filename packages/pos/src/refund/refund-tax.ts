import { priceRefund, quantityUnits, refundableLines, roundRatio, type RefundableOrderLine, type EarlierRefund, type OrderRefundLine, type StoreOrderLine, type StoreOrderCharge, type UnroundedRefundBasis } from '@tallyui/core';
import { apportionSainteLague } from '../order/apportion';

export type PosRefundTaxRate = { code?: string; ratePpm: number; netMinor: number; taxMinor: number };
export type PosRefundTax = { taxMinor: number; rates?: PosRefundTaxRate[] };

/** ADR-097: refund tax follows each line's own rows, with a single-order-rate fallback or unassigned tax.
 * Rows are apportioned by Sainte-Laguë over the cumulative refunded tax. A shipping amount with no shipping lines, or outside what is left, records no tax (undefined). */
export function refundTaxOf(args: {
  lines: ReadonlyArray<RefundableOrderLine & Pick<StoreOrderLine, 'taxLines'>>;
  refunds: readonly EarlierRefund[];
  request: readonly OrderRefundLine[];
  /** The store's unrounded line values; passed to priceRefund (#2668). */
  unrounded?: UnroundedRefundBasis;
  /** Take part quantities, as priceRefund does (RefundQuantityOptions). */
  partQuantities?: boolean;
  /** The order's own per-rate rows (StoreOrder.taxLines), for the single-rate fallback. */
  orderTaxLines?: ReadonlyArray<{ code?: string; ratePpm: number }>;
  /** The store's own net and tax for each chosen line, from its quote. They replace the priced ones. */
  figures?: ReadonlyArray<{ orderLineId: string; netMinor: number; taxMinor: number }>;
  shipping?: { lines?: ReadonlyArray<Pick<StoreOrderCharge, 'totalMinor' | 'taxMinor' | 'taxLines'>>; refundableMinor: number; amountMinor: number };
}): PosRefundTax | undefined {
  const { lines, refunds, request, unrounded, partQuantities, orderTaxLines, shipping, figures } = args;
  const priced = priceRefund(lines, refunds, request, unrounded, { partQuantities });
  const shares = !figures ? priced.priced : priced.priced.map((share) => {
    const figure = figures.find((line) => line.orderLineId === share.orderLineId);
    // Only a line sold for less than 0 gives a figure below 0.
    const valid = (key: 'netMinor' | 'taxMinor') => figure && Number.isSafeInteger(figure[key]) && (figure[key] >= 0 || share[key] < 0);
    if (!figure || !valid('netMinor') || !valid('taxMinor')) throw new RangeError(`No usable figure for refund line ${share.orderLineId}`);
    return { ...share, netMinor: figure.netMinor, taxMinor: figure.taxMinor };
  });
  let taxMinor = shares.reduce((sum, share) => sum + share.taxMinor, 0);
  const available = refundableLines(lines, refunds, { partQuantities });
  const rates = new Map<string, PosRefundTaxRate>();
  const key = (row: { code?: string; ratePpm: number }) => JSON.stringify([row.code ?? '', row.ratePpm]);
  const single = orderTaxLines?.length && orderTaxLines.every((row) => key(row) === key(orderTaxLines[0])) ? orderTaxLines[0] : undefined;
  const usable = (rows: StoreOrderLine['taxLines'], tax: number): rows is NonNullable<StoreOrderLine['taxLines']> =>
    rows !== undefined && rows.length > 0 && tax >= 0
    && rows.every((row) => Number.isSafeInteger(row.amountMinor) && row.amountMinor >= 0)
    && rows.reduce((sum, row) => sum + row.amountMinor, 0) === tax;
  const add = (row: { code?: string; ratePpm: number }, netMinor: number, taxMinor: number) => {
    const existing = rates.get(key(row));
    if (existing) { existing.netMinor += netMinor; existing.taxMinor += taxMinor; }
    else rates.set(key(row), { ...(row.code === undefined ? {} : { code: row.code }), ratePpm: row.ratePpm, netMinor, taxMinor });
  };
  for (const share of shares) {
    const index = lines.findIndex((line) => line.id === share.orderLineId);
    const line = lines[index], rows = line.taxLines;
    // priceRefund's basis: sold figures win when present (medusapos#636).
    const basisTax = line.soldTaxMinor ?? line.taxMinor;
    if (usable(rows, basisTax)) {
      const k = quantityUnits(available[index].refundedQuantity);
      const cumulative = (units: bigint) => Number(roundRatio(units * BigInt(basisTax), quantityUnits(line.quantity), 'half_up'));
      const weights = rows.map((row) => BigInt(row.amountMinor));
      const before = apportionSainteLague(weights, cumulative(k), 0);
      const after = apportionSainteLague(weights, cumulative(k + quantityUnits(share.quantity)), 0);
      let deltas = rows.map((_, i) => after[i] - before[i]);
      if (deltas.reduce((sum, delta) => sum + delta, 0) !== share.taxMinor) {
        deltas = apportionSainteLague(deltas.map(BigInt), share.taxMinor, 0);
      }
      rows.forEach((row, i) => add(row, share.netMinor, deltas[i]));
    } else if (basisTax !== 0 && single) add(single, share.netMinor, share.taxMinor);
  }
  if (shipping) {
    const { lines: charges = [], refundableMinor, amountMinor } = shipping;
    const gross = charges.reduce((sum, line) => sum + line.totalMinor + line.taxMinor, 0);
    const totalTax = charges.reduce((sum, line) => sum + line.taxMinor, 0);
    const previous = gross - refundableMinor;
    if (amountMinor > 0 && gross > 0 && previous >= 0 && previous + amountMinor <= gross
      && Number.isSafeInteger(refundableMinor) && Number.isSafeInteger(amountMinor)
      && charges.every((line) => Number.isSafeInteger(line.totalMinor) && Number.isSafeInteger(line.taxMinor) && line.totalMinor >= 0 && line.taxMinor >= 0)) {
      const cumulative = (amount: number) => Number(roundRatio(BigInt(amount) * BigInt(totalTax), BigInt(gross), 'half_up'));
      const beforeTax = cumulative(previous), afterTax = cumulative(previous + amountMinor);
      const share = afterTax - beforeTax, netMinor = amountMinor - share;
      taxMinor += share;
      const rows = charges.flatMap((line, lineIndex) => (line.taxLines ?? []).map((row) => ({ ...row, lineIndex })));
      if (usable(rows, totalTax) && netMinor >= 0) {
        const weights = rows.map((row) => BigInt(row.amountMinor));
        const before = apportionSainteLague(weights, beforeTax, 0);
        const after = apportionSainteLague(weights, afterTax, 0);
        const lineWeights = charges.map((line) => BigInt(line.totalMinor));
        const netsBefore = apportionSainteLague(lineWeights, previous - beforeTax, 0);
        const netsAfter = apportionSainteLague(lineWeights, previous + amountMinor - afterTax, 0);
        rows.forEach((row, index) => add(row, netsAfter[row.lineIndex] - netsBefore[row.lineIndex], after[index] - before[index]));
      } else if (totalTax !== 0 && single) add(single, netMinor, share);
    } else if (amountMinor > 0) return undefined;
  }
  return rates.size ? { taxMinor, rates: [...rates.values()] } : { taxMinor };
}
