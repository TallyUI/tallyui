import { describe, expect, it } from 'vitest';
import { replacedOrderIds } from './reopened';
import type { PosOrder } from './types';

it.each(['rejected', 'applied', 'pending'] as const)('only replaces a rejected predecessor (%s)', (syncStatus) => {
  const orders = [{ id: 'refused', syncStatus }, { id: 'successor', saleId: 'refused', syncStatus: 'pending' as const }];
  expect(replacedOrderIds(orders)).toEqual(new Set(syncStatus === 'rejected' ? ['refused'] : []));
});

it('does not treat an order as its own successor', () => {
  expect(replacedOrderIds([{ id: 'refused', saleId: 'refused', syncStatus: 'rejected' }])).toEqual(new Set());
});

it.each([undefined, '2026-10-13T12:00:00.000Z'])('requires a successor in the list, regardless of reopenedAt (%s)', (reopenedAt) => {
  const order: Pick<PosOrder, 'id' | 'saleId' | 'syncStatus' | 'reopenedAt'> = { id: 'refused', syncStatus: 'rejected', reopenedAt };
  expect(replacedOrderIds([order])).toEqual(new Set());
  expect(replacedOrderIds([order, { id: 'unrelated', saleId: 'other', syncStatus: 'applied' }])).toEqual(new Set());
});

describe('RP15 a sale whose orders are in more than one list', () => {
  type Link = Pick<PosOrder, 'id' | 'saleId' | 'syncStatus'>;
  const link = (id: string, saleId?: string, syncStatus: PosOrder['syncStatus'] = 'rejected'): Link => ({ id, syncStatus, ...(saleId !== undefined ? { saleId } : {}) });
  const first = link('first', 'sale'), middle = link('middle', 'first'), last = link('last', 'middle', 'pending');
  it.each<[string, Link[], Link[], string[]]>([
    ['the middle order only in `refused` links the other two, and is not in the result', [first, last], [middle], ['first']],
    ['`refused` also holds the list\'s own refused orders', [first, last], [first, middle], ['first']],
    ['two orders between them', [first, link('last', 'second', 'pending')], [link('second', 'middle'), middle], ['first']],
    ['the last order refused too: only the first is replaced', [first, link('last', 'middle')], [middle], ['first']],
    ['the later order only outside the list: the first stays', [first], [middle, link('last', 'middle')], []],
    ['a middle order that is not refused is no link', [first, last], [link('middle', 'first', 'applied')], []],
    ['a loop of two ends', [first, link('a', 'b')], [link('b', 'a')], ['a']],
    ['a middle order without a saleId ends the walk', [first, last], [link('middle')], []],
    ['a middle order that is its own sale ends the walk', [first, last], [link('middle', 'middle')], []],
  ])('%s', (_, orders, refused, replaced) => {
    expect(replacedOrderIds(orders, refused)).toEqual(new Set(replaced));
  });

  it('without `refused` only the list links', () => {
    expect(replacedOrderIds([first, last])).toEqual(new Set());
    expect(replacedOrderIds([first, middle, last])).toEqual(new Set(['first', 'middle']));
    expect(replacedOrderIds([link('a', 'b'), link('b', 'a')])).toEqual(new Set(['a', 'b']));
  });
});
