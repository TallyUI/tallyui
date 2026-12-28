import type { StoreOrder } from '@tallyui/core';

/**
 * Medusa shrinks live totals on return, including the price before discounts. Only the sold price after
 * discounts is known, so a restored line loses its discount row. Running this twice changes nothing.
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

  const taxLines = order.taxLines.map((row) => ({ ...row, amountMinor: 0 }));
  let missingSplit = false;
  let taxMinor = 0;
  let totalMinor = order.cashRoundingMinor ?? 0;
  for (const item of [...lines, ...order.fees, ...order.shipping]) {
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

  return {
    ...order, lines, taxMinor, totalMinor, taxLines: missingSplit ? [] : taxLines,
    discountMinor: lines.reduce((sum, line) => sum + (line.subtotalMinor - line.totalMinor), 0),
    discountTaxMinor: lines.reduce((sum, line) => sum + (line.subtotalTaxMinor - line.taxMinor), 0),
    coupons: changed ? [] : order.coupons,
  };
}
