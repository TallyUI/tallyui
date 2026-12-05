// @vitest-environment node
import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';

it("finalize and order.create never carry a line's stockPoolId", () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue', unitPrice: { amount: 1000, currency: 'EUR' }, stockPoolId: 'shirt' });
  builder.addPayment({ method: 'cash', amountMinor: 1000 });
  const posOrder = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } });
  expect(posOrder.lines[0]).not.toHaveProperty('stockPoolId');
  expect(JSON.stringify(toOrderCreateEnvelope(posOrder, 'device-1', 1, { maxVersion: 12 }))).not.toContain('stockPoolId');
});

it('G10: neither finalize nor order.create includes the draft-only unavailable mark', () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue', unitPrice: { amount: 1000, currency: 'EUR' }, unavailable: true });
  builder.addPayment({ method: 'cash', amountMinor: 1000 });
  expect(builder.getSnapshot().lineItems[0]).toHaveProperty('unavailable', true);
  const posOrder = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12 } });
  expect(posOrder.lines[0]).not.toHaveProperty('unavailable');
  expect(toOrderCreateEnvelope(posOrder, 'device-1', 1, { maxVersion: 12 }).payload.lines[0]).not.toHaveProperty('unavailable');
});
