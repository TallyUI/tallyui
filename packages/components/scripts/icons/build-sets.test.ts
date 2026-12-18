import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildSets } from './build-sets.mjs';

const files = buildSets();

it('credits Tabler under Hugeicons and draws its backspace path with the Tabler stroke rewrite', () => {
  expect(files['NOTICE.md']).toMatch(/^- hugeicons: .*\n {2}- backspace: backspace from @iconify-json\/tabler@/m);
  const glyph = files['hugeicons.tsx'].match(/function HugeiconsBackspace\([\s\S]*?\n\}/)?.[0];
  expect(glyph).toContain('strokeWidth="1.5"');
  expect(glyph).toContain('d="M20 6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5-5a1.5 1.5 0 0 1 0-2l5-5zm-8 4l4 4m0-4l-4 4"');
});

it('buildSets returns the three icon sets and the notice', () => {
  expect(Object.keys(files).sort()).toEqual(['NOTICE.md', 'hugeicons.tsx', 'phosphor.tsx', 'tabler.tsx']);
});

it('every committed icon set file equals a fresh build', () => {
  const sets = path.join(process.cwd(), 'packages/components/src/ui/icon/sets');
  for (const [file, contents] of Object.entries(files)) {
    expect(contents, file).toBe(readFileSync(path.join(sets, file), 'utf8'));
  }
});
