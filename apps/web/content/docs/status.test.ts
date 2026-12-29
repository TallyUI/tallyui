// Guards the status table's cell format and the evidence repo for each app column.
// Also keeps the features no code on an app's main branch provides from claiming they work.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const status = readFileSync(path.join(repoRoot, 'apps/web/content/docs/status.mdx'), 'utf8');
const connectors = readFileSync(path.join(repoRoot, 'apps/web/content/docs/connectors.mdx'), 'utf8');
const home = readFileSync(path.join(repoRoot, 'apps/web/src/app/(home)/page.tsx'), 'utf8');
const table = status.split('\n')
  .filter((line) => line.startsWith('|'))
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
const header = table[0];
const rows = table.slice(2);
// A works link, then optionally ", " and 1 to 100 characters on what the store needs or how the demo differs.
const worksCell = /^\[works\]\((https:\/\/github\.com\/[^)]+)\)(?:, [^|[\](){}<>]{0,99}[^|[\](){}<>.])?$/;

describe('docs/status', () => {
  it('has a Feature | WooCommerce | Medusa | Vendure table with at least 20 rows', () => {
    expect(header).toEqual(['Feature', 'WooCommerce', 'Medusa', 'Vendure']);
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const row of rows) {
      expect(row, row[0]).toHaveLength(4);
    }
    expect(new Set(rows.map((row) => row[0])).size).toBe(rows.length);
  });

  it('every app cell is "not yet" or a works link to that app\'s merged PR or a test file pinned to a commit, with an optional short qualifier', () => {
    const repos = ['wcpos/tallyui-woocommerce', 'medusapos/app', 'vendurepos/app'];
    for (const row of rows) {
      for (const [index, repo] of repos.entries()) {
        const cell = row[index + 1];
        const message = `${row[0]} | ${header[index + 1]}`;
        if (cell === 'not yet') continue;
        expect(cell, message).toMatch(worksCell);
        const link = cell.match(worksCell);
        expect(link?.[1], message).toMatch(new RegExp(
          `^https://github\\.com/${repo}/(pull/\\d+|blob/[0-9a-f]{40}/\\S+\\.(test|spec)\\.tsx?)$`,
        ));
      }
    }
  });

  it('keeps "not yet" where no code on the app\'s main branch provides the feature', () => {
    // No code on that app's main branch provides these (checked 2026-12-29). The app READMEs are not the source.
    const notYet = [
      ['Refunds and returns', 'WooCommerce'],
      ['Native iOS, Android or desktop app', 'WooCommerce'],
      ['Native iOS, Android or desktop app', 'Medusa'],
      ['Native iOS, Android or desktop app', 'Vendure'],
    ] as const;
    for (const [feature, column] of notYet) {
      const row = rows.find((entry) => entry[0] === feature);
      expect(row, `Missing feature: ${feature}`).toBeDefined();
      expect(row?.[header.indexOf(column)], `${feature} | ${column}`).toBe('not yet');
    }
  });

  it('is linked from the home page and the connectors page', () => {
    expect(home).toContain('href="/docs/status"');
    expect(connectors).toContain('](/docs/status)');
  });
});
