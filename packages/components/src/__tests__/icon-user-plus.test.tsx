import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { IconSetProvider, UserPlusIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('UserPlusIcon comes from the barrel and draws an svg with a path', () => {
  const { container } = render(<UserPlusIcon />);
  expect(container.querySelector('svg path')).toBeTruthy();
});

it('UserPlusIcon without a provider draws its own Tabler user-plus path', () => {
  const { container } = render(<UserPlusIcon />);
  const paths = container.querySelectorAll('svg path');
  expect(paths).toHaveLength(1);
  expect(paths[0].getAttribute('d')).toBe('M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0m8 12h6m-3-3v6M6 21v-2a4 4 0 0 1 4-4h4');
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
