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
