// @vitest-environment node
import { expect, it, onTestFinished, vi } from 'vitest';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { createOrderOutbox, type OrderOutboxOptions } from './order-outbox';

async function apply(options: Pick<OrderOutboxOptions, 'openSessionId'>, warning: 'uncertain' | 'failed' | 'none' = 'uncertain', sessionId?: string, orderSessionId: string | null = 'S', stamp?: string, noSession = false) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 300, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 300, sessionId, ...(noSession ? { noSessionRegisterId: 'register', takenAt: '2026-12-29T08:00:00.000Z' } : {}) });
  const order = { ...finalizeOrder(builder.getSnapshot(), noSession ? { capabilities: { orderCreate: 1, paymentWithoutSession: 1 } } : undefined), ...(orderSessionId === null ? {} : { sessionId: orderSessionId }), ...(stamp === undefined ? {} : { toCheckSessionId: stamp }) };
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder> }>({ name: `outbox${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  const { pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() });
  await collection.insert(order);
  const leg = { clientPaymentId: order.payments[0].id, paymentIntentId: 'pi_1' };
  const outbox = createOrderOutbox({ collection, deviceId: 'till', ...options, transport: { send: async (batch) => ({
    kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied', serverRefs: { orderId: 'store-order', totalMinor: order.totalMinor },
      ...(warning === 'none' ? {} : { warnings: [warning === 'failed' ? { ...leg, code: 'payment_capture_failed', holdReleased: true }
        : { ...leg, code: 'payment_capture_uncertain' }] }) })),
  }) } });
  onTestFinished(async () => { outbox.stop(); await db.remove(); });
  await outbox.flush();
  const stored = (await collection.findOne(order.id).exec())!.toJSON();
  expect(stored.syncStatus).toBe('applied');
  return stored;
}

it('TC1 carries a late uncertain leg to the open session', async () => {
  expect((await apply({ openSessionId: () => 'T' })).toCheckSessionId).toBe('T');
});

it('TC2 leaves a leg in its own open session', async () => {
  expect(await apply({ openSessionId: () => 'S' })).not.toHaveProperty('toCheckSessionId');
});

it.each([() => undefined, async () => undefined])('TC3 applies without a carry when no session is open (%#)', async (openSessionId) => {
  expect(await apply({ openSessionId })).not.toHaveProperty('toCheckSessionId');
});

it('TC4 does not carry a failed capture', async () => {
  expect(await apply({ openSessionId: () => 'T' }, 'failed')).not.toHaveProperty('toCheckSessionId');
});

it('TC5 applies without a carry when the lookup is absent or throws', async () => {
  expect(await apply({})).not.toHaveProperty('toCheckSessionId');
  expect(await apply({ openSessionId: () => { throw new Error('lookup failed'); } })).not.toHaveProperty('toCheckSessionId');
});

it('TC6 carries an earlier leg even if the order belongs to the open session', async () => {
  expect((await apply({ openSessionId: () => 'S' }, 'uncertain', 'P')).toCheckSessionId).toBe('S');
});

it('TC7 applies a warning-free answer without looking up the open session', async () => {
  const openSessionId = vi.fn(() => 'T');
  expect(await apply({ openSessionId }, 'none')).not.toHaveProperty('toCheckSessionId');
  expect(openSessionId).not.toHaveBeenCalled();
});

it('TC14 does not carry a late sale that has no session', async () => {
  expect(await apply({ openSessionId: () => 'T' }, 'uncertain', undefined, null)).not.toHaveProperty('toCheckSessionId');
});

it('TC15 never moves an existing carry', async () => {
  expect((await apply({ openSessionId: () => 'T' }, 'uncertain', undefined, 'S', 'U')).toCheckSessionId).toBe('U');
});

it('R11: only a first failed capture stamps the answer time', async () => {
  const failed = await apply({}, 'failed');
  expect(failed.captureChangedAt).toBe(failed.updatedAt);
  expect(await apply({}, 'uncertain')).not.toHaveProperty('captureChangedAt');
  expect(await apply({}, 'none')).not.toHaveProperty('captureChangedAt');
});

it('PW18: carries an uncertain leg sent without a session to the open session, also when the sale is that session\'s', async () => {
  const stored = await apply({ openSessionId: () => 'S' }, 'uncertain', undefined, 'S', undefined, true);
  expect(stored.payments[0].sentWithoutSession).toBe(true);
  expect(stored.toCheckSessionId).toBe('S');
});
