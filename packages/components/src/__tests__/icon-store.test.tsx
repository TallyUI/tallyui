import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { IconSetProvider, StoreIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('StoreIcon comes from the barrel and draws an svg with a path', () => {
  const { container } = render(<StoreIcon />);
  expect(container.querySelector('svg path')).toBeTruthy();
});

it.each([
  ['Tabler', tablerIconSet],
  ['Phosphor', phosphorIconSet],
  ['Hugeicons', hugeiconsIconSet],
] as const)('under the %s provider StoreIcon draws the set’s store glyph', (_, set) => {
  const Glyph = set.store;
  const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={set}><StoreIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});
