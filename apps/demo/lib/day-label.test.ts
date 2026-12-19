import { describe, expect, it } from 'vitest';
import { dayHeading, shortDay } from './day-label';

describe('demo day labels', () => {
  it('DL1 uses a short weekday and three-letter month without a comma', () => {
    expect(shortDay('2026-09-14T10:30:00Z')).toBe('Mon 14 Sep');
    expect(shortDay('2026-08-21T10:00:00Z')).toBe('Fri 21 Aug');
    expect(shortDay('2026-12-02T00:00:00Z')).toBe('Wed 2 Dec');
  });

  it('DL2 uses the full weekday and year in the heading', () => {
    expect(dayHeading('2026-09-14T10:30:00Z')).toBe('Monday, 14 Sep 2026');
  });

  it('DL3 keeps the UTC date late in the day', () => {
    expect(shortDay('2026-09-14T23:30:00Z')).toBe('Mon 14 Sep');
  });
});
