import { roundRatio } from '@tallyui/core';
import type { ReceiptLineItem } from './types';

export function receiptSavings(lines: {
  unitPriceMinor: number; regularUnitPriceMinor?: number; quantity: number; custom?: unknown; converted: boolean;
}[], discountMinor: number) {
  let complete = true;
  const scale = 1_000_000n;
  let saved = 0n;
  const lineSavings = lines.map(({ unitPriceMinor, regularUnitPriceMinor, quantity, custom, converted }): ReceiptLineItem['savings'] => {
    if (quantity <= 0) return;
    if (converted || regularUnitPriceMinor === undefined) {
      if (converted || !custom) complete = false;
      return;
    }
    const difference = Math.max(0, regularUnitPriceMinor - unitPriceMinor);
    const amount = BigInt(difference) * BigInt(Math.round(quantity * Number(scale)));
    saved += amount;
    const savedMinor = Number(roundRatio(amount, scale));
    return savedMinor > 0 ? { regularUnitPriceMinor, savedMinor } : undefined;
  });
  const total = Math.max(0, Number(roundRatio(BigInt(discountMinor) * scale + saved, scale)));
  return { lineSavings, totalSavedMinor: complete && total > 0 ? total : undefined };
}
