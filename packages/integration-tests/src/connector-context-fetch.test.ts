// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

// SyncContext.fetch is the fetch a connector sends its requests with (a host's meteredFetch, for example), so no
// connector source may call the bare global fetch: each call is `(context.fetch ?? globalThis.fetch)(...)`, or the
// file binds `const fetch = <option> ?? globalThis.fetch` first, as woocommerce commands/http.ts does. A direct
// `globalThis.fetch(` call ignores the context just as a bare `fetch(` does, so it is flagged too.
const connectors = fileURLToPath(new URL('../../../connectors/', import.meta.url));
const BARE_FETCH = /(^|[^.\w])fetch\(|globalThis\.fetch\(/;
const CONTEXT_FETCH = /\?\? globalThis\.fetch\)/g;
const BOUND_FETCH = /const fetch = .+\?\? globalThis\.fetch/;

/** `file:line` for every bare fetch call in one source file. */
function bareFetchCalls(file: string, source: string): string[] {
  if (BOUND_FETCH.test(source)) return [];
  return source.split('\n').flatMap((line, i) => (BARE_FETCH.test(line.replace(CONTEXT_FETCH, '')) ? [`${file}:${i + 1}`] : []));
}

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
  return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
});

describe('connector sources honour SyncContext.fetch', () => {
  it('flags a bare fetch and passes the context form (self-test)', () => {
    const fixture = 'const a = await fetch(url);\nconst b = await (context.fetch ?? globalThis.fetch)(url);\nconst c = globalThis.fetch(url);'
      + '\nconst d = await (options.fetch ?? globalThis.fetch)(url);';
    expect(bareFetchCalls('fixture.ts', fixture)).toEqual(['fixture.ts:1', 'fixture.ts:3']);
    expect(bareFetchCalls('bound.ts', 'const fetch = options.fetch ?? globalThis.fetch;\nawait fetch(url);')).toEqual([]);
  });

  it('has no bare fetch( call under connectors/*/src', () => {
    const files = readdirSync(connectors, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .flatMap((entry) => sources(join(connectors, entry.name, 'src')));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((file) => bareFetchCalls(file.slice(connectors.length), readFileSync(file, 'utf8')))).toEqual([]);
  });
});
