import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ICON_NAMES, IconSetProvider, SearchIcon, hugeiconsIconSet, phosphorIconSet } from '../ui';

describe.each([
  ['hugeicons', hugeiconsIconSet, '0 0 24 24'],
  ['phosphor', phosphorIconSet, '0 0 256 256'],
] as const)('%s', (family, set, viewBox) => {
  it('covers exactly ICON_NAMES in the set and its source map', () => {
    expect(Object.keys(set)).toEqual([...ICON_NAMES]);
    const file = path.join(process.cwd(), `packages/components/scripts/icons/maps/${family}.json`);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')))).toEqual([...ICON_NAMES]);
  });

  it('NOTICE.md carries the family licence text', () => {
    const summary = path.join(process.cwd(), 'packages/components/src/ui/icon/sets/NOTICE.md');
    const license = path.join(process.cwd(), `packages/components/scripts/icons/licenses/${family}.txt`);
    expect(readFileSync(summary, 'utf8')).toContain(readFileSync(license, 'utf8').trimEnd());
  });

  it('draws a distinct, correctly named glyph for each icon on the family grid', () => {
    const file = path.join(process.cwd(), `packages/components/scripts/icons/maps/${family}.json`);
    const map: Record<(typeof ICON_NAMES)[number], string> = JSON.parse(readFileSync(file, 'utf8'));
    const bodies = new Set<string>();
    for (const name of ICON_NAMES) {
      // v2's phosphor.json maps "wordpress" to "tabler:brand-wordpress".
      const tabler = map[name].startsWith('tabler:');
      if (map[name].includes(':') && !tabler) {
        throw new Error('unknown source family ' + map[name].split(':')[0]);
      }
      const Glyph = set[name];
      expect(Glyph.name, name).toBe(`${family[0].toUpperCase()}${family.slice(1)}${name[0].toUpperCase()}${name.slice(1)}`);
      const { container, unmount } = render(<Glyph />);
      const svg = container.querySelector('svg')!;
      expect(svg.getAttribute('viewBox'), name).toBe(tabler ? '0 0 24 24' : viewBox);
      bodies.add(svg.innerHTML);
      if (family === 'hugeicons' || tabler) {
        const strokes = container.querySelectorAll('[stroke-width]');
        expect(strokes.length, name).toBeGreaterThan(0);
        strokes.forEach((element) => expect(element.getAttribute('stroke-width'), name).toBe('1.5'));
        expect(container.querySelector('[stroke="currentColor"]'), name).toBeTruthy();
      } else {
        const paths = container.querySelectorAll('path');
        expect(paths.length, name).toBeGreaterThan(0);
        paths.forEach((element) => expect(element.getAttribute('fill'), name).toBe('currentColor'));
        expect(container.querySelector('[stroke], [stroke-width]'), name).toBeNull();
      }
      unmount();
    }
    expect(bodies.size).toBe(ICON_NAMES.length);
  });
});

it('draws the Phosphor search glyph with the caller’s size and label', () => {
  const { container } = render(
    <IconSetProvider set={phosphorIconSet}><SearchIcon size={20} accessibilityLabel="Find" /></IconSetProvider>,
  );
  expect(container.querySelectorAll('svg')).toHaveLength(1);
  const svg = container.querySelector('svg')!;
  expect(svg.getAttribute('width')).toBe('20');
  expect(svg.getAttribute('viewBox')).toBe('0 0 256 256');
  expect(svg.getAttribute('aria-label')).toBe('Find');
});
