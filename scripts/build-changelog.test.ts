import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PACKAGE_DIRS, PAGE_LIMIT_BYTES, PAGE_TARGET_BYTES, buildChangelogPages, cleanBody, compareVersions, escapeMdx,
  estimateHtmlBytes, isRelease, parseChangelog, versionAnchors,
} from './build-changelog.mjs';

type Page = { path: string; mdx: string };

const root = path.resolve(__dirname, '..');
const docsDir = path.join(root, 'apps/web/content/docs');
const archiveDir = '(changelog-archive)/changelog';
const versionsOn = (page: Page) => [...page.mdx.matchAll(/^## (\d+\.\d+\.\d+) \[#[\d-]+\]$/gm)].map(match => match[1]);
const committedPages = (): Page[] => ['changelog.mdx', ...readdirSync(path.join(docsDir, archiveDir)).map(file => `${archiveDir}/${file}`)]
  .map(file => ({ path: file, mdx: readFileSync(path.join(docsDir, file), 'utf8') }));

it('parseChangelog splits sections and preserves multiline bodies', () => {
  expect(parseChangelog('# @tallyui/core\n\n## 3.0.0\n\n### Major Changes\n\n- Change\n  continued\n\n## 2.0.0\n- Older\n')).toEqual([
    { version: '3.0.0', body: '\n### Major Changes\n\n- Change\n  continued\n' },
    { version: '2.0.0', body: '- Older\n' },
  ]);
});

it('isRelease accepts only released major.minor.patch versions', () => {
  expect(isRelease('3.0.0')).toBe(true);
  for (const version of ['3.0.0-next.2', 'Unreleased', '3.0', '3.0.0+build']) {
    expect(isRelease(version)).toBe(false);
  }
});

describe('cleanBody', () => {
  it('removes dependency noise and the empty Patch Changes heading', () => {
    expect(cleanBody('\n### Minor Changes\n\n- Feature\n  continued\n\n### Patch Changes\n\n- Updated dependencies [abc1234]\n  - @tallyui/core@3.0.0\n  - @tallyui/database@3.0.0\n')).toBe('### Minor Changes\n\n- Feature\n  continued');
    expect(cleanBody('### Patch Changes\n\n- Updated dependencies\n  - @tallyui/core@3.0.0\n')).toBe('');
    expect(cleanBody('\n \n')).toBe('');
  });

  it('preserves real bullets and their indented content', () => {
    expect(cleanBody('### Patch Changes\n- Updated dependencies [abc1234]\n  - @tallyui/core@3.0.0\n- Fix\n  - @tallyui/core detail\n')).toBe('### Patch Changes\n- Fix\n  - @tallyui/core detail');
    expect(cleanBody('  - Updated dependencies [abc1234]\n    - @tallyui/core@3.0.0\n  - @tallyui/theme is documented')).toBe('  - @tallyui/theme is documented');
  });
});

describe('escapeMdx', () => {
  it('escapes prose but preserves inline code and fenced code', () => {
    const markdown = '{ a } <b> `{ a }`\n\n  ```js\n  { a: "<b>" }\n  ```\n{ after }';
    expect(escapeMdx(markdown)).toBe('\\{ a \\} \\<b> `{ a }`\n\n  ```js\n  { a: "<b>" }\n  ```\n\\{ after \\}');
    expect(escapeMdx('a \\{ b')).toBe('a \\\\\\{ b');
    expect(escapeMdx('`\\{`')).toBe('`\\{`');
  });

  it('matches backtick runs and escapes prose after each span', () => {
    expect(escapeMdx('`` { `a` } <b> `` { after } `{ b }` <end>')).toBe('`` { `a` } <b> `` \\{ after \\} `{ b }` \\<end>');
    expect(escapeMdx('unmatched ` { a }')).toBe('unmatched ` \\{ a \\}');
    expect(escapeMdx('``` { a } ``` { after }')).toBe('``` { a } ``` \\{ after \\}');
  });
});

describe('buildChangelogPages', () => {
  it('orders released versions numerically and packages in PACKAGE_DIRS order', () => {
    const pages: Page[] = buildChangelogPages([
      { name: '@tallyui/connector-woocommerce', text: '## 3.0.0\n### Minor Changes\n- Connector' },
      { name: '@tallyui/database', text: '## 10.0.0\n- Ten\n## 9.0.0\n- Nine\n## 3.0.0\n- Database' },
      { name: '@tallyui/core', text: '## Unreleased\n- Future\n## 3.0.0-next.2\n- Preview\n## 3.0.0\n### Major Changes\n- { a }\n## 2.0.0\n- Two' },
      { name: '@tallyui/theme', text: '## 3.0.0\n### Patch Changes\n- Updated dependencies [abc1234]\n  - @tallyui/core@3.0.0' },
      { name: '@tallyui/pos', text: '## 3.0.0\n' },
    ]);
    expect(pages.map(page => page.path)).toEqual(['changelog.mdx']);
    const page = pages[0].mdx;
    expect(page).not.toContain('Older versions');
    expect(page.match(/^## .+$/gm)).toEqual(['## 10.0.0 [#1000]', '## 9.0.0 [#900]', '## 3.0.0 [#300]', '## 2.0.0 [#200]']);
    expect(page.match(/^### .+$/gm)).toEqual([
      '### @tallyui/database', '### @tallyui/database', '### @tallyui/core',
      '### @tallyui/database', '### @tallyui/connector-woocommerce', '### @tallyui/core',
    ]);
    expect(page).toContain('### @tallyui/core\n\n#### Major Changes\n- \\{ a \\}');
    expect(page).toContain('#### Minor Changes');
    for (const omitted of ['next.2', 'Unreleased', 'Future', 'Preview', '@tallyui/theme', '@tallyui/pos', 'Updated dependencies']) {
      expect(page).not.toContain(omitted);
    }
    expect(page.startsWith('---\ntitle: Changelog\ndescription: Released changes to the @tallyui packages, newest first, grouped by version and then by package.\n---\n\n')).toBe(true);
    expect(page).toContain("{/* Generated by scripts/build-changelog.mjs from each package's CHANGELOG.md. Do not edit: run pnpm changelog:docs after a release. */}\n\n");
    expect(page.endsWith('\n')).toBe(true);
    expect(page.endsWith('\n\n')).toBe(false);
  });

  // The MDX length that takes a page from empty to the target.
  const full = 1000 * (PAGE_TARGET_BYTES - estimateHtmlBytes('')) / (estimateHtmlBytes('x'.repeat(1000)) - estimateHtmlBytes(''));
  const build = (sizes: [version: string, share: number][]): Page[] => buildChangelogPages([{
    name: '@tallyui/core',
    text: sizes.map(([version, share]) => `## ${version}\n- ${'x'.repeat(Math.round(full * share))}\n`).join(''),
  }]);
  // 18 versions, 4.2.1 to 2.0.0, three or four to a page.
  const many = [4, 3, 2].flatMap(major => [2, 1, 0].flatMap(minor => [1, 0].map(
    (patch): [string, number] => [`${major}.${minor}.${patch}`, 0.22 + 0.03 * minor],
  )));

  it('splits by size and links every archived version to its block', () => {
    const pages = build(many);
    const [main, ...archive] = pages;
    expect(archive.length).toBeGreaterThan(2);
    for (const page of pages) expect(estimateHtmlBytes(page.mdx)).toBeLessThanOrEqual(PAGE_TARGET_BYTES);
    expect(pages.flatMap(versionsOn)).toEqual(many.map(([version]) => version));
    expect(versionsOn(main).length).toBeGreaterThan(1);
    const links = [...main.mdx.matchAll(/<a id="([^"]+)" href="\/docs\/changelog\/([^"#]+)#([^"]+)">([^<]+)<\/a>/g)];
    expect(links.map(link => link[4])).toEqual(archive.flatMap(versionsOn));
    for (const [, id, slug, anchor, version] of links) {
      expect(id).toBe(anchor);
      expect(archive.find(page => page.path === `${archiveDir}/${slug}.mdx`)?.mdx).toContain(`\n## ${version} [#${anchor}]\n`);
    }
    for (const page of archive) {
      const held = versionsOn(page);
      expect(page.path).toBe(`${archiveDir}/${held.at(-1)!.replaceAll('.', '-')}.mdx`);
      expect(page.mdx).toContain(`title: Changelog ${held.at(-1)} to ${held[0]}\n`);
    }
    expect(main.mdx.match(/^##+ (Older versions|\d+\.x)$/gm)).toEqual(['## Older versions', '### 4.x', '### 3.x', '### 2.x']);
    expect(main.mdx.endsWith('\n\n<ChangelogAnchorRedirect />\n')).toBe(true);
  });

  it('keeps every archive page except the newest one when a release is added', () => {
    let sizes = many;
    for (const version of ['4.3.0', '4.4.0', '5.0.0']) {
      const fullPages = build(sizes).slice(2);
      sizes = [[version, 0.3], ...sizes];
      const after = build(sizes);
      expect(fullPages.length).toBeGreaterThan(1);
      for (const page of fullPages) expect(after).toContainEqual(page);
    }
  });

  it('gives a version that is too big for the target its own archive page', () => {
    const newest = build([['3.0.0', 1.2], ['2.1.0', 0.1], ['2.0.0', 0.1]]);
    expect(newest.map(versionsOn)).toEqual([[], ['3.0.0'], ['2.1.0', '2.0.0']]);
    expect(newest[0].mdx).toContain('## Older versions');
    expect(newest[1].path).toBe(`${archiveDir}/3-0-0.mdx`);
    expect(newest[1].mdx).toContain('title: Changelog 3.0.0\ndescription: Released changes to the @tallyui packages in version 3.0.0.\n');
    const middle = build([['3.0.0', 0.1], ['2.2.0', 0.1], ['2.1.0', 1.2], ['2.0.1', 0.1], ['2.0.0', 0.1]]);
    expect(middle.map(versionsOn)).toEqual([['3.0.0', '2.2.0'], ['2.1.0'], ['2.0.1', '2.0.0']]);
  });

  it.each([
    ['headings', '#', '### Fix\n- text\n'.repeat(40)],
    ['code spans', '`', `- ${'`a` '.repeat(500)}\n`],
  ])('counts %s: they split into more pages than the same number of characters without them', (_, mark, marked) => {
    const pagesFor = (body: string) => buildChangelogPages([{
      name: '@tallyui/core',
      text: Array.from({ length: 10 }, (_, minor) => `## 1.${minor}.0\n${body}`).join(''),
    }]).length;
    expect(pagesFor(marked.replaceAll(mark, 'x'))).toBe(1);
    expect(pagesFor(marked)).toBeGreaterThan(1);
  });
});

it('versionAnchors keeps the older version\'s anchor when two collide', () => {
  expect([...versionAnchors(['7.11.0', '7.1.10'])]).toEqual([['7.1.10', '7110'], ['7.11.0', '7110-1']]);
});

it('the committed pages hold every released version exactly once', () => {
  const released = new Set<string>(PACKAGE_DIRS.flatMap(dir => parseChangelog(readFileSync(path.join(root, dir, 'CHANGELOG.md'), 'utf8'))
    .map(section => section.version).filter(isRelease)));
  expect(PACKAGE_DIRS).toHaveLength(11);
  expect(committedPages().flatMap(versionsOn).sort(compareVersions)).toEqual([...released].sort(compareVersions));
});

it('the committed main page is estimated under the size limit', () => {
  expect(estimateHtmlBytes(committedPages()[0].mdx)).toBeLessThanOrEqual(PAGE_LIMIT_BYTES);
});

// CI builds the site before the tests; a local .next may be old or missing.
it.runIf(process.env.CI)('the built changelog pages are under the size limit', () => {
  const pages = committedPages().map(page => {
    const url = page.path.replace('(changelog-archive)/', '').replace('.mdx', '.html');
    const bytes = statSync(path.join(root, 'apps/web/.next/server/app/docs', url)).size;
    // A version is never split, so an archive page that holds one version may be over the limit.
    return { line: `${url} ${bytes}`, bytes, exempt: page.path !== 'changelog.mdx' && versionsOn(page).length === 1 };
  });
  console.info(`Changelog page bytes: ${pages.map(page => page.line).join(', ')}`);
  expect(pages.filter(page => !page.exempt && page.bytes > PAGE_LIMIT_BYTES).map(page => page.line)).toEqual([]);
});

it('freshness: the committed changelog page is current', () => {
  expect(() => execFileSync('node', ['scripts/build-changelog.mjs', '--check'], {
    cwd: path.resolve(__dirname, '..'),
  })).not.toThrow();
});
