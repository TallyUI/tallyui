import { expect, it } from 'vitest';
import { createOrderBuilder } from './order-builder';
import { restoreOrderDraft, restoreSettleOnly } from './order-drafts';
import type { Payment } from './types';

const options = { currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } };
const release = { status: 'pending', reason: 'No charge', approvedBy: '7', approvedByName: 'Manager', at: '2026-12-24T10:00:00.000Z' } as const;
const card: Payment = { id: 'a', method: 'external', captureMode: 'server', amountMinor: 500, status: 'pending', paymentIntentId: 'pi_test' };
function draft(payment: Payment) {
  const builder = createOrderBuilder(options);
  builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 500, currency: 'EUR' } });
  builder.addPayment(payment);
  return builder;
}

it('B8: one emission voids and records the payment, which cannot settle later', () => {
  const builder = draft(card), seen: Payment[] = [];
  const sub = builder.order$.subscribe(order => seen.push(order.payments[0]));
  expect(builder.releasePayment(card.id, release)).toBe(true);
  expect(builder.setPaymentStatus(card.id, 'captured')).toBe(false);
  expect(builder.releasePayment(card.id, release)).toBe(false);
  expect(seen).toStrictEqual([card, { ...card, status: 'voided', release }]);
  sub.unsubscribe();
});

it.each<Partial<Payment>>([{ locked: true }, { status: 'failed' }, { status: 'captured' }, { status: undefined },
  { partial: { status: 'captured', chargedMinor: 300, providerRefs: {} } }])('B3: builder refuses %j', patch => {
  const builder = draft({ ...card, ...patch }), before = builder.getSnapshot();
  expect(builder.releasePayment('missing', release)).toBe(false);
  expect(builder.releasePayment(card.id, release)).toBe(false);
  expect(builder.getSnapshot()).toBe(before);
});

const voided = { ...card, status: 'voided' as const };
it('C4: settle-only restore keeps the release in full', () => {
  const saved = draft({ ...voided, release }).getSnapshot();
  expect(restoreSettleOnly(saved, 'EUR', options.taxContext)?.getSnapshot().payments).toEqual(saved.payments);
});

it.each([null, 'bad', { ...release, status: 'captured' }, { ...release, approvedBy: 1 }, { ...release, approvedBy: '' },
  { ...release, approvedByName: false }, { ...release, reason: 7 }, { ...release, reason: '  ' }, { ...release, at: 'yesterday' },
  { ...release, at: '2026-02-31T10:00:00.000Z' }])('C5: drops a damaged release %j but keeps the void', bad => {
  const saved = draft(voided).getSnapshot();
  expect(restoreOrderDraft(JSON.parse(JSON.stringify({ ...saved, payments: [{ ...voided, release: bad }] })), options)
    .getSnapshot().payments).toEqual([voided]);
});

it.each([card, voided])('X5: older $status draft still has no release', payment => {
  const restored = restoreOrderDraft(draft(payment).getSnapshot(), options).getSnapshot();
  expect(restored.payments).toEqual([payment]);
  expect(restored.payments[0]).not.toHaveProperty('release');
});
