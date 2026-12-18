import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { IconSetProvider, UserPlusIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('UserPlusIcon comes from the barrel and draws an svg with a path', () => {
  const { container } = render(<UserPlusIcon />);
  expect(container.querySelector('svg path')).toBeTruthy();
});

it.each([
  ['Tabler', tablerIconSet],
  ['Phosphor', phosphorIconSet],
  ['Hugeicons', hugeiconsIconSet],
] as const)('under the %s provider UserPlusIcon draws the set’s addCustomer glyph', (_, set) => {
  const Glyph = set.addCustomer;
  const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={set}><UserPlusIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});
