import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BoxIcon, FileInvoiceIcon, IconSetProvider, TagIcon, TruckIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

describe.each([
  { Icon: BoxIcon, name: 'product' },
  { Icon: FileInvoiceIcon, name: 'invoice' },
  { Icon: TagIcon, name: 'tag' },
  { Icon: TruckIcon, name: 'shipping' },
] as const)('$name', ({ Icon, name }) => {
  it(`${Icon.displayName} comes from the barrel and draws an svg with a path or shape`, () => {
    const { container } = render(<Icon />);
    expect(container.querySelector('svg')?.childElementCount).toBeGreaterThan(0);
  });

  it(`${Icon.displayName} without a provider draws the Tabler set's glyph`, () => {
    const Glyph = tablerIconSet[name];
    const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg')!;
    const fallback = render(<Icon />).container.querySelector('svg')!;
    if (name === 'product') {
      const attributes = / (?:stroke-width|stroke|stroke-linecap|stroke-linejoin|fill)="[^"]*"/g;
      expect(fallback.innerHTML.replace(attributes, '')).toBe(direct.innerHTML.replace(attributes, ''));
    } else {
      // Tabler wraps these paths in a group, while the fallback uses a fragment.
      expect(Array.from(fallback.querySelectorAll('path'), (path) => path.getAttribute('d'))).toEqual(
        Array.from(direct.querySelectorAll('path'), (path) => path.getAttribute('d')),
      );
    }
  });

  it.each([
    ['Tabler', tablerIconSet],
    ['Phosphor', phosphorIconSet],
    ['Hugeicons', hugeiconsIconSet],
  ] as const)(`under the %s provider ${Icon.displayName} draws the set's ${name} glyph`, (_, set) => {
    const Glyph = set[name];
    const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
    const { container } = render(<IconSetProvider set={set}><Icon /></IconSetProvider>);
    const viaName = container.querySelector('svg');
    expect(viaName?.innerHTML).toBeTruthy();
    expect(viaName?.innerHTML).toBe(direct?.innerHTML);
  });
});
