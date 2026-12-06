import { describe, expect, it } from 'vitest';
import type { TaxContext } from '../tax/types';
import { createOrderBuilder } from './order-builder';
import { restoreOrderDraft } from './order-drafts';
import type { Order } from './types';

const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 100000, getTaxRateCode: () => 'VAT' };
const options = { currency: 'EUR', taxContext };

function savedDraft(captureBarred = false) {
  const builder = createOrderBuilder(options);
  const id = builder.addPayment({ method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' });
  expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
  if (captureBarred) expect(builder.barPaymentCapture(id)).toBe(true);
  return { id, saved: JSON.parse(JSON.stringify(builder.getSnapshot())) as Order };
}

describe('restoreOrderDraft payment intent', () => {
  it('N3: restores the server leg without its NUL intent', () => {
    const { id, saved } = savedDraft();
    saved.payments[0].paymentIntentId = 'pi_\u00001';
    const { payments } = restoreOrderDraft(saved, options).getSnapshot();
    expect(payments).toMatchObject([{ id, captureMode: 'server' }]);
    expect(payments[0]).not.toHaveProperty('paymentIntentId');
  });

  it('DR1: keeps a pending server leg capture-barred through a JSON round trip', () => {
    const { id, saved } = savedDraft(true);
    expect(restoreOrderDraft(saved, options).getSnapshot().payments).toMatchObject([{ id, status: 'pending', captureMode: 'server', captureBarred: true }]);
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
