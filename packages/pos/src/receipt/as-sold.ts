import type { StoreOrder } from '@tallyui/core';

/**
 * Medusa shrinks live totals on return, including the price before discounts. Only the sold price after
 * discounts is known, so a restored line loses its discount row and the order loses its coupons.
 * Restore only when the sale matches the payments within rounding. Running this twice changes nothing.
 */
export function asSold(order: StoreOrder): StoreOrder {
  if (!order.lines.some((line) => (line.returnedQuantity ?? 0) > 0)
    || !order.lines.every((line) => line.soldTotalMinor !== undefined && line.soldTaxMinor !== undefined)) return order;

  let changed = false;
  const lines = order.lines.map((line) => {
    if (line.totalMinor === line.soldTotalMinor && line.taxMinor === line.soldTaxMinor) return line;
    changed = true;
    return {
      ...line, subtotalMinor: line.soldTotalMinor!, totalMinor: line.soldTotalMinor!,
      subtotalTaxMinor: line.soldTaxMinor!, taxMinor: line.soldTaxMinor!,
    };
  });
  if (!changed) return order;

  const taxLines = order.taxLines.map((row) => ({ ...row, amountMinor: 0 }));
  let missingSplit = false;
  let taxMinor = 0;
  let totalMinor = order.cashRoundingMinor ?? 0;
  const items = [...lines, ...order.fees, ...order.shipping];
  for (const item of items) {
    taxMinor += item.taxMinor;
    totalMinor += item.totalMinor + item.taxMinor;
    if (!item.taxLines?.length && item.taxMinor !== 0) {
      if (order.taxLines.length > 1) return order;
      if (order.taxLines.length === 1) taxLines[0]!.amountMinor += item.taxMinor;
      else missingSplit = true;
    }
    for (const tax of item.taxLines ?? []) {
      const row = taxLines.find((rate) => rate.ratePpm === tax.ratePpm && rate.code === tax.code);
      if (row) row.amountMinor += tax.amountMinor;
      else taxLines.push({ ...tax, label: tax.code ?? `${tax.ratePpm / 10000}%` });
    }
  }

  const paid = order.payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  const off = paid - totalMinor;
  // Rounding can explain one minor unit per row. More means the order includes something outside
  // the sale (an exchange or a charge for the return) or hasn't been paid in full.
  if (Math.abs(off) > items.length) return order;

  // Medusa rounds net plus tax once. With tax outside the prices, put the difference in tax.
  if (off !== 0 && !order.pricesIncludeTax && taxMinor > 0 && taxMinor + off >= 0) {
    let largest = taxLines[0];
    for (const row of taxLines) {
      if (!largest || row.amountMinor > largest.amountMinor) largest = row;
    }
    if (!largest || largest.amountMinor + off >= 0) {
      taxMinor += off;
      if (largest) largest.amountMinor += off;
    }
  }

  return {
    ...order, lines, taxMinor, totalMinor: paid, taxLines: missingSplit ? [] : taxLines,
    discountMinor: lines.reduce((sum, line) => sum + (line.subtotalMinor - line.totalMinor), 0),
    discountTaxMinor: lines.reduce((sum, line) => sum + (line.subtotalTaxMinor - line.taxMinor), 0),
    coupons: [],
  };
}
