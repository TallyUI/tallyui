// @vitest-environment node
import { expect, it } from 'vitest';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope, toOrderUpdateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import type { PosOrder } from './types';

const createdAt = '2026-12-24T10:00:00.000Z';
function sale(quantity = 1, coupon = false, virtual = false): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  const lineId = builder.addLine({ productId: 'p', name: 'Coffee', quantity, unitPrice: { amount: 1000, currency: 'EUR' },
    ...(virtual ? { custom: true, virtual: true } : {}) });
  if (coupon) builder.setCoupons(['ten'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['ten', { couponId: 'promo', lines: [{ lineId, amountMinor: 10 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: 500, sessionId: 's-1' });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor - 500, sessionId: 's-2' });
  let n = 0;
  return { ...finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 16, decimalQuantity: 1 },
    now: new Date(createdAt), newId: () => 'id-' + ++n }), sessionId: 's-2' };
}
const send = (order: PosOrder, maxVersion?: number, virtual = false) =>
  toOrderCreateEnvelope(order, 'device', 1, { maxVersion, customLineFacts: virtual ? { virtual: true } : undefined });
const order = sale(), [first, second] = order.payments;
const same = (input: PosOrder) => expect(JSON.stringify(send(input, 17))).toBe(JSON.stringify(send(input, 16)));
function cross(input: PosOrder, virtual = false) {
  const { version, payload } = send(input, 17, virtual);
  expect(version).toBe(17);
  expect(payload.payments[0].sessionId).toBe('s-1');
  expect(Object.keys(payload.payments[0]).at(-1)).toBe('sessionId');
  expect(payload.payments[1]).not.toHaveProperty('sessionId');
  return payload;
}
function original(quantity = 1) {
  const totalMinor = quantity * 1000;
  return { clientOrderId: 'id-1', createdAt, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ clientLineId: 'id-2', variantId: 'p', title: 'Coffee', quantity, unitPriceMinor: 1000 }],
    payments: [{ clientPaymentId: 'id-3', method: 'cash', amountMinor: 500, tenderedMinor: 500, changeMinor: 0 },
      { clientPaymentId: 'id-4', method: 'cash', amountMinor: totalMinor - 500, tenderedMinor: totalMinor - 500, changeMinor: 0 }],
    subtotalMinor: totalMinor, taxMinor: 0, totalMinor,
    display: { currency: 'EUR', exponent: 2, taxInclusive: false, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, totalMinor,
      lines: [{ clientLineId: 'id-2', amountMinor: totalMinor, discounts: [] }], orderDiscountMinor: 0 },
    taxByRate: [{ ratePpm: 0, netMinor: totalMinor, taxMinor: 0, grossMinor: totalMinor }], customer: null, sessionId: 's-2' };
}

it('A1 matches the wire session', () => same({ ...order, payments: [{ ...first, sessionId: 's-2' }, second] }));
it('A2 inherits the order session', () => same({ ...order, payments: order.payments.map(({ sessionId: _, ...p }) => p) }));
it('A3 names only the earlier session', () => { expect(cross(order).sessionId).toBe('s-2'); });
it('A4 keeps the original payload below 17', () => {
  for (const cap of [16, 12, 4, 3, undefined]) {
    const sent = send(order, cap);
    expect(sent.version).toBe(cap && cap >= 4 ? 4 : 3);
    expect(JSON.stringify(sent.payload)).toBe(JSON.stringify(original()));
  }
});
it('A5 sends fractional quantities at 17', () => { expect(cross(sale(1.5)).lines[0].quantity).toBe(1.5); });
it('A6 keeps the fractional payload at cap 16', () => {
  const sent = send(sale(1.5), 16);
  expect(sent.version).toBe(16);
  expect(JSON.stringify(sent.payload)).toBe(JSON.stringify(original(1.5)));
});
it('A7 sends coupon shares', () => { expect(cross(sale(1, true)).coupons![0].lines).toHaveLength(1); });
it('A8 keeps code-only coupons below 17', () => {
  const input = sale(1, true);
  same({ ...input, coupons: input.coupons!.map(({ lines: _, ...coupon }) => coupon) });
});
it('A9 sends listed facts', () => { expect(cross(sale(1, false, true), true).lines[0].custom?.virtual).toBe(true); });
it('A10 keeps unlisted facts below 17', () => same(sale(1, false, true)));
it('A11 retains the cashier check, exemption, tax ids and method id', () => {
  const extras = { cashierCheckId: 'chk', taxExempt: true as const, taxExemptReason: { text: 'Charity' }, customer: { taxIds: [{ type: 'vat', value: '42' }] } };
  const payload = cross({ ...order, ...extras, payments: [{ ...first, methodId: 'till' }, second] });
  expect(payload).toMatchObject(extras);
  expect(payload.payments[0].methodId).toBe('till');
});
it('A12 compares with the late session', () => same({ ...order, sessionId: undefined, lateSessionId: 's-1', payments: [first] }));
it('A13 names the payment session without an order session', () => {
  expect(cross({ ...order, sessionId: undefined, payments: [first, { ...second, sessionId: undefined }] })).not.toHaveProperty('sessionId');
});
it('A14 ignores empty and overlong payment sessions', () => {
  for (const sessionId of ['', 'x'.repeat(37)]) same({ ...order, payments: [{ ...first, sessionId }, second] });
});
it('A15 ignores cash paid back to zero', () => same({ ...order, payments: [{ ...first, amountMinor: 0, paidBackMinor: 500 }, second] }));
it('A16 names both external and server sessions', () => {
  const sent = send({ ...order, payments: [{ ...first, method: 'external' },
    { ...second, method: 'external', captureMode: 'server', paymentIntentId: 'pi', sessionId: 's-1' }] }, 17);
  expect(sent.version).toBe(17);
  expect(sent.payload.payments).toMatchObject([{ sessionId: 's-1' }, { reference: 'pi', sessionId: 's-1' }]);
});
it('A17 resends a stored version 16 unchanged', () => {
  for (const cap of [16, 17]) {
    const sent = send({ ...sale(1.5), sentVersion: 16 }, cap);
    expect(sent.version).toBe(16);
    expect(JSON.stringify(sent.payload)).toBe(JSON.stringify(original(1.5)));
  }
});

const update = (maxVersion: number) => toOrderUpdateEnvelope({ ...order, storeOrderId: 'store', baseRevision: 'rev',
  payments: [first, { ...second, storePaymentId: 'paid', sessionId: undefined }] }, 'device', 1, { maxVersion });
it('B1 sends the new payment session at createVersion 17', () => {
  const { payload } = update(17);
  expect(payload.createVersion).toBe(17);
  expect(payload.payments[0].sessionId).toBe('s-1');
});
it('B2 keeps update bytes at cap 16', () => {
  const payload = original();
  expect(JSON.stringify(update(16).payload)).toBe(JSON.stringify({ ...payload, payments: [payload.payments[0],
    { ...payload.payments[1], paymentId: 'paid' }], orderId: 'store', baseRevision: 'rev', createVersion: 5 }));
});
it('B3 leaves the stored payment without a session', () => {
  const stored = update(17).payload.payments[1];
  expect(stored.paymentId).toBe('paid');
  expect(stored).not.toHaveProperty('sessionId');
});
