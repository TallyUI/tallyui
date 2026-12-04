// @vitest-environment node
import { expect, it, onTestFinished, vi } from 'vitest';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { OrderCreateEnvelope, OrderUpdateEnvelope } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { adminRejected, finalizeOrder, posOrderCollection, TALLY_ADMIN_REJECTED, uuidv7, type PosOrder } from '../pos-order';
import { createOrderOutbox, isRequeueableOrder, type OrderOutbox } from './order-outbox';
import type { CommandTransport } from './types';

const adminError = { code: 'platform_error', message: 'Sale refused',
  data: { platformCode: TALLY_ADMIN_REJECTED, platformMessage: 'Duplicate till sale' } };
const notFound = { code: 'platform_error', message: 'Missing item', data: { platformCode: 'NOT_FOUND' } };

it.each([
  { name: 'admin rejection', error: adminError, terminal: true },
  { name: 'reopened admin rejection', error: adminError, storeOrderId: 's1', terminal: true },
  { name: 'other platform refusal', error: notFound, terminal: false },
  { name: 'no platform data', error: { code: 'platform_error', message: 'Refused' }, terminal: false },
  { name: 'non-platform refusal', error: { ...adminError, code: 'store_configuration' }, terminal: false },
])('AR1 classifies a rejected sale: $name', ({ error, terminal, ...row }) => {
  const order = { ...row, syncStatus: 'rejected' as const, error };
  expect(adminRejected(order)).toBe(terminal);
  expect(isRequeueableOrder(order)).toBe(!terminal);
});

it('AR1 does not classify a pending sale as admin-rejected', () => {
  expect(adminRejected({ syncStatus: 'pending', error: adminError })).toBe(false);
});

async function flushRefusal(error: NonNullable<PosOrder['error']>) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 300, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 300 });
  const order = finalizeOrder(builder.getSnapshot());
  const send = vi.fn<CommandTransport<OrderCreateEnvelope | OrderUpdateEnvelope>['send']>(async batch => ({
    kind: 'results', results: batch.map(({ id }) => ({ id, status: 'rejected', error })),
  }));
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder> }>({ name: `outbox${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  let outbox: OrderOutbox | undefined;
  onTestFinished(async () => { outbox?.stop(); await db.remove(); });
  const { pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() });
  await collection.insert(order);
  outbox = createOrderOutbox({ collection, transport: { send }, deviceId: 'till' });
  await outbox.flush();
  outbox.stop();
  const read = async () => (await collection.findOne(order.id).exec())!.toJSON();
  return { order, outbox, read };
}

it('AR2 keeps the stored admin rejection unchanged on bulk and targeted requeue', async () => {
  const { order, outbox, read } = await flushRefusal(adminError);
  const refused = await read();
  expect(refused).toMatchObject({ commandId: order.commandId, syncStatus: 'rejected', error: adminError });
  await expect(outbox.requeue()).resolves.toBe(0);
  expect(await read()).toEqual(refused);
  await expect(outbox.requeue([order.id])).resolves.toBe(0);
  expect(await read()).toEqual(refused);
});

it('AR3 requeues a NOT_FOUND platform refusal under a new commandId', async () => {
  const { order, outbox, read } = await flushRefusal(notFound);
  expect(await read()).toMatchObject({ commandId: order.commandId, syncStatus: 'rejected', error: notFound });
  await expect(outbox.requeue([order.id])).resolves.toBe(1);
  const requeued = await read();
  expect(requeued.syncStatus).toBe('pending');
  expect(requeued.commandId).not.toBe(order.commandId);
});
