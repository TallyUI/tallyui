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
