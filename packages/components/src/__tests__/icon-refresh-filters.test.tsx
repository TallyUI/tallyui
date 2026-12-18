import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FiltersIcon, IconSetProvider, RefreshIcon, tablerIconSet } from '../ui';

it('RefreshIcon and FiltersIcon come from the barrel and each draws an svg with a path', () => {
  for (const Glyph of [RefreshIcon, FiltersIcon]) {
    const { container, unmount } = render(<Glyph />);
    expect(container.querySelector('svg path')).toBeTruthy();
    unmount();
  }
});

it('RefreshIcon and FiltersIcon without a provider draw their own Tabler paths', () => {
  const refresh = render(<RefreshIcon />).container.querySelectorAll('svg path');
  expect(refresh).toHaveLength(1);
  expect(refresh[0].getAttribute('d')).toBe('M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4');
  const filters = render(<FiltersIcon />).container.querySelectorAll('svg path');
  expect(filters).toHaveLength(1);
  expect(filters[0].getAttribute('d')).toBe('M12 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 6h8m4 0h4M6 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0m-2 0h2m4 0h10m-5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 18h11m4 0h1');
});

it("under the Tabler provider each draws the set's glyph", () => {
  for (const [Glyph, name] of [[RefreshIcon, 'refresh'], [FiltersIcon, 'filters']] as const) {
    const Tabler = tablerIconSet[name];
    const direct = render(<Tabler width={24} height={24} />).container.querySelector('svg');
    const { container } = render(<IconSetProvider set={tablerIconSet}><Glyph /></IconSetProvider>);
    const viaName = container.querySelector('svg');
    expect(viaName?.innerHTML).toBeTruthy();
    expect(viaName?.innerHTML).toBe(direct?.innerHTML);
  }
});
