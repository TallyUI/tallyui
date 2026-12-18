import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildSets } from './build-sets.mjs';

const files = buildSets();

it('buildSets returns the three icon sets and the notice', () => {
  expect(Object.keys(files).sort()).toEqual(['NOTICE.md', 'hugeicons.tsx', 'phosphor.tsx', 'tabler.tsx']);
});

it('every committed icon set file equals a fresh build', () => {
  const sets = path.join(process.cwd(), 'packages/components/src/ui/icon/sets');
  for (const [file, contents] of Object.entries(files)) {
    expect(contents, file).toBe(readFileSync(path.join(sets, file), 'utf8'));
  }
});
