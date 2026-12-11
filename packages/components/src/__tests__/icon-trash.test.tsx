import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ICON_NAMES, IconSetProvider, TrashIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('TrashIcon draws an svg and trash is in ICON_NAMES', () => {
  const { container } = render(<TrashIcon />);
  expect(container.querySelector('svg')).toBeTruthy();
  expect(ICON_NAMES).toContain('trash');
});

for (const [family, set] of Object.entries({ tabler: tablerIconSet, hugeicons: hugeiconsIconSet, phosphor: phosphorIconSet })) {
  it(`TrashIcon draws the ${family} trash glyph under the provider`, () => {
    const Glyph = set.trash;
    const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
    const { container } = render(<IconSetProvider set={set}><TrashIcon /></IconSetProvider>);
    const viaName = container.querySelector('svg');
    expect(viaName?.innerHTML).toBeTruthy();
    expect(viaName?.innerHTML).toBe(direct?.innerHTML);
  });
}
