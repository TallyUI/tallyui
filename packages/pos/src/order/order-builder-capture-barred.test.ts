import { describe, expect, it, vi } from 'vitest';
import { createOrderBuilder } from './order-builder';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };
const serverLeg = { method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending' } as const;

describe('barPaymentCapture', () => {
  it.each([{ ...serverLeg, captureMode: 'manual' }, { ...serverLeg, status: 'captured' }, { ...serverLeg, locked: true, storePaymentId: 's1' }] as const)(
    'refuses an ineligible leg: %j', leg => {
      const builder = createOrderBuilder(options);
      expect(builder.barPaymentCapture(builder.addPayment(leg))).toBe(false);
      expect(builder.getSnapshot().payments[0].captureBarred).toBeUndefined();
    });

  it('refuses an unknown id', () => {
    expect(createOrderBuilder(options).barPaymentCapture('missing')).toBe(false);
  });

  it('bars a pending server leg and emits only on the first write', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(serverLeg);
    const listener = vi.fn();
    const subscription = builder.order$.subscribe(listener);
    listener.mockClear();
    expect(builder.barPaymentCapture(id)).toBe(true);
    expect(builder.getSnapshot().payments[0].captureBarred).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(builder.barPaymentCapture(id)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });
});

describe('liftPaymentCaptureBar', () => {
  const captured = { ...serverLeg, status: 'captured', paymentIntentId: 'pi_hold' } as const;
  const reopened = { ...captured, reopened: true } as const;

  it.each([
    { ...captured, status: 'pending' }, captured,
    { ...reopened, locked: true, storePaymentId: 's1' }, { ...reopened, status: 'voided' },
    { ...serverLeg, reopened: true, status: 'captured' }, { ...reopened, captureMode: 'manual' },
  ] as const)('leaves an ineligible barred leg unchanged: %j', leg => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment({ ...leg, captureBarred: true });
    const listener = vi.fn();
    const subscription = builder.order$.subscribe(listener);
    listener.mockClear();
    expect(builder.liftPaymentCaptureBar(id)).toBe(false);
    expect(builder.getSnapshot().payments).toStrictEqual([{ ...leg, id, captureBarred: true }]);
    expect(listener).not.toHaveBeenCalled();
    subscription.unsubscribe();
  });

  it('refuses an unknown id and emits only when removing the bar', () => {
    const builder = createOrderBuilder(options);
    const id = builder.addPayment(reopened);
    expect(builder.barPaymentCapture(id)).toBe(true);
    const listener = vi.fn();
    const subscription = builder.order$.subscribe(listener);
    listener.mockClear();
    expect(builder.liftPaymentCaptureBar('missing')).toBe(false);
    expect(builder.getSnapshot().payments).toStrictEqual([{ ...reopened, id, captureBarred: true }]);
    expect(listener).not.toHaveBeenCalled();
    expect(builder.liftPaymentCaptureBar(id)).toBe(true);
    expect(builder.getSnapshot().payments).toStrictEqual([{ ...reopened, id }]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(builder.liftPaymentCaptureBar(id)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });
});
