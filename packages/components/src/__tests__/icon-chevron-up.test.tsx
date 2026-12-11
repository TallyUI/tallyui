import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ChevronDownIcon, ChevronUpIcon, IconSetProvider, tablerIconSet } from '../ui';

it('ChevronUpIcon comes from the barrel and draws an svg', () => {
  expect(render(<ChevronUpIcon />).container.querySelector('svg')).toBeTruthy();
});

it('ChevronUpIcon draws the Tabler chevronUp glyph under the provider', () => {
  const Tabler = tablerIconSet.chevronUp;
  const direct = render(<Tabler width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={tablerIconSet}><ChevronUpIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});

it('draws different up and down chevrons without a provider', () => {
  const up = render(<ChevronUpIcon />).container.querySelector('svg');
  const down = render(<ChevronDownIcon />).container.querySelector('svg');
  expect(down?.innerHTML).toBeTruthy();
  expect(up?.innerHTML).not.toBe(down?.innerHTML);
});
