// Guards UI export mentions, named icon documentation, dedicated page titles and sidebar coverage.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const docsDir = path.join(repoRoot, 'apps/web/content/docs/ui');
const { pages } = JSON.parse(readFileSync(path.join(docsDir, 'meta.json'), 'utf8'));
const docs = new Map(readdirSync(docsDir).filter((file) => file.endsWith('.mdx')).map((file) =>
  [path.basename(file, '.mdx'), readFileSync(path.join(docsDir, file), 'utf8')] as const));
const source = readFileSync(path.join(repoRoot, 'packages/components/src/ui/index.ts'), 'utf8');
const names = [...source.matchAll(/export\s*\{([^}]+)\}\s*from\s/g)].flatMap((match) =>
  match[1].split(',').map((name) => name.trim())
    // PascalCase with a lowercase letter somewhere: keeps XIcon and HStack, leaves CONSTANTS out.
    .filter((name) => !name.startsWith('type ') && /^[A-Z](?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*$/.test(name)),
);
const dedicatedPages = new Map([
  ['StatusBadge', 'status-badge'], ['ToneDisc', 'tone-disc'], ['Notice', 'notice'],
  ['EmptyState', 'empty-state'],
  ['ConfirmDialog', 'confirm-dialog'], ['Calendar', 'calendar'],
]);

describe('UI docs coverage', () => {
  it('finds at least 158 UI exports', () => {
    expect(names.length).toBeGreaterThanOrEqual(158);
  });

  for (const name of names) {
    const word = new RegExp(`\\b${name}\\b`);
    if (name.endsWith('Icon')) {
      it(`lists ${name} on icon`, () => {
        expect(docs.get('icon')).toMatch(word);
      });
    } else {
      it(`documents ${name}`, () => {
        expect([...docs.values()].some((content) => word.test(content))).toBe(true);
        const slug = dedicatedPages.get(name);
        if (slug) {
          expect(docs.has(slug), `Missing ${slug}.mdx`).toBe(true);
          const frontmatter = docs.get(slug)?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
          expect(frontmatter).toMatch(new RegExp(`^title: ${name}\\r?$`, 'm'));
        }
      });
    }
  }

  for (const slug of docs.keys()) {
    it(`lists ${slug} in meta.json`, () => {
      expect(pages).toContain(slug);
    });
  }
});
