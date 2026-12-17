import { expect, it } from 'vitest';
import { createOrderBuilder } from './order-builder';
import type { Payment } from './types';

const card = { method: 'external', captureMode: 'server', status: 'captured', amountMinor: 1000,
  paymentIntentId: 'pi_1', sessionId: 's1', takenAt: '2026-12-17T10:00:00.000Z' } as const;
function setup(leg: Omit<Payment, 'id'>) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  const id = builder.addPayment(leg);
  builder.addPayment({ method: 'cash', amountMinor: 500 }, { minor: 2, kind: 'settle', dependsOn: [id] });
  return { builder, id };
}

it.each(['pending', 'captured'] as const)('B1: changes only the amount of a %s server leg', status => {
  const { builder, id } = setup({ ...card, status });
  const [before, cash] = builder.getSnapshot().payments, parts = builder.getCashRoundingParts();
  expect(parts).toHaveLength(1);
  expect(builder.setServerPaymentAmount(id, 800)).toBe(true);
  expect(builder.getSnapshot().payments).toEqual([{ ...before, amountMinor: 800 }, cash]);
  expect(builder.getCashRoundingParts()).toEqual(parts);
});

it.each([
  ['missing', card], ['cash', { method: 'cash', amountMinor: 500 }], ['manual', { ...card, captureMode: 'manual' }],
  ['locked', { ...card, locked: true }], ['voided', { ...card, status: 'voided' }], ['failed', { ...card, status: 'failed' }],
  ['authorized', { ...card, status: 'authorized' }],
] as const)('B1: refuses a %s leg without changing the order', (name, leg) => {
  const { builder, id } = setup(leg), before = builder.getSnapshot();
  expect(builder.setServerPaymentAmount(name === 'missing' ? 'missing' : id, 800)).toBe(false);
  expect(builder.getSnapshot()).toEqual(before);
});

it.each([0, -1, 1.5, Number.NaN])('B1: refuses amount %s without changing the order', amount => {
  const { builder, id } = setup(card), before = builder.getSnapshot();
  expect(builder.setServerPaymentAmount(id, amount)).toBe(false);
  expect(builder.getSnapshot()).toEqual(before);
});
