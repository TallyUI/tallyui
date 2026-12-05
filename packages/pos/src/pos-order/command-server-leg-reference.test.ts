// @vitest-environment node
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { orderDraftSchema, restoreOrderDraft } from '../order/order-drafts';
import type { Order } from '../order/types';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { toOrderCreateEnvelope, toOrderUpdateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { reopenRefusedOrder } from './reopen';
import { posOrderCollection } from './schema';
import type { PosOrder, PosOrderPayment } from './types';
import { uuidv7 } from './uuidv7';

const taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
const server = { method: 'external', captureMode: 'server', paymentIntentId: 'pi_1' } as const;
const manual = { method: 'external', captureMode: 'manual', paymentIntentId: 'pi_manual', reference: 'manual-ref' } as const;
const cash = { method: 'cash', reference: 'cash-ref' } as const;

function sale(...legs: Omit<PosOrderPayment, 'id' | 'amountMinor'>[]): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'p1', name: 'Item', unitPrice: { amount: 100 * legs.length, currency: 'EUR' } });
  for (const { method } of legs) builder.addPayment({ method, amountMinor: 100 });
  const order = finalizeOrder(builder.getSnapshot(), { now: new Date('2026-11-17T10:00:00.000Z'), capabilities: { orderCreate: 9 } });
  return { ...order, payments: order.payments.map((payment, index) => ({ ...payment, ...legs[index] })) };
}

it('R1 sends a server leg’s PaymentIntent as its reference', () => {
  const { payload } = toOrderCreateEnvelope(sale(server), 'device-1');
  expect(payload.payments[0].reference).toBe('pi_1');
});

it('R2 prefers the PaymentIntent without rewriting the stored reference', () => {
  const order = sale({ ...server, reference: 'auth-77' });
  expect(toOrderCreateEnvelope(order, 'device-1').payload.payments[0].reference).toBe('pi_1');
  expect(order.payments[0].reference).toBe('auth-77');
});

it('R3 keeps or omits a server reference when there is no PaymentIntent', () => {
  const leg = { method: 'external', captureMode: 'server' } as const;
  const { payload } = toOrderCreateEnvelope(sale({ ...leg, reference: 'auth-77' }, leg), 'device-1');
  expect(payload.payments[0].reference).toBe('auth-77');
  expect(payload.payments[1]).not.toHaveProperty('reference');
});

it('R4 keeps manual and cash references even when the manual leg has a PaymentIntent', () => {
  const { payload } = toOrderCreateEnvelope(sale(manual, cash), 'device-1');
  expect(payload.payments.map((payment) => payment.reference)).toEqual(['manual-ref', 'cash-ref']);
});

it('R5 changes only the server payment bytes in a mixed sale', () => {
  const order = sale(cash, manual, server);
  const { captureMode: _mode, ...withoutMode } = order.payments[2];
  const control = { ...order, payments: [...order.payments.slice(0, 2), withoutMode] };
  const actual = toOrderCreateEnvelope(order, 'device-1').payload.payments;
  const baseline = toOrderCreateEnvelope(control, 'device-1').payload.payments;
  expect(JSON.stringify(actual[0])).toBe(JSON.stringify(baseline[0]));
  expect(JSON.stringify(actual[1])).toBe(JSON.stringify(baseline[1]));
  expect(JSON.stringify(actual[2])).not.toBe(JSON.stringify(baseline[2]));
});

it('R6 pairs the store payment id with the server reference on order.update', () => {
  const order = sale(server);
  const reopened = { ...order, storeOrderId: '4711', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298',
    payments: [{ ...order.payments[0], storePaymentId: '21' }] };
  const { payload } = toOrderUpdateEnvelope(reopened, 'device-1');
  expect(payload.payments[0]).toMatchObject({ reference: 'pi_1', paymentId: '21' });
});

it('R6 carries a refused server leg’s PaymentIntent through reopening and finalizing', async () => {
  const db = await createRxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>({
    name: `reopen${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema }, register_sessions: registerSessionCreator() });
    const order = sale(server);
    await db.pos_orders.insert({ ...order, syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'Total mismatch' } });
    const id = await reopenRefusedOrder(order.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext });
    const saved: Order = JSON.parse((await db.order_drafts.findOne(id).exec())!.data);
    const restored = restoreOrderDraft(saved, { currency: saved.currency, taxContext });
    const successor = finalizeOrder(restored.getSnapshot(), { capabilities: { orderCreate: 9 } });
    expect(successor.payments[0].paymentIntentId).toBe('pi_1');
    expect(toOrderCreateEnvelope(successor, 'device-1').payload.payments[0].reference).toBe('pi_1');
  } finally {
    await db.remove();
  }
});

it('R7 builds identical bytes from the same stored row apart from attempt', () => {
  const order = sale({ ...server, reference: 'auth-77' });
  const first = toOrderCreateEnvelope(order, 'device-1', 1);
  const second = toOrderCreateEnvelope(order, 'device-1', 2);
  expect(JSON.stringify(second)).toBe(JSON.stringify({ ...first, attempt: 2 }));
});
