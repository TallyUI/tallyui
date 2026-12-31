import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { pageLastModified } from './page-dates';

describe('pageLastModified', () => {
  it('gives a docs page its source file\'s last commit date', () => {
    const file = 'apps/web/content/docs/architecture.mdx';
    const date = execFileSync('git', ['log', '-1', '--format=%cI', '--', `:(top)${file}`], {
      encoding: 'utf8',
    }).trim();

    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(pageLastModified(file)).toBe(date);
  });

  // It shells out to git log once per docs page; under full-suite load that has passed 5000 ms (row 495).
  it('dates the home page and every docs page, not all on one date', () => {
    // Committed pages only: a release can write a new changelog archive page, which has no date before its commit.
    const committed = execFileSync('git', ['ls-tree', '-r', '--full-tree', '--name-only', 'HEAD', 'apps/web/content/docs'], {
      encoding: 'utf8',
    });
    const files = [
      'apps/web/src/app/(home)/page.tsx',
      ...committed.split('\n').filter((name) => name.endsWith('.mdx')),
    ];
    const result = files.map(pageLastModified);

    expect(result).not.toContain(undefined);
    expect(new Set(result).size).toBeGreaterThan(1);
  }, 30000);
});
