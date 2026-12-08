import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ChevronLeftIcon, ExternalLinkIcon, IconSetProvider, tablerIconSet } from '../ui';

it('ChevronLeftIcon and ExternalLinkIcon come from the barrel and each draws an svg', () => {
  for (const Glyph of [ChevronLeftIcon, ExternalLinkIcon]) {
    const { container, unmount } = render(<Glyph />);
    expect(container.querySelector('svg')).toBeTruthy();
    unmount();
  }
});

it('ExternalLinkIcon draws the Tabler openExternal glyph under the provider', () => {
  const Tabler = tablerIconSet.openExternal;
  const direct = render(<Tabler width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={tablerIconSet}><ExternalLinkIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});
