import { assert, expect, it } from 'vitest';
import type { StoreOrder } from '@tallyui/core';
import type { PosOrder } from '../pos-order/types';
import {
  applyOrderPayRecord, clearStoreTotalDiffers, markStoreTotalDiffers, orderPayBlocksCompletion,
  type OrderPayJournalEntry, type OrderPayRecord,
} from './index';

const now = '2026-12-21T11:00:00Z';
const record: OrderPayRecord = {
  attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: 'EUR', paidAt: now,
  readTotalMinor: 1000, storeTotalMinor: 900, paidMinor: 900, drawerMinor: 900,
  payments: [{ id: 'p1', method: 'cod', amountMinor: 900, drawer: true }],
};
const entry: OrderPayJournalEntry = {
  attemptId: 'attempt', saleId: 'sale', storeOrderId: '42', currency: 'EUR', record,
  readTotalMinor: 1000, drawerMethodIds: ['cod'], state: 'paid', openedAt: now, updatedAt: now,
};
const order: PosOrder = {
  id: 'local', saleId: 'sale', currency: 'EUR', sessionId: 's1', createdAt: now, updatedAt: now,
  lines: [], payments: [], customer: null, pricesIncludeTax: true, taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  subtotalMinor: 1000, discountMinor: 0, taxMinor: 167, totalMinor: 1000,
  commandId: 'command', syncStatus: 'pending', serverRefs: { orderId: '42', totalMinor: 1000 },
};
const read: StoreOrder = {
  id: '42', reference: '42', status: 'completed', placedAt: now, currency: 'EUR', pricesIncludeTax: true,
  customer: null, lines: [], fees: [], shipping: [], taxLines: [], refunds: [], payments: record.payments,
  coupons: [{ code: 'save10', discountMinor: 83, discountTaxMinor: 17 }],
  discountMinor: 83, discountTaxMinor: 17, taxMinor: 150, totalMinor: 900,
};

it('coupon on the page, then read', () => {
  const ctx = { openSessionId: 's1' };
  expect(applyOrderPayRecord(order, record, ctx)).toStrictEqual({ kind: 'store_total_differs', storeTotalMinor: 900 });
  expect(order.payments).toStrictEqual([]);
  const marked = markStoreTotalDiffers(entry);
  expect(marked).toStrictEqual({ ...entry, storeTotalDiffers: true });
  expect(orderPayBlocksCompletion(entry, order)).toBe(false);
  expect(orderPayBlocksCompletion(marked, order)).toBe(true);
  expect(orderPayBlocksCompletion(marked, read)).toBe(true);
  expect(clearStoreTotalDiffers(marked, undefined)).toBe(marked);
  expect(clearStoreTotalDiffers(marked, { ...read, id: '43' })).toBe(marked);
  expect(clearStoreTotalDiffers(marked, { ...read, currency: 'eur' })).toBe(marked);
  expect(marked.storeTotalDiffers).toBe(true);

  const cleared = clearStoreTotalDiffers(marked, read);
  expect(cleared).toStrictEqual({ ...entry, storeFigures: { totalMinor: 900, taxMinor: 150, discountMinor: 83, couponCodes: ['save10'] } });
  expect(orderPayBlocksCompletion(cleared, order)).toBe(true);
  const updated = { ...order, totalMinor: read.totalMinor, discountMinor: read.discountMinor, taxMinor: read.taxMinor };
  expect(orderPayBlocksCompletion(cleared, updated)).toBe(false);
  const applied = applyOrderPayRecord(updated, record, ctx);
  assert(applied.kind === 'applied');
  expect(applied.order.payments).toMatchObject([{ storePaymentId: 'p1', amountMinor: 900 }]);
  expect(markStoreTotalDiffers(cleared)).toStrictEqual({ ...entry, storeTotalDiffers: true });
  expect(cleared.storeFigures?.totalMinor).toBe(900);
});

it("never completes a sale from the till's own total", () => {
  const stored = { ...entry, storeFigures: { totalMinor: 900, taxMinor: 150, discountMinor: 83, couponCodes: ['save10'] } };
  expect(orderPayBlocksCompletion(stored, order)).toBe(true);
  expect(orderPayBlocksCompletion(stored, { totalMinor: 900 })).toBe(false);
  expect(orderPayBlocksCompletion(undefined, order)).toBe(false);
});
