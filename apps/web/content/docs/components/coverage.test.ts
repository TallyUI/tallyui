// Guards sale, register, shell, cart, customer, settings, record, order, checkout, product, reports, layout, input, tax, scale and fonts component exports against missing docs pages and sidebar entries.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const docsDir = path.join(repoRoot, 'apps/web/content/docs/components');
const { pages } = JSON.parse(readFileSync(path.join(docsDir, 'meta.json'), 'utf8'));
const names = ['sale', 'register', 'shell', 'cart', 'customer', 'settings', 'record', 'order', 'checkout', 'product', 'reports', 'layout', 'input', 'tax', 'scale', 'fonts'].flatMap((group) => {
  const source = readFileSync(path.join(repoRoot, `packages/components/src/${group}/index.ts`), 'utf8');
  return [...source.matchAll(/export\s*\{([^}]+)\}\s*from\s/g)].flatMap((match) =>
    match[1].split(',').map((name) => name.trim())
      // PascalCase with a lowercase letter somewhere: keeps XIcon and HStack, leaves CONSTANTS out.
      .filter((name) => !name.startsWith('type ') && /^[A-Z](?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*$/.test(name)),
  );
});

describe('sale, register, shell, cart, customer, settings, record, order, checkout, product, reports, layout, input, tax, scale and fonts component docs coverage', () => {
  it('finds at least 141 component exports', () => {
    expect(names.length, 'Parsed sale, register, shell, cart, customer, settings, record, order, checkout, product, reports, layout, input, tax, scale and fonts component exports').toBeGreaterThanOrEqual(141);
  });

  for (const name of names) {
    const slug = name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    it(`documents ${name} at ${slug}`, () => {
      const file = path.join(docsDir, `${slug}.mdx`);
      const message = `${name} (${slug})`;
      expect(existsSync(file), `${message}: missing docs page`).toBe(true);
      const content = readFileSync(file, 'utf8');
      const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
      expect(frontmatter, `${message}: frontmatter title`).toMatch(new RegExp(`^title: ${name}\\r?$`, 'm'));
      expect(pages, `${message}: missing sidebar entry`).toContain(slug);
    });
  }
});
