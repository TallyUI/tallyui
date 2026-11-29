import { describe, expect, it } from 'vitest';
import { nextRenewDelay, RENEW_MAX_MS, RENEW_MIN_MS } from './renew-schedule';

describe('nextRenewDelay', () => {
  const now = Date.parse('2026-11-29T00:00:00Z');
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const delay = (remaining: number) => nextRenewDelay(new Date(now + remaining).toISOString(), now);

  it('takes half of the time left', () => {
    expect(delay(2 * day)).toBe(day);
    expect(delay(30 * minute)).toBe(15 * minute);
  });
  it('waits at least ten minutes even when expiry has passed', () => {
    for (const remaining of [12 * minute, -minute, 0]) expect(delay(remaining)).toBe(RENEW_MIN_MS);
  });
  it('caps the wait at one day', () => {
    expect(delay(30 * day)).toBe(RENEW_MAX_MS);
  });
  it('waits one day for an unparseable expiry', () => {
    expect(nextRenewDelay('soon', now)).toBe(RENEW_MAX_MS);
  });
});
