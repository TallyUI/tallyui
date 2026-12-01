import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ICON_NAMES, IconSetProvider, SearchIcon, tablerIconSet } from '../ui';

it('the Tabler set names every icon and nothing else', () => {
  expect(Object.keys(tablerIconSet)).toEqual([...ICON_NAMES]);
});

it('every Tabler glyph draws on the 24 grid at stroke 1.5', () => {
  for (const name of ICON_NAMES) {
    const Glyph = tablerIconSet[name];
    const { container, unmount } = render(<Glyph width={16} height={16} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox'), name).toBe('0 0 24 24');
    expect(svg?.querySelector('path, circle, rect, line, polyline, polygon, ellipse'), name).toBeTruthy();
    const strokes = container.querySelectorAll('[stroke-width]');
    expect(strokes.length, name).toBeGreaterThan(0);
    strokes.forEach((element) => expect(element.getAttribute('stroke-width'), name).toBe('1.5'));
    expect(container.querySelector('[stroke-width="2"]'), name).toBeNull();
    unmount();
  }
});

it("a built-in glyph draws the Tabler glyph under the provider with the caller's props", () => {
  const { container } = render(
    <IconSetProvider set={tablerIconSet}><SearchIcon size={20} color="blue" accessibilityLabel="Find" /></IconSetProvider>,
  );
  expect(container.querySelectorAll('svg')).toHaveLength(1);
  const svg = container.querySelector('svg');
  expect(svg?.getAttribute('width')).toBe('20');
  expect(svg?.getAttribute('color')).toBe('blue');
  expect(svg?.getAttribute('role')).toBe('img');
  expect(svg?.getAttribute('aria-label')).toBe('Find');
  expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
  expect(svg?.querySelector('path[stroke="currentColor"]')).toBeTruthy();
  expect(svg?.querySelector('circle')).toBeNull();
});

it("the generator's map covers exactly ICON_NAMES", () => {
  const file = path.join(process.cwd(), 'packages/components/scripts/icons/maps/tabler.json');
  expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')))).toEqual([...ICON_NAMES]);
});

it('each name is wired to its own Tabler glyph', () => {
  const htmls = ICON_NAMES.map((name) => {
    const Glyph = tablerIconSet[name];
    expect(Glyph.name, name).toBe(`Tabler${name[0].toUpperCase()}${name.slice(1)}`);
    const { container, unmount } = render(<Glyph width={16} height={16} />);
    const html = container.innerHTML;
    unmount();
    return html;
  });
  expect(new Set(htmls).size).toBe(ICON_NAMES.length);
});

it("LICENSE.md carries Tabler's full licence text", () => {
  const notice = path.join(process.cwd(), 'packages/components/src/ui/icon/sets/LICENSE.md');
  const license = path.join(process.cwd(), 'packages/components/scripts/icons/licenses/tabler.txt');
  expect(readFileSync(notice, 'utf8')).toContain(readFileSync(license, 'utf8').trimEnd());
});
