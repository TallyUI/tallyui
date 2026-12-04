import { describe, expect, it } from 'vitest';
import { uuidv7 } from '../pos-order/uuidv7';
import type { TaxContext } from '../tax/types';
import { createOrderBuilder } from './order-builder';
import { restoreOrderDraft } from './order-drafts';
import type { Order } from './types';

const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 100000, getTaxRateCode: () => 'VAT' };
const options = { currency: 'EUR', taxContext };

function savedDraft() {
  const builder = createOrderBuilder(options);
  const id = builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' });
  expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
  return { id, saved: JSON.parse(JSON.stringify(builder.getSnapshot())) as Order };
}

describe('restoreOrderDraft payment intent', () => {
  it('SD3 restores only a UUID serverPaymentId on a non-UUID leg', () => {
    const builder = createOrderBuilder(options), serverPaymentId = uuidv7(), collected = uuidv7();
    const leg = { method: 'external', captureMode: 'server', amountMinor: 500 } as const;
    builder.addPayment({ ...leg, id: 'legacy', serverPaymentId });
    builder.addPayment({ ...leg, id: 'invalid', serverPaymentId: 'not-a-uuid' });
    builder.addPayment({ ...leg, id: collected, serverPaymentId });
    const saved: Order = JSON.parse(JSON.stringify(builder.getSnapshot()));
    const { payments } = restoreOrderDraft(saved, options).getSnapshot();
    expect(payments).toMatchObject([{ id: 'legacy', serverPaymentId }, { id: 'invalid' }, { id: collected }]);
    expect(payments[1]).not.toHaveProperty('serverPaymentId');
    expect(payments[2]).not.toHaveProperty('serverPaymentId');
  });

  it('SD1: keeps the id, capture mode and intent through a JSON round trip', () => {
    const { id, saved } = savedDraft();
    const { payments } = restoreOrderDraft(saved, options).getSnapshot();
    expect(payments).toMatchObject([{ id, captureMode: 'server', paymentIntentId: 'pi_1' }]);
  });

  it.each([0, 256])('SD2: drops an intent of length %i without dropping the leg', length => {
    const { id, saved } = savedDraft();
    saved.payments[0].paymentIntentId = 'x'.repeat(length);
    const { payments } = restoreOrderDraft(saved, options).getSnapshot();
    expect(payments).toMatchObject([{ id, captureMode: 'server' }]);
    expect(payments[0]).not.toHaveProperty('paymentIntentId');
  });
});
