import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ICON_NAMES, IconSetProvider, LockIcon, hugeiconsIconSet, phosphorIconSet, tablerIconSet } from '../ui';

it('LockIcon comes from the barrel and draws an svg with a path', () => {
  const { container } = render(<LockIcon />);
  expect(container.querySelector('svg path')).toBeTruthy();
});

it('includes lock in ICON_NAMES', () => {
  expect(ICON_NAMES).toContain('lock');
});

it.each([
  ['Tabler', tablerIconSet],
  ['Hugeicons', hugeiconsIconSet],
  ['Phosphor', phosphorIconSet],
] as const)("under the %s provider LockIcon draws the set's lock glyph", (_, set) => {
  const Lock = set.lock;
  const direct = render(<Lock width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={set}><LockIcon size={24} /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});
