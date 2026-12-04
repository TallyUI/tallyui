import { describe, expect, it } from 'vitest';
import { createOrderBuilder, type Payment } from '../order';
import { finalizeOrder } from './finalize';
import { receiptHold } from './receipt-hold';
import type { PosOrder } from './types';
import { uuidv7 } from './uuidv7';

const cash = { method: 'cash', amountMinor: 1200 };
const card = { method: 'external', methodId: 'card', amountMinor: 1200 };
const server = { ...card, id: uuidv7(), captureMode: 'server', status: 'captured' } as const;

function sale(...payments: Omit<Payment, 'id'>[]) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Blue shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
  for (const payment of payments) builder.addPayment(payment);
  const order = builder.getSnapshot();
  return { order, stored: finalizeOrder(order) };
}

describe('receiptHold', () => {
  it.each([
    { case: 'cash', payment: cash },
    { case: 'manual card', payment: { ...card, captureMode: 'manual' } },
    { case: 'device', payment: { ...card, captureMode: 'device' } },
    { case: 'unknown', payment: { ...card, captureMode: 'unknown' } },
  ])('a sale with no server-captured leg prints at once: $case', ({ payment }) => {
    const { order, stored } = sale(payment);
    expect(receiptHold(order, stored)).toBe('print');
  });

  const { order, stored } = sale(server);
  it.each([
    { case: 'null', answer: null },
    { case: 'undefined', answer: undefined },
    { case: 'pending', answer: stored },
  ])("a server-captured leg waits for the store's answer: $case", ({ answer }) => {
    expect(receiptHold(order, answer)).toBe('wait');
  });

  it('a server-captured leg prints once the store applied the order', () => {
    const applied = { ...stored, syncStatus: 'applied' } as const;
    expect(receiptHold(order, applied)).toBe('print');
    expect(receiptHold(order, { ...applied, warnings: [{ code: 'payment_capture_uncertain', clientPaymentId: order.payments[0].id, paymentIntentId: '' }] })).toBe('not_paid');
  });

  it.each([
    { code: 'payment_capture_failed', holdReleased: true },
    { code: 'payment_capture_uncertain' },
  ] as const)('a capture the store could not make is not paid: $code', (warning) => {
    const warnings = [{ ...warning, clientPaymentId: order.payments[0].id, paymentIntentId: 'pi_1' }];
    expect(receiptHold(order, { ...stored, syncStatus: 'applied', warnings })).toBe('not_paid');
  });

  it('a refused order.create captured nothing', () => {
    expect(receiptHold(order, { ...stored, syncStatus: 'rejected' })).toBe('not_paid');
  });

  it('a split with a server-captured leg waits', () => {
    const split = sale({ ...cash, amountMinor: 800 }, { ...server, amountMinor: 400 });
    expect(receiptHold(split.order, split.stored)).toBe('wait');
  });

  it.each([{ status: 'failed' }, { status: 'voided' }] as const)('a server leg that took nothing does not hold the receipt: $status', ({ status }) => {
    const paid = sale(cash);
    const payments = [...paid.order.payments, { ...server, id: 'leg-card', status }];
    expect(receiptHold({ payments }, paid.stored)).toBe('print');
  });

  it('RH1: a reopened captured server leg waits until the store applies the order', () => {
    const reopened = sale({ ...server, reopened: true });
    expect(receiptHold(reopened.order, reopened.stored)).toBe('wait');
    expect(receiptHold(reopened.order, { ...reopened.stored, syncStatus: 'applied' })).toBe('print');
  });

  it.each(['payment_capture_failed', 'payment_capture_uncertain'])('RH2: a malformed %s warning is not paid', (code) => {
    const warnings = [{ code }] as unknown as PosOrder['warnings'];
    expect(receiptHold(order, { ...stored, syncStatus: 'applied', warnings })).toBe('not_paid');
  });

  it.each([
    { kind: 'non-array', raw: { code: 'payment_capture_failed' } },
    { kind: 'null entry', raw: [null] },
    { kind: 'string entry', raw: ['payment_capture_failed'] },
    { kind: 'numeric code', raw: [{ code: 123 }] },
  ])('RH3: a $kind fails closed', ({ raw }) => {
    const warnings = raw as unknown as PosOrder['warnings'];
    expect(receiptHold(order, { ...stored, syncStatus: 'applied', warnings })).toBe('not_paid');
  });

  it('RH4: a malformed capture warning does not hold a cash receipt', () => {
    const paid = sale(cash);
    const warnings = [{ code: 'payment_capture_failed' }] as unknown as PosOrder['warnings'];
    expect(receiptHold(paid.order, { ...paid.stored, syncStatus: 'applied', warnings })).toBe('print');
  });

  it.each([
    { code: 'payment_capture_failed', holdReleased: true },
    { code: 'payment_capture_uncertain' },
  ] as const)('RH5: $code holds a legacy reprint', (warning) => {
    const legacy = sale(card).stored;
    const warnings = [{ ...warning, clientPaymentId: legacy.payments[0].id, paymentIntentId: 'pi_1' }];
    const applied = { ...legacy, syncStatus: 'applied', warnings } as const;
    expect(receiptHold(applied, applied)).toBe('not_paid');
  });

  it.each([
    { kind: 'undefined', warnings: undefined },
    { kind: 'null', warnings: null as unknown as PosOrder['warnings'] },
    { kind: 'empty', warnings: [] },
    { kind: 'non-capture', warnings: [
      { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1000 },
      { code: 'insufficient_stock', variantId: 'blue', quantity: 1 },
    ] },
  ] satisfies { kind: string; warnings: PosOrder['warnings'] }[])('RH6: $kind warnings allow the applied receipt', ({ warnings }) => {
    expect(receiptHold(order, { ...stored, syncStatus: 'applied', warnings })).toBe('print');
  });

  it.each([
    { kind: 'nested', raw: [[{ code: 'payment_capture_failed' }]] },
    { kind: 'upper-case', raw: [{ code: 'PAYMENT_CAPTURE_FAILED' }] },
  ])('RH7: a $kind capture warning holds the applied receipt', ({ raw }) => {
    const warnings = raw as unknown as PosOrder['warnings'];
    expect(receiptHold(order, { ...stored, syncStatus: 'applied', warnings })).toBe('not_paid');
  });
});
