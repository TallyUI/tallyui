import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GlobeIcon, IconSetProvider, WordpressIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

for (const [Icon, name] of [[GlobeIcon, 'globe'], [WordpressIcon, 'wordpress']] as const) {
  it(`${Icon.displayName} comes from the barrel and draws an svg with a path`, () => {
    const { container } = render(<Icon />);
    expect(container.querySelector('svg path')).toBeTruthy();
  });

  it.each([
    ['Tabler', tablerIconSet],
    ['Phosphor', phosphorIconSet],
    ['Hugeicons', hugeiconsIconSet],
  ] as const)(`under the %s provider ${Icon.displayName} draws the set’s ${name} glyph`, (_, set) => {
    const Glyph = set[name];
    const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
    const { container } = render(<IconSetProvider set={set}><Icon /></IconSetProvider>);
    const viaName = container.querySelector('svg');
    expect(viaName?.innerHTML).toBeTruthy();
    expect(viaName?.innerHTML).toBe(direct?.innerHTML);
  });
}
