// @vitest-environment node
import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { captureNotPaid } from './capture-not-paid';
import { addPaymentOutcome, captureStates, openCaptures } from './capture-state';
import { toOrderCreateEnvelope } from './command';
import { finalizeOrder } from './finalize';
import { needsAttention } from './needs-attention';
import { receiptHold } from './receipt-hold';
import { sameSale } from './same-sale';
import { captureWarnedPayments, countedTillPayments } from './till-payments';
import type { PosOrder, PosOrderPaymentOutcome } from './types';

const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 800, currency: 'EUR' } });
builder.addPayment({ method: 'external', amountMinor: 800 });
const sale = finalizeOrder(builder.getSnapshot()), paymentId = sale.payments[0].id;
const stage = { payments: [{ ...sale.payments[0], captureMode: 'server' }] };
const ids = { clientOrderId: sale.id, clientPaymentId: paymentId };
const query = { ...ids, orderId: 'store' };
const at = '2026-12-25T10:00:00.000Z', later = '2026-12-25T10:15:00.000Z';
const uncertain = { code: 'payment_capture_uncertain', clientPaymentId: paymentId, paymentIntentId: 'pi' } as const;
const failed = { ...uncertain, code: 'payment_capture_failed', holdReleased: false } as const;
const released = { ...failed, holdReleased: true } as const;
const captured = { paymentId, state: 'captured', at } as const;
const held = { paymentId, state: 'failed', holdReleased: false, at } as const;
const ended = { ...held, holdReleased: true };
const capture = { ...ids, state: 'captured' } as const;
const failure = { ...ids, state: 'failed', holdReleased: false } as const;

function applied(warnings: PosOrder['warnings'] = [uncertain], outcome?: PosOrderPaymentOutcome): PosOrder {
  return { ...sale, syncStatus: 'applied', serverRefs: { orderId: 'store', totalMinor: 800 }, warnings,
    ...(outcome && { paymentOutcomes: [outcome] }) };
}

it.each([
  [uncertain, undefined, false, true, false, true],
  [uncertain, captured, true, false, false, false],
  [uncertain, held, false, false, true, true],
  [uncertain, ended, false, false, true, false],
  [released, undefined, false, false, true, false],
  [failed, undefined, false, false, true, true],
  [failed, captured, true, false, false, false],
  [failed, ended, false, false, true, false],
  [undefined, held, true, false, false, false],
  [undefined, captured, true, false, false, false],
] as const)('R1: warning %o then %o', (warning, outcome, taken, toCheck, isFailed, open) => {
  const order = applied(warning ? [warning] : [], outcome);
  expect(captureWarnedPayments(order)).toEqual({
    uncertain: new Set(toCheck ? [paymentId] : []), failed: new Set(isFailed ? [paymentId] : []),
  });
  expect(countedTillPayments(order)).toEqual(taken ? sale.payments : []);
  expect(captureNotPaid(order)).toBe(!taken);
  expect(openCaptures(order)).toEqual(open ? [query] : []);
  expect(receiptHold(stage, order)).toBe(taken ? 'print' : 'not_paid');
});

it('R1: both warnings remain in the two sets but failure decides the state', () => {
  const order = applied([failed, uncertain]);
  expect(captureWarnedPayments(order)).toEqual({ uncertain: new Set([paymentId]), failed: new Set([paymentId]) });
  expect(captureStates(order).get(paymentId)).toEqual({ state: 'failed', holdReleased: false });
});

it('R2: append failure then capture, keeping the first row unchanged and using the last', () => {
  const order = applied();
  expect(addPaymentOutcome(order, failure, at)).toBe(true);
  expect(order.paymentOutcomes).toStrictEqual([held]);
  expect(addPaymentOutcome(order, capture, later)).toBe(true);
  expect(order.paymentOutcomes).toStrictEqual([held, { ...captured, at: later }]);
  expect(order.updatedAt).toBe(later);
  expect(order.captureChangedAt).toBe(later);
  expect(captureStates(order).get(paymentId)).toEqual({ state: 'captured' });
  expect(captureNotPaid(order)).toBe(false);
  expect(receiptHold(stage, order)).toBe('print');
  expect(countedTillPayments(order)).toEqual(sale.payments);
  expect(openCaptures(order)).toEqual([]);
});

