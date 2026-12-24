// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder } from './finalize';
import { uuidv7 } from './uuidv7';

function sale() {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  return builder;
}
it('C4 keeps the server capture id', () => {
  const builder = sale(), id = uuidv7();
  builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 1000, id });
  expect(finalizeOrder(builder.getSnapshot()).payments[0].id).toBe(id);
});
it('C8 mints an id for a legacy builder payment', () => {
  const builder = sale(), newId = vi.fn(() => uuidv7());
  const id = builder.addPayment({ method: 'cash', amountMinor: 1000 });
  const [payment] = finalizeOrder(builder.getSnapshot(), { newId }).payments;
  expect(payment.id).not.toBe(id);
  expect(newId).toHaveReturnedWith(payment.id);
});
it('C9 keeps a cash UUID without calling newId for it', () => {
  const builder = sale(), newId = vi.fn(() => uuidv7()), id = '00000000-0000-4000-8000-000000000001';
  builder.addPayment({ method: 'cash', amountMinor: 1000, id });
  expect(finalizeOrder(builder.getSnapshot(), { newId }).payments[0].id).toBe(id);
  expect(newId).toHaveBeenCalledTimes(3);
});
it('C10 rounding and reference warnings name the finished payment', () => {
  const builder = sale(), paymentId = builder.addPayment({ method: 'cash', amountMinor: 1002, id: uuidv7() });
  builder.addCashRounding({ paymentId, minor: 2 });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 17, cashRounding: true },
    localWarnings: [{ code: 'payment_reference_dropped', paymentId }] });
  expect(order.cashRoundings).toEqual([{ paymentId: order.payments[0].id, minor: 2 }]);
  expect(order.localWarnings).toEqual([{ code: 'payment_reference_dropped', paymentId: order.payments[0].id }]);
});
it('C11 refuses duplicate UUIDs', () => {
  const builder = sale(), id = builder.addPayment({ method: 'cash', amountMinor: 500, id: uuidv7() });
  expect(() => builder.addPayment({ method: 'external', amountMinor: 500, id })).toThrow('already on the order');
});
