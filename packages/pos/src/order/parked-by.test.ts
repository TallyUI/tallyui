import { describe, expect, it } from 'vitest';
import { openCartCounts, parkedFor } from './parked-by';

describe('parkedFor', () => {
  it("P1: a cashier sees their own drafts and the unstamped ones, in input order", () => {
    const parked = [{ id: '1', parkedBy: 'a' }, { id: '2', parkedBy: 'b' }, { id: '3' }];
    expect(parkedFor(parked, 'a')).toEqual([{ id: '1', parkedBy: 'a' }, { id: '3' }]);
  });

  it('P2: an empty list stays empty; a cashier with no drafts gets only the unstamped ones', () => {
    expect(parkedFor([], 'a')).toEqual([]);
    expect(parkedFor([{ id: '1', parkedBy: 'b' }, { id: '2' }], 'a')).toEqual([{ id: '2' }]);
  });
});

describe('openCartCounts', () => {
  it('P3: counts stamped drafts per cashier and the unstamped one for no one', () => {
    const counts = openCartCounts([{ parkedBy: 'a' }, { parkedBy: 'b' }, {}, { parkedBy: 'a' }]);
    expect(counts).toEqual(new Map([['a', 2], ['b', 1]]));
    expect(counts.size).toBe(2);
  });
});
