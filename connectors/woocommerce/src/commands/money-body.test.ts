import { describe, expect, it } from 'vitest';
import { conflictReplay } from './money-body';

describe('conflictReplay (#3664)', () => {
  const plain = { id: 'p1', method_id: 'pos_cash', amount: '5.00', currency: 'EUR', tendered: '10.00' };
  const named = { ...plain, session_id: 's1' };
  const answer = (payment: unknown) => ({ code: 'wcpos_command_conflict', data: { status: 422, payment } });

  it.each<[string, unknown]>([
    ['no body', undefined], ['no data', {}], ['a data that is null', { data: null }], ['no payment', { data: {} }], ['a list', answer([])],
    ['no id', answer({ ...plain, id: undefined })], ['no method', answer({ ...plain, method_id: undefined })],
    ['no currency', answer({ ...plain, currency: undefined })], ['an amount as a number', answer({ ...plain, amount: 5 })],
    ['an amount that is not a decimal', answer({ ...plain, amount: '5,00' })], ['an empty amount', answer({ ...plain, amount: '' })],
    ['a session that is a number', answer({ ...plain, session_id: 1 })],
  ])('rows 11 and 12: %s is not readable: the session is left out, and a payment without one is not sent again', (_, body) => {
    expect(conflictReplay(named, body)).toStrictEqual(plain);
    expect(conflictReplay(plain, body)).toBeUndefined();
  });
  it.each(['5', '5.0', '5.000000'])('a stored amount of %s is the same amount', (amount) => {
    expect(conflictReplay(plain, answer({ ...plain, amount, session_id: 's2' }))).toStrictEqual({ ...plain, session_id: 's2' });
    expect(conflictReplay(named, answer({ ...plain, amount }))).toStrictEqual(plain);
  });
  it('a payment the store holds under no session, sent under none, is not sent again', () => {
    for (const session_id of [undefined, '']) expect(conflictReplay(plain, answer({ ...plain, tendered: '6.00', session_id }))).toBeUndefined();
  });
});
