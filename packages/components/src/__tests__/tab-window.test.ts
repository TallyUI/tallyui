import { describe, expect, it } from 'vitest';
import { TAB_MIN, centredOffset, leadingOffset, tabOffsets } from '../sale/tab-window';

describe('TAB_MIN', () => {
  it('TAB_MIN is v2\'s 96', () => expect(TAB_MIN).toBe(96));
});

describe('centredOffset', () => {
  it('centres a middle tab', () => {
    expect(centredOffset({ rowWidth: 300, contentWidth: 600, tabX: 240, tabWidth: 120 })).toBe(150);
  });
  it('clamps to 0 at the start', () => {
    expect(centredOffset({ rowWidth: 300, contentWidth: 600, tabX: 0, tabWidth: 120 })).toBe(0);
  });
  it('clamps to contentWidth - rowWidth at the end', () => {
    expect(centredOffset({ rowWidth: 300, contentWidth: 600, tabX: 480, tabWidth: 120 })).toBe(300);
  });
});

describe('leadingOffset', () => {
  it('leads with the previous tab when the current one still fits whole beside it', () => {
    expect(leadingOffset({ rowWidth: 300, contentWidth: 600, tabX: 240, tabWidth: 120, previousX: 120 })).toBe(120);
  });
  it('leads with the current tab when it does not', () => {
    expect(leadingOffset({ rowWidth: 300, contentWidth: 800, tabX: 240, tabWidth: 200, previousX: 120 })).toBe(240);
  });
  it('leads with the current tab when there is no previous one', () => {
    expect(leadingOffset({ rowWidth: 300, contentWidth: 600, tabX: 0, tabWidth: 120 })).toBe(0);
  });
  it('clamps to contentWidth - rowWidth at the end', () => {
    expect(leadingOffset({ rowWidth: 300, contentWidth: 600, tabX: 480, tabWidth: 120, previousX: 360 })).toBe(300);
  });
});

describe('tabOffsets', () => {
  it('sums widths in order', () => {
    expect([...tabOffsets(['a', 'b', 'c'], new Map([['c', 90], ['a', 100], ['b', 120]]))]).toEqual([
      ['a', { x: 0, width: 100 }], ['b', { x: 100, width: 120 }], ['c', { x: 220, width: 90 }],
    ]);
  });
  it('stops at the first id not measured yet', () => {
    expect([...tabOffsets(['a', 'b', 'c'], new Map([['a', 100], ['c', 90]]))]).toEqual([['a', { x: 0, width: 100 }]]);
  });
});
