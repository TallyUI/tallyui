// The real page's age is not tested here: an old date must never block a pull request.
import { describe, expect, it } from 'vitest';
import { statusPageAgeDays } from './check-status-date.mjs';

const page = (date: string) => `It may not be in a tagged release yet. Checked on ${date}.\n`;

describe('statusPageAgeDays', () => {
  it.each([
    ['2026-12-29T23:59:59Z', 0],
    ['2027-02-09T00:00:00Z', 42],
    ['2027-02-10T00:00:00Z', 43],
  ])('on %s a page checked on 2026-12-29 is %i days old', (today, age) => {
    expect(statusPageAgeDays(page('2026-12-29'), new Date(today))).toBe(age);
  });

  it.each([
    ['no date', 'Nothing here.', /found 0/],
    ['two dates', page('2026-12-28') + page('2026-12-29'), /found 2/],
    ['a day that does not exist', page('2026-02-30'), /not a real calendar date/],
    ['a month that does not exist', page('2026-13-01'), /not a real calendar date/],
    ['a future date', page('2026-12-30'), /in the future/],
  ])('throws on %s', (_name, text, message) => {
    expect(() => statusPageAgeDays(text, new Date('2026-12-29T12:00:00Z'))).toThrow(message);
  });
});
