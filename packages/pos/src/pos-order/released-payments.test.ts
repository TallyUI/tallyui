// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { OrderPay } from '@tallyui/core';
import { createSaleDisplayPublisher } from '../customer-display/sale-display';
import { createOrderBuilder } from '../order/order-builder';
import { addOrderPayJournalCollection, createOrderPayStore, createOrderPayPush } from '../order-pay';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { renderReceiptHtml } from '../receipt-template/render-receipt';
import { receiptTemplateData } from '../receipt-template/template-data';
import { wcposSourceFromPosOrder } from '../receipt-template/wcpos/from-orders';
import { finalizeOrder } from './finalize';
import { needsAttention } from './needs-attention';
import type { PosOrderReleasedPayment } from './types';
import { uuidv7 } from './uuidv7';

const at = '2026-12-24T10:00:00.000Z', reference = 'pi_hidden', reason = 'Provider offline';
const hidden = /"release"|"releasedPayments"|Provider offline|pi_hidden|Private manager/;
const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
const id = builder.addPayment({ method: 'external', captureMode: 'server', paymentIntentId: reference, status: 'pending', amountMinor: 400 });
const before = builder.getSnapshot();
const approval = { reason, approvedBy: '7', approvedByName: 'Private manager', status: 'pending' } as const;
builder.releasePayment(id, { ...approval, at });
const released = builder.getSnapshot(), unpaid = builder.snapshotWithout([id]).order;
builder.addPayment({ method: 'cash', amountMinor: 1000 });
const paid = builder.snapshotWithout([id]).order;
const row: PosOrderReleasedPayment = { id, amountMinor: 400, reference, ...approval, releasedAt: at };
const order = finalizeOrder(paid, { releasedPayments: [row] });

it('C8: no released payments omits the key even with an empty list', () => {
  expect(finalizeOrder(paid)).not.toHaveProperty('releasedPayments');
  expect(finalizeOrder(paid, { releasedPayments: [] })).not.toHaveProperty('releasedPayments');
});

it('C9: order-pay push requires a payment-free snapshot and sends no release data', async () => {
  expect(released.payments[0].release).toBeDefined();
  expect(() => finalizeOrder(released, { forPush: true })).toThrow('finalize: the push form takes no payments');
  const db = await createRxDatabase({ name: 'release' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const push = vi.fn<NonNullable<OrderPay['push']>>().mockResolvedValue({ kind: 'retry', reason: 'payment_in_motion' });
    const till = createOrderPayPush({
      ...createOrderPayStore(await addOrderPayJournalCollection(db)), outboxRoute: { attached: () => true },
      context: { connectorId: 'shop', baseUrl: 'https://shop.test', headers: {} }, orderPay: { push }, settle: { cancel: vi.fn() },
      deviceId: 'till', now: () => at,
    });
    await till.push({ sale: unpaid, online: true });
    const { envelope, local } = push.mock.calls[0][1];
    expect(envelope?.payload.payments).toEqual([]);
    expect(JSON.stringify(envelope)).not.toMatch(hidden);
    expect(local).not.toHaveProperty('releasedPayments');
  } finally { await db.remove(); }
});

it('C10: receipts, print templates and customer display omit the release details', () => {
  const config = { storeName: 'Shop' }, receipt = buildReceiptDataFromPosOrder(order, config);
  expect(receipt.payments).toHaveLength(1);
  const { releasedPayments, ...without } = order;
  expect(releasedPayments).toEqual([row]);
  expect(receipt).toEqual(buildReceiptDataFromPosOrder(without, config));
  expect(JSON.stringify([receipt, receiptTemplateData(receipt), renderReceiptHtml(receipt), wcposSourceFromPosOrder(order, config)])).not.toMatch(hidden);
  const link = { showCart: vi.fn(), showPayment: vi.fn(), close: vi.fn() };
  const display = createSaleDisplayPublisher(link);
  display.update({ order: before, stage: { kind: 'cart' } });
  display.update({ order: released, stage: { kind: 'cart' } });
  display.update({ order: paid, stage: { kind: 'receipt', order: paid, posOrder: order } });
  expect(link.showPayment).toHaveBeenCalled();
  expect(link.showPayment).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'declined' }));
  expect(JSON.stringify([link.showCart.mock.calls, link.showPayment.mock.calls])).not.toMatch(hidden);
  display.close();
});

it('C12: released payments alone do not need attention', () => {
  expect(order.releasedPayments).toEqual([row]);
  expect(needsAttention([order])).toEqual([]);
});
