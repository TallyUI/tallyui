// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { payloadShapeErrors } from '@tallyui/core/server';
import { createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { uuidv7 } from './uuidv7';

function sale(leg: { id?: string; captureMode: string; paymentIntentId?: string } = { id: uuidv7(), captureMode: 'server', paymentIntentId: 'pi_1' }) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  const legId = builder.addPayment({ ...leg, method: 'external', amountMinor: 500 });
  const cashId = builder.addPayment({ method: 'cash', amountMinor: 500 });
  let counter = 0;
  const newId = vi.fn(() => '00000000-0000-7000-8000-00000000000' + ++counter);
  return { legId, cashId, newId, finalize: () => finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 }, newId }) };
}

it('SF1 keeps the collected server id and intent but gives cash a fresh id', () => {
  const { legId, cashId, newId, finalize } = sale();
  const [server, cash] = finalize().payments;
  expect(server).toMatchObject({ id: legId, captureMode: 'server', paymentIntentId: 'pi_1' });
  expect(newId).toHaveReturnedWith(cash.id);
  expect(cash.id).not.toBe(cashId);
  expect(cash).not.toHaveProperty('captureMode');
  expect(cash).not.toHaveProperty('paymentIntentId');
});

it('SF2 gives a device leg a fresh id, storing its mode but never its intent', () => {
  const { newId, finalize } = sale({ captureMode: 'device', paymentIntentId: 'pi_device' });
  const [device] = finalize().payments;
  expect(newId).toHaveReturnedWith(device.id);
  expect(device).toHaveProperty('captureMode', 'device');
  expect(device).not.toHaveProperty('paymentIntentId');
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

it('N4 keeps the server leg without its NUL intent and produces a valid payload', () => {
  const { legId, finalize } = sale({ id: uuidv7(), captureMode: 'server', paymentIntentId: 'pi_\u00001' });
  const finalized = finalize();
  const [server] = finalized.payments;
  expect(server).toMatchObject({ id: legId, captureMode: 'server' });
  expect(server).not.toHaveProperty('paymentIntentId');
  expect(payloadShapeErrors(toOrderCreateEnvelope(finalized, 'device-1').payload)).toEqual([]);
});

it.each<[string, unknown, string | undefined]>([
  ['no mode', undefined, undefined], ['null', null, undefined], ['by hand', 'manual', undefined], ['a reader', 'device', 'device'],
  ['a mode the till does not know', 'gateway', 'gateway'], ['a mode that is no text', 12, 'unknown'], ['a mode that is too long', 'x'.repeat(33), 'unknown'],
])('SF6 %s: only a mode other than by hand is stored, without an intent', (_name, captureMode, kept) => {
  const [leg] = sale({ captureMode: captureMode as string, paymentIntentId: 'pi_1' }).finalize().payments;
  if (kept === undefined) expect(leg).not.toHaveProperty('captureMode');
  else expect(leg).toHaveProperty('captureMode', kept);
  expect(leg).not.toHaveProperty('paymentIntentId');
});

it('SF7 payments of different modes in one sale each keep their own', () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  const id = builder.addPayment({ id: uuidv7(), method: 'external', captureMode: 'server', paymentIntentId: 'pi_1', amountMinor: 400 });
  builder.addPayment({ method: 'external', captureMode: 'device', amountMinor: 300 });
  builder.addPayment({ method: 'external', captureMode: 'manual', amountMinor: 200 });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  const { payments } = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } });
  expect(payments[0]).toMatchObject({ id, captureMode: 'server', paymentIntentId: 'pi_1' });
  expect(payments.map(({ captureMode }) => captureMode)).toEqual(['server', 'device', undefined, undefined]);
});
