import { describe, expect, it } from 'vitest';
import { createOrderBuilder } from '../order';
import { captureNotPaid } from './capture-not-paid';
import { finalizeOrder } from './finalize';
import type { PosOrder } from './types';

function sale(): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1200 });
  return finalizeOrder(builder.getSnapshot());
}

describe('captureNotPaid', () => {
  const capture = { clientPaymentId: 'leg-card', paymentIntentId: 'pi-1' };
  const failed = { ...capture, code: 'payment_capture_failed', holdReleased: true } as const;
  const uncertain = { ...capture, code: 'payment_capture_uncertain' } as const;
  it('BS1: a finalised server leg with a store capture failure is not paid', () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
    builder.addPayment({ id: '550e8400-e29b-41d4-a716-446655440000', method: 'external', captureMode: 'server', status: 'captured', paymentIntentId: 'pi-1', amountMinor: 1200 });
    const order = finalizeOrder(builder.getSnapshot());
    expect(captureNotPaid({ ...order, syncStatus: 'applied', warnings: [{ ...failed, clientPaymentId: order.payments[0].id }] })).toBe(true);
  });

  it.each<[PosOrder['syncStatus'], PosOrder['warnings'], boolean]>([
    ['applied', [failed], true],
    ['applied', [uncertain], true],
    ['applied', [{ code: 'customer_ignored', customerId: 'cus_1' }], false],
    ['applied', undefined, false],
    ['pending', [failed], false],
    ['rejected', [uncertain], false],
    ['applied', [{ code: 'payment_capture_failed', clientPaymentId: 'leg-card', holdReleased: true }] as PosOrder['warnings'], false],
  ])('%s with warnings %j returns %s', (syncStatus, warnings, expected) => {
    expect(captureNotPaid({ ...sale(), syncStatus, warnings })).toBe(expected);
  });
});
