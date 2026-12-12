import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { expect, it } from 'vitest';
import { createOrderBuilder, orderDraftSchema } from '../order';
import { receiptPayBack } from '../receipt/build-receipt-data';
import { registerSessionCreator } from '../register/schemas';
import { finalizeOrder } from './finalize';
import { readHoldEndReason, sentPayments } from './pay-back';
import { terminalRefundOwedMinor } from './refund-due';
import { reopenRefusedOrder } from './reopen';
import { posOrderCollection, posOrderSchema } from './schema';
import type { PosOrderPayment } from './types';
import { uuidv7 } from './uuidv7';

const cancelled: PosOrderPayment = { id: uuidv7(), method: 'external', captureMode: 'server', paymentIntentId: 'pi_hold', amountMinor: 0, holdCancelledMinor: 100 };

it.each([
  ['cancelled', cancelled], ['released', { ...cancelled, holdEndReason: 'released' as const }],
])('H11: a %s hold is neither sent nor a pay-back or terminal refund', (_reason, payment) => {
  const row = { payments: [payment] };
  expect(sentPayments(row.payments)).toEqual([]);
  expect(receiptPayBack(row, { storeName: 'Till' })).toBeUndefined();
  expect(terminalRefundOwedMinor(row)).toBe(0);
});

it('H12: reopening a refused original with a cancelled hold refuses paid_back', async () => {
  const db = await createRxDatabase({ name: `cancelled${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const { orders, drafts, sessions } = await db.addCollections({ orders: posOrderCollection(), drafts: { schema: orderDraftSchema }, sessions: registerSessionCreator() });
    const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 }, builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 100 });
    const row = finalizeOrder(builder.getSnapshot());
    await orders.insert({ ...row, payments: [cancelled], syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
    await expect(reopenRefusedOrder(row.id, { orders, drafts, sessions, taxContext })).rejects.toMatchObject({ reason: 'paid_back' });
  } finally { await db.remove(); }
});

it.each<[Pick<PosOrderPayment, 'amountMinor' | 'holdCancelledMinor' | 'holdEndReason'>, string | undefined]>([
  [{ amountMinor: 0, holdCancelledMinor: 100 }, 'cancelled'],
  [{ amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'released' }, 'released'],
  [{ amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'cancelled' }, 'cancelled'],
  [{ amountMinor: 100 }, undefined],
  [{ amountMinor: 100, holdEndReason: 'released' }, undefined],
  [{ amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'other' as never }, 'cancelled'],
])('H33: readHoldEndReason(%j) returns %s', (input, expected) => {
  expect(readHoldEndReason(input)).toBe(expected);
});

it('H34: version 30 round-trips a released hold without declaring the field', async () => {
  expect(posOrderSchema.version).toBe(30);
  expect(posOrderSchema.properties.payments.items).not.toHaveProperty('additionalProperties');
  const db = await createRxDatabase({ name: `released${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const { orders } = await db.addCollections({ orders: posOrderCollection() });
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 100, currency: 'EUR' } });
    builder.addPayment({ id: uuidv7(), method: 'external', captureMode: 'server', paymentIntentId: 'pi_hold', amountMinor: 100 });
    const row = finalizeOrder(builder.getSnapshot());
    const released = { ...row, payments: [{ ...row.payments[0], amountMinor: 0, holdCancelledMinor: 100, holdEndReason: 'released' as const }] };
    await orders.insert(released);
    expect((await orders.findOne(row.id).exec())!.toJSON()).toStrictEqual(released);
  } finally { await db.remove(); }
});
