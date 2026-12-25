import { describe, expect, it } from 'vitest';
import { parsePaymentOutcomes } from './payment-outcomes';

const first = { clientOrderId: 'order-a', clientPaymentId: 'card-1' };
const second = { clientOrderId: 'order-a', clientPaymentId: 'card-2' };
const third = { clientOrderId: 'order-b', clientPaymentId: 'card-1' };
const fourth = { clientOrderId: 'order-b', clientPaymentId: 'card-2' };
const asked = [first, second, third, fourth].map(ids => ({ orderId: `store-${ids.clientOrderId}`, ...ids }));
const captured = { ...first, state: 'captured' };
const unknown = { ...second, state: 'unknown' };
const released = { ...third, state: 'failed', holdReleased: true };
const held = { ...fourth, state: 'failed', holdReleased: false };

describe('parsePaymentOutcomes', () => {
  it('C3 rebuilds each state with only its known keys', () => {
    const payments = [
      { ...captured, holdReleased: true }, { ...unknown, holdReleased: false },
      { ...released, extra: 1 }, { ...held, orderId: 'store' },
    ];
    expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([captured, unknown, released, held]);
  });

  it('C4 drops failed rows without a boolean holdReleased', () => {
    const payments = [
      { ...first, state: 'failed' }, { ...second, state: 'failed', holdReleased: null },
      { ...released, holdReleased: 'true' }, { ...held, holdReleased: 1 },
    ];
    expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([]);
  });

  it('C5 drops unknown or missing states and non-object rows', () => {
    const payments = [{ ...first, state: 'pending' }, second, null, 'captured', [], released];
    expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([released]);
  });

  it('C6 drops unrequested payments and payment ids under a different order', () => {
    const payments = [{ ...captured, clientPaymentId: 'other' }, { ...captured, clientOrderId: 'other' }];
    expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([]);
  });

  it('C7 keeps equal rows once even when the query repeats', () => {
    const payments = [captured, { ...captured }];
    expect(parsePaymentOutcomes({ payments }, [...asked, ...asked])).toStrictEqual([captured]);
  });

  it('C8 drops conflicting states or hold values in either order and keeps other payments', () => {
    for (const [a, b] of [
      [captured, { ...first, state: 'unknown' }],
      [released, { ...released, holdReleased: false }],
    ]) {
      for (const payments of [[a, unknown, b], [b, unknown, a], [a, b, a, unknown]]) {
        expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([unknown]);
      }
    }
  });

  it('C9 keeps the good row alongside a malformed row for the same payment', () => {
    const malformed = { ...first, state: 'failed' };
    for (const payments of [[malformed, captured], [captured, malformed]]) {
      expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([captured]);
    }
  });

  it('C10 returns no outcomes for malformed bodies', () => {
    for (const body of [null, 'text', [captured], {}, { payments: captured }, { get payments() { throw new Error(); } }]) {
      expect(parsePaymentOutcomes(body, asked)).toStrictEqual([]);
    }
  });

  it('C11 returns payments in the order asked', () => {
    const payments = [held, released, captured, unknown];
    expect(parsePaymentOutcomes({ payments }, asked)).toStrictEqual([captured, unknown, released, held]);
  });
});