it('R3: no write for an answer equal to the last row or to the warning', () => {
  const previous = applied();
  addPaymentOutcome(previous, failure, at);
  for (const order of [previous, applied([failed])]) {
    const before = structuredClone(order);
    expect(addPaymentOutcome(order, failure, later)).toBe(false);
    expect(order).toStrictEqual(before);
  }
});

it('R4: unknown, closed, unwarned, pending and rejected answers change nothing', () => {
  for (const [order, answer] of [
    [applied(), { ...ids, state: 'unknown' }], [applied([released]), capture], [applied([], held), capture],
    [applied([uncertain], captured), failure], [{ ...applied(), syncStatus: 'pending' }, capture],
    [{ ...applied(), syncStatus: 'rejected' }, capture],
  ] as const) {
    const before = structuredClone(order);
    expect(addPaymentOutcome(order, answer, at)).toBe(false);
    expect(order).toStrictEqual(before);
  }
});

it.each([{ code: 'payment_capture_uncertain', clientPaymentId: 'other' },
  { ...uncertain, code: 'Payment_Capture_Uncertain' }, { ...uncertain, code: 'payment_capture_new' }])(
  'R5: receipt stays held beside a captured payment for %o', warning => {
    const order = applied([uncertain], captured);
    Object.assign(order, { warnings: [uncertain, warning] });
    expect(receiptHold(stage, order)).toBe('not_paid');
  });

it('R5b: with two unconfirmed cards the receipt stays held until both are captured', () => {
  const order = applied([uncertain, { ...uncertain, clientPaymentId: 'other' }], captured);
  order.payments = [...sale.payments, { ...sale.payments[0], id: 'other' }];
  expect(receiptHold(stage, order)).toBe('not_paid');
  expect(captureNotPaid(order)).toBe(true);
  order.paymentOutcomes!.push({ ...captured, paymentId: 'other' });
  expect(receiptHold(stage, order)).toBe('print');
});

it('R6: capture clears only its own reason for attention', () => {
  const resolved = applied([uncertain], captured), refused = applied([uncertain], ended);
  const mismatch = applied([uncertain, { code: 'total_mismatch', expectedMinor: 800, serverMinor: 799 }], captured);
  const second = applied([uncertain, { ...uncertain, clientPaymentId: 'other' }], captured);
  second.payments = [...sale.payments, { ...sale.payments[0], id: 'other' }];
  expect(needsAttention([resolved])).toEqual([]);
  for (const order of [refused, mismatch, second]) expect(needsAttention([order])).toEqual([order]);
});

it('R7: both a store order id and a payment on the sale are required', () => {
  expect(openCaptures({ ...applied(), serverRefs: undefined })).toEqual([]);
  expect(openCaptures({ ...applied(), serverRefs: { orderId: '', totalMinor: 800 } })).toEqual([]);
  expect(openCaptures(applied([uncertain, { ...uncertain, clientPaymentId: 'other' }]))).toEqual([query]);
});

it('R8: outcomes and captureChangedAt affect neither the create envelope nor sameSale', () => {
  const order = applied(), changed = { ...order, paymentOutcomes: [captured], captureChangedAt: at };
  expect(toOrderCreateEnvelope(changed, 'till')).toStrictEqual(toOrderCreateEnvelope(order, 'till'));
  expect(sameSale(order, changed)).toBe(true);
});

it('NS18: the mark of a payment taken with no session known affects neither the create envelope nor sameSale', () => {
  const order = applied(), changed = { ...order, noSessionTakenAt: at,
    payments: order.payments.map((payment) => ({ ...payment, noSessionRegisterId: 'register-1' })) };
  expect(changed.payments).toHaveLength(1);
  expect(toOrderCreateEnvelope(changed, 'till')).toStrictEqual(toOrderCreateEnvelope(order, 'till'));
  expect(sameSale(order, changed)).toBe(true);
});
