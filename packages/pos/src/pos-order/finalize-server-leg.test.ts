// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import type { Payment } from '../order/types';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder, type FinalizeOptions } from './finalize';
import { uuidv7 } from './uuidv7';

function sale(leg: Partial<Payment> = { id: uuidv7(), captureMode: 'server', paymentIntentId: 'pi_1' }, localWarnings?: FinalizeOptions['localWarnings']) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  const legId = builder.addPayment({ ...leg, method: 'external', amountMinor: 500 });
  const cashId = builder.addPayment({ method: 'cash', amountMinor: 500 });
  let counter = 0;
  const newId = vi.fn(() => '00000000-0000-7000-8000-00000000000' + ++counter);
  return { legId, cashId, newId, finalize: () => finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 }, newId, localWarnings }) };
}

it('SF1 keeps the collected server id and intent but gives cash a fresh id', () => {
  const { legId, cashId, newId, finalize } = sale();
  const [server, cash] = finalize().payments;
  expect(server).toMatchObject({ id: legId, captureMode: 'server', paymentIntentId: 'pi_1' });
  expect(newId).toHaveReturnedWith(cash.id);
  expect(cash.id).not.toBe(cashId);
  expect(cash).not.toHaveProperty('captureMode');
  expect(cash).not.toHaveProperty('paymentIntentId');
  expect(cash).not.toHaveProperty('legacyLegId');
});

it('SF2 gives a device leg a fresh id without storing its mode or intent', () => {
  const { newId, finalize } = sale({ captureMode: 'device', paymentIntentId: 'pi_device' });
  const [device] = finalize().payments;
  expect(newId).toHaveReturnedWith(device.id);
  expect(device).not.toHaveProperty('captureMode');
  expect(device).not.toHaveProperty('paymentIntentId');
  expect(device).not.toHaveProperty('legacyLegId');
});

it('SF3 refuses a non-UUID server leg id', () => {
  expect(sale({ id: 'leg-1', captureMode: 'server' }).finalize).toThrow(/server-capture payment needs a UUID id/);
});

it('SF4 sends the collected server id without the local capture fields', () => {
  const { legId, finalize } = sale();
  const envelope = toOrderCreateEnvelope(finalize(), 'device-1');
  expect(envelope.payload.payments[0].clientPaymentId).toBe(legId);
  expect(JSON.stringify(envelope)).not.toContain('captureMode');
  expect(JSON.stringify(envelope)).not.toContain('paymentIntentId');
});

it('SF5 keeps a server id and mode without inventing an intent', () => {
  const { legId, finalize } = sale({ id: uuidv7(), captureMode: 'server' });
  const [server] = finalize().payments;
  expect(server).toMatchObject({ id: legId, captureMode: 'server' });
  expect(server).not.toHaveProperty('paymentIntentId');
});

it('SL1f stores and sends the renewed id, retaining the till id only locally', () => {
  const serverPaymentId = uuidv7();
  const stored = sale({ id: 'leg-1', captureMode: 'server', serverPaymentId }, [{ code: 'payment_id_renewed', paymentId: 'leg-1' }]).finalize();
  expect(stored.payments[0]).toMatchObject({ id: serverPaymentId, legacyLegId: 'leg-1' });
  expect(stored.localWarnings).toEqual([{ code: 'payment_id_renewed', paymentId: serverPaymentId }]);
  const envelope = toOrderCreateEnvelope(stored, 'device-1');
  expect(envelope.payload.payments[0].clientPaymentId).toBe(serverPaymentId);
  expect(JSON.stringify(envelope)).not.toContain('leg-1');
});

it('SF6 keeps the old id only for a collect with no provider refs', () => {
  const leg = { id: 'leg-1', captureMode: 'server', status: 'captured', serverPaymentId: uuidv7() } as const;
  const partial = { chargedMinor: 400, status: 'captured', resolution: 'refunded', resolvedBy: 'cashier', resolvedAt: '2026-12-04T10:00:00Z' } as const;
  const [server] = sale({ ...leg, partial: { ...partial, providerRefs: { id: 'pi_x' } } }).finalize().payments;
  expect(server.id).toBe(leg.serverPaymentId);
  expect(server).not.toHaveProperty('legacyLegId');
  expect(sale({ ...leg, partial: { ...partial, providerRefs: {} } }).finalize().payments[0].legacyLegId).toBe(leg.id);
  expect(sale({ ...leg, id: 'x'.repeat(65) }).finalize().payments[0]).not.toHaveProperty('legacyLegId');
});

it('SL3f prefers the collected UUID to a stray serverPaymentId', () => {
  const id = uuidv7();
  const [server] = sale({ id, captureMode: 'server', serverPaymentId: uuidv7() }).finalize().payments;
  expect(server.id).toBe(id);
  expect(server).not.toHaveProperty('legacyLegId');
});
