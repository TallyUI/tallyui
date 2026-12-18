import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CalendarIcon, IconSetProvider, ShoppingCartCheckIcon, tablerIconSet } from '../ui';

it('CalendarIcon comes from the barrel and draws an svg', () => {
  expect(render(<CalendarIcon />).container.querySelector('svg')).toBeTruthy();
});

it('CalendarIcon draws the Tabler calendar glyph under the provider', () => {
  const Tabler = tablerIconSet.calendar;
  const direct = render(<Tabler width={24} height={24} />).container.querySelector('svg');
  const { container } = render(<IconSetProvider set={tablerIconSet}><CalendarIcon /></IconSetProvider>);
  const viaName = container.querySelector('svg');
  expect(viaName?.innerHTML).toBeTruthy();
  expect(viaName?.innerHTML).toBe(direct?.innerHTML);
});

it('draws different calendar and cart-check glyphs without a provider', () => {
  const calendar = render(<CalendarIcon />).container.querySelector('svg');
  const cart = render(<ShoppingCartCheckIcon />).container.querySelector('svg');
  expect(cart?.innerHTML).toBeTruthy();
  expect(calendar?.innerHTML).not.toBe(cart?.innerHTML);
});
