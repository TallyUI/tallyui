import { describe, expect, it } from 'vitest';
import type { TaxContext } from '../tax/types';
import { createOrderBuilder } from './order-builder';

const taxContext: TaxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 100000, getTaxRateCode: () => 'VAT' };
const options = { currency: 'EUR', taxContext };
const serverLeg = { method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' } as const;

describe('setPaymentIntent', () => {
  it('N1: refuses a NUL intent and still accepts a valid intent afterward', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(serverLeg);
    expect(builder.setPaymentIntent(id, 'pi_\u00001')).toBe(false);
    expect(builder.getSnapshot().payments[0]).not.toHaveProperty('paymentIntentId');
    expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
    expect(builder.getSnapshot().payments[0].paymentIntentId).toBe('pi_1');
  });

  it('N2: refusing a NUL intent preserves the recorded intent', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(serverLeg);
    expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
    expect(builder.setPaymentIntent(id, 'pi_\u00001')).toBe(false);
    expect(builder.getSnapshot().payments[0].paymentIntentId).toBe('pi_1');
  });

  it('SB1: records one intent, accepts a repeat without a change and refuses a different intent', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(serverLeg);
    expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
    const recorded = builder.getSnapshot();
    expect(recorded.payments[0].paymentIntentId).toBe('pi_1');
    expect(builder.setPaymentIntent(id, 'pi_1')).toBe(true);
    expect(builder.getSnapshot()).toBe(recorded);
    expect(builder.setPaymentIntent(id, 'pi_2')).toBe(false);
    expect(builder.getSnapshot().payments[0].paymentIntentId).toBe('pi_1');
  });

  it.each([{ ...serverLeg, captureMode: 'device' }, { method: 'cash', amountMinor: 500 }] as const)(
    'SB2: refuses a non-server $method leg', leg => {
      const builder = createOrderBuilder(options);
      const id = builder.addPayment(leg);
      expect(builder.setPaymentIntent(id, 'pi_1')).toBe(false);
      expect(builder.getSnapshot().payments[0]).not.toHaveProperty('paymentIntentId');
    },
  );

  it('SB3: refuses empty and overlong intents but takes 255 characters', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(serverLeg);
    expect(builder.setPaymentIntent(id, '')).toBe(false);
    expect(builder.setPaymentIntent(id, 'x'.repeat(256))).toBe(false);
    expect(builder.getSnapshot().payments[0]).not.toHaveProperty('paymentIntentId');
    const longest = 'x'.repeat(255);
    expect(builder.setPaymentIntent(id, longest)).toBe(true);
    expect(builder.getSnapshot().payments[0].paymentIntentId).toBe(longest);
  });

  it('SB4: refuses a locked server leg', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment({ ...serverLeg, locked: true, storePaymentId: 's1' });
    expect(builder.setPaymentIntent(id, 'pi_1')).toBe(false);
    expect(builder.getSnapshot().payments[0]).not.toHaveProperty('paymentIntentId');
  });

  it('SB5: refuses an unknown leg id', () => {
    const builder = createOrderBuilder(options);
    expect(builder.setPaymentIntent('missing', 'pi_1')).toBe(false);
  });
});
