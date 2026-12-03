// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

// SyncContext.fetch is the fetch a connector sends its requests with (a host's meteredFetch, for example), so no
// connector source may use the bare global fetch: each call is `(context.fetch ?? globalThis.fetch)(...)`, and a
// helper's default is `init.fetch ?? globalThis.fetch`. A direct `globalThis.fetch(`, `window.fetch(` or `self.fetch(`
// call ignores the context just as a bare `fetch(` does, and so does the bare global taken as a value (`?? fetch`,
// `= fetch`), which hides it behind an alias; all of these are flagged.
const connectors = fileURLToPath(new URL('../../../connectors/', import.meta.url));
const BARE_FETCH = /(^|[^.\w])fetch\(|(globalThis|window|self)\.fetch\(|(\?\?|=)\s*fetch(?![\w(])/;
const CONTEXT_FETCH = /\?\? globalThis\.fetch\)/g;
// Paths relative to connectors/. commands/http.ts binds `const fetch = options.fetch ?? globalThis.fetch` and then calls
// that `fetch(`, so it is exempt as a whole file; no other file is.
const BOUND_FETCH_FILES = ['woocommerce/src/commands/http.ts'];

/** `file:line` for every bare fetch call in one source file. */
function bareFetchCalls(file: string, source: string): string[] {
  if (BOUND_FETCH_FILES.includes(file)) return [];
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
    const bound = 'const fetch = options.fetch ?? globalThis.fetch;\nawait fetch(url);';
    expect(bareFetchCalls('woocommerce/src/commands/http.ts', bound)).toEqual([]);
    expect(bareFetchCalls('bound.ts', bound)).toEqual(['bound.ts:2']);
  });

  it('flags the bare global as a value and window or self fetch, and passes the globalThis default (self-test)', () => {
    const fixture = ['const doFetch = init.fetch ?? fetch;', 'const { fetch: doFetch = fetch } = init;', 'await window.fetch(url);',
      'await self.fetch(url);', 'const doFetch = init.fetch ?? globalThis.fetch;', 'const { fetch: doFetch = globalThis.fetch } = init;'].join('\n');
    expect(bareFetchCalls('fixture.ts', fixture)).toEqual(['fixture.ts:1', 'fixture.ts:2', 'fixture.ts:3', 'fixture.ts:4']);
  });

  it('has no bare fetch( call under connectors/*/src', () => {
    const files = readdirSync(connectors, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .flatMap((entry) => sources(join(connectors, entry.name, 'src')));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((file) => bareFetchCalls(file.slice(connectors.length), readFileSync(file, 'utf8')))).toEqual([]);
  });
});
