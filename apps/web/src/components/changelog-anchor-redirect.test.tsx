import { expect, it } from 'vitest';
import { archivedVersionUrl } from './changelog-anchor-redirect';

it('archivedVersionUrl gives the link of an archived version and nothing else', () => {
  document.body.innerHTML = '<h2 id="6620">6.62.0</h2><p><a id="310" href="/docs/changelog/3-0-1#310">3.1.0</a></p>';
  expect(archivedVersionUrl('#310', document)).toBe('/docs/changelog/3-0-1#310');
  expect(archivedVersionUrl('#6620', document)).toBeUndefined();
  expect(archivedVersionUrl('#999', document)).toBeUndefined();
  expect(archivedVersionUrl('', document)).toBeUndefined();
});
