import type { ReceiptLineItem } from './types';

export function receiptSavings(lines: {
  unitPriceMinor: number; regularUnitPriceMinor?: number; quantity: number; custom?: unknown; converted: boolean;
}[], discountMinor: number) {
  let complete = true;
  let saved = 0;
  const lineSavings = lines.map(({ unitPriceMinor, regularUnitPriceMinor, quantity, custom, converted }): ReceiptLineItem['savings'] => {
    if (quantity <= 0) return;
    if (converted || regularUnitPriceMinor === undefined) {
      if (converted || !custom) complete = false;
      return;
    }
    const amount = Math.max(0, regularUnitPriceMinor - unitPriceMinor) * quantity;
    saved += amount;
    const savedMinor = Math.round(amount);
    return savedMinor > 0 ? { regularUnitPriceMinor, savedMinor } : undefined;
  });
  const total = Math.round(Math.max(0, discountMinor + saved));
  return { lineSavings, totalSavedMinor: complete && total > 0 ? total : undefined };
}
