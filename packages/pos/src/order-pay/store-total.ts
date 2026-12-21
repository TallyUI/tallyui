import type { StoreOrder } from '@tallyui/core';
import type { OrderPayJournalEntry } from './types';

/** Ruling D: the store charged a different total, so nothing is recorded until a store read. */
export function markStoreTotalDiffers(entry: OrderPayJournalEntry): OrderPayJournalEntry {
  const { storeFigures: _figures, ...rest } = entry;
  return { ...rest, storeTotalDiffers: true };
}

/** Only a read of this store order in its currency clears the mark, and it keeps the store's figures. */
export function clearStoreTotalDiffers(entry: OrderPayJournalEntry, read: StoreOrder | undefined): OrderPayJournalEntry {
  if (!read || read.id !== entry.storeOrderId || read.currency !== entry.currency) return entry;
  const { storeTotalDiffers: _mark, ...rest } = entry;
  return { ...rest, storeFigures: {
    totalMinor: read.totalMinor, taxMinor: read.taxMinor, discountMinor: read.discountMinor,
    couponCodes: read.coupons.map((c) => c.code),
  } };
}

/** Ruling D: the till never completes or prints such a sale from its own total. */
export function orderPayBlocksCompletion(entry: OrderPayJournalEntry | undefined, order: { totalMinor: number }): boolean {
  return entry?.storeTotalDiffers === true || (entry?.storeFigures !== undefined && entry.storeFigures.totalMinor !== order.totalMinor);
}
