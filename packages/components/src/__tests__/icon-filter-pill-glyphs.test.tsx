import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CategoryIcon, CurrencyIcon, FeaturedIcon, IconSetProvider, WarehouseIcon,
  hugeiconsIconSet, phosphorIconSet, tablerIconSet,
} from '../ui';

const icons = [
  {
    name: 'warehouse',
    Icon: WarehouseIcon,
    d: 'M3 21V8l9-4l9 4v13M13 13h4v8H7v-6h6M13 21v-9a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3',
  },
  {
    name: 'featured',
    Icon: FeaturedIcon,
    d: 'm12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z',
  },
  {
    name: 'currency',
    Icon: CurrencyIcon,
    d: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M14.8 9A2 2 0 0 0 13 8h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1-1.8-1M12 7v10',
  },
  {
    name: 'category',
    Icon: CategoryIcon,
    d: 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2',
  },
] as const;

it.each(icons)('$name draws its own Tabler path without a provider', ({ Icon, d }) => {
  const paths = render(<Icon />).container.querySelectorAll('svg path');
  expect(paths).toHaveLength(1);
  expect(paths[0].getAttribute('d')).toBe(d);
});

describe.each([
  ['Tabler', tablerIconSet],
  ['Phosphor', phosphorIconSet],
  ['Hugeicons', hugeiconsIconSet],
] as const)('%s product filter glyphs', (_, set) => {
  it.each(icons)('provides $name and draws it through IconSetProvider', ({ name, Icon }) => {
    const Glyph = set[name];
    expect(Glyph).toBeDefined();
    const direct = render(<Glyph width={24} height={24} />).container.querySelector('svg');
    const { container } = render(<IconSetProvider set={set}><Icon /></IconSetProvider>);
    const viaName = container.querySelector('svg');
    expect(viaName?.innerHTML).toBeTruthy();
    expect(viaName?.innerHTML).toBe(direct?.innerHTML);
  });
});
