// @vitest-environment node
import type { ServerCapabilities } from '@tallyui/core';
import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import type { Payment } from '../order/types';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';

// ADR-107: 10.00 = 6.00 cash taken at 08:00 + 4.00 card taken at 10:00, completed at 10:00.
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const takenAt = '2026-12-29T08:00:00.000Z', later = '2026-12-29T10:00:00.000Z', sessionId = uuid(8);
const plain: ServerCapabilities = { orderCreate: 14 }, declared: ServerCapabilities = { ...plain, paymentWithoutSession: 1 };
const register = { sessionId, registerId: 'register' }, outside = { noSessionRegisterId: 'register' };
function sale(capabilities: ServerCapabilities, facts: { sessionId?: string; registerId?: string }, first: Partial<Payment>) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ id: uuid(5), method: 'cash', amountMinor: 600, tenderedMinor: 600, changeMinor: 0, status: 'captured', takenAt, ...first });
  builder.addPayment({ id: uuid(6), method: 'external', amountMinor: 400, status: 'captured', takenAt: later, ...(facts.sessionId ? { sessionId: facts.sessionId } : {}) });
  let next = 0;
  // The builder makes the sale id from the clock; every other value is fixed.
  const order = { ...finalizeOrder(builder.getSnapshot(), { capabilities, now: new Date(later), newId: () => `id-${++next}`, ...facts }), saleId: 'sale' };
  return { order, stored: JSON.stringify(order), sent: JSON.stringify(toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 14 })) };
}

it('PW23: an app without registers stores and sends the same with the capability', () => {
  const before = sale(plain, {}, {}), after = sale(declared, {}, {});
  expect([after.stored, after.sent]).toEqual([before.stored, before.sent]);
  expect(after.stored + after.sent).not.toMatch(/sentWithoutSession|noSession/);
});

it('PW24: without the capability the sale is stored and sent as before', () => {
  const { stored, sent } = sale(plain, register, outside);
  expect(stored + sent).not.toMatch(/sentWithoutSession|"noSession"/);
});

it('with the capability only the payment taken without a session is marked and sent so', () => {
  const { order, sent } = sale(declared, register, outside);
  expect(order.payments.map((payment) => payment.sentWithoutSession)).toEqual([true, undefined]);
  expect(JSON.parse(sent).payload.payments.map((payment: { noSession?: true }) => payment.noSession)).toEqual([true, undefined]);
});

it.each<[string, Partial<Payment>]>([['has a session', { ...outside, sessionId }], ['has no time', { ...outside, takenAt: undefined }], ['has no such mark', {}]])(
  'PW24: a payment that %s is not marked', (_, first) => {
    const { stored, sent } = sale(declared, register, first);
    expect(stored + sent).not.toMatch(/sentWithoutSession|"noSession"/);
  });

it('PW25: a sale finished before the update is stored and sent byte for byte as it was', () => {
  const { stored, sent } = sale(plain, register, outside);
  // Printed by the code before ADR-107.
  expect(stored).toBe('{"id":"id-1","saleId":"sale","createdAt":"2026-12-29T10:00:00.000Z","updatedAt":"2026-12-29T10:00:00.000Z","commandId":"id-3","syncStatus":"pending","currency":"EUR","pricesIncludeTax":true,"lines":[{"id":"id-2","productId":"item","name":"Item","sku":"","quantity":1,"unitPriceMinor":1000,"discountMinor":0,"netMinor":1000,"taxLines":[{"ratePpm":0,"taxMicros":"0"}]}],"payments":[{"id":"019965af-0000-7000-8000-000000000005","method":"cash","amountMinor":600,"tenderedMinor":600,"changeMinor":0,"takenAt":"2026-12-29T08:00:00.000Z","noSessionRegisterId":"register"},{"id":"019965af-0000-7000-8000-000000000006","method":"external","amountMinor":400,"takenAt":"2026-12-29T10:00:00.000Z","sessionId":"019965af-0000-7000-8000-000000000008"}],"subtotalMinor":1000,"discountMinor":0,"taxMinor":0,"totalMinor":1000,"taxRounding":{"granularity":"per_order","mode":"half_away_from_zero"},"display":{"currency":"EUR","exponent":2,"taxInclusive":true,"subtotalMinor":1000,"discountMinor":0,"taxMinor":0,"totalMinor":1000,"lines":[{"lineId":"id-2","amountMinor":1000,"discounts":[]}],"orderDiscountMinor":0},"taxByRate":[{"ratePpm":0,"netMinor":1000,"amountMinor":0,"grossMinor":1000}],"customer":null,"registerId":"register","noSessionTakenAt":"2026-12-29T08:00:00.000Z","otherSessionTakenAt":"2026-12-29T10:00:00.000Z"}');
  expect(sent).toBe('{"id":"id-3","type":"order.create","version":4,"createdAt":"2026-12-29T10:00:00.000Z","deviceId":"device","attempt":1,"payload":{"clientOrderId":"id-1","createdAt":"2026-12-29T10:00:00.000Z","currency":"EUR","pricesIncludeTax":true,"lines":[{"clientLineId":"id-2","variantId":"item","title":"Item","quantity":1,"unitPriceMinor":1000}],"payments":[{"clientPaymentId":"019965af-0000-7000-8000-000000000005","method":"cash","amountMinor":600,"tenderedMinor":600,"changeMinor":0},{"clientPaymentId":"019965af-0000-7000-8000-000000000006","method":"external","amountMinor":400}],"subtotalMinor":1000,"taxMinor":0,"totalMinor":1000,"display":{"currency":"EUR","exponent":2,"taxInclusive":true,"subtotalMinor":1000,"discountMinor":0,"taxMinor":0,"totalMinor":1000,"lines":[{"clientLineId":"id-2","amountMinor":1000,"discounts":[]}],"orderDiscountMinor":0},"taxByRate":[{"ratePpm":0,"netMinor":1000,"taxMinor":0,"grossMinor":1000}],"customer":null,"registerId":"register"}}');
});

it('PW28: a resend builds the same command', () => {
  const { order, sent } = sale(declared, register, outside);
  expect(JSON.stringify(toOrderCreateEnvelope(structuredClone(order), 'device', 1, { maxVersion: 14 }))).toBe(sent);
});
