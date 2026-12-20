import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { afterEach, expect, it } from 'vitest';
import { paymentMethodOf } from '@tallyui/core';
import { Tender } from '../sale/tender';
import { ICON_NAMES, IconSetProvider, type IconSet } from '../ui';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const set = Object.fromEntries(ICON_NAMES.map((name) => [name, ({ testID, ...props }: SvgProps) => (
  <svg data-testid={testID} data-glyph={name} {...(props as object)} />
)])) as IconSet;
const settings = { ...pricing, taxRatesPpm: { default: 0 } };

function start(methods?: Parameters<typeof Tender>[0]['methods']) {
  render(
    <IconSetProvider set={set}>
      <SaleHarness settings={settings}>{(sale) => <Tender sale={sale} methods={methods} />}</SaleHarness>
    </IconSetProvider>,
  );
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 2500));
  act(() => sale.startTender('cash'));
}

it('draws a register on the cash tile and a card on the external tile', () => {
  start();
  expect(screen.getByTestId('tender-method-cash-icon').getAttribute('data-glyph')).toBe('register');
  expect(screen.getByTestId('tender-method-external-icon').getAttribute('data-glyph')).toBe('card');
});

it('draws a register on the unavailable cash row', () => {
  start([{ ...paymentMethodOf('cash'), unavailable: { message: 'Drawer jammed' } }, paymentMethodOf('external')]);
  fireEvent.click(screen.getByTestId('tender-unavailable-toggle'));
  expect(screen.getByTestId('tender-unavailable-cash').querySelector('[data-glyph="register"]')).not.toBeNull();
});

it('draws a card on the unavailable external row', () => {
  start([paymentMethodOf('cash'), { ...paymentMethodOf('external'), unavailable: { message: 'Card machine is offline' } }]);
  fireEvent.click(screen.getByTestId('tender-unavailable-toggle'));
  expect(screen.getByTestId('tender-unavailable-external').querySelector('[data-glyph="card"]')).not.toBeNull();
});

it('names the cash button by its title and hides the decorative glyph from screen readers', () => {
  start();
  expect(screen.getByRole('button', { name: 'Cash' })).toBe(screen.getByTestId('tender-method-cash'));
  const icon = screen.getByTestId('tender-method-cash-icon');
  expect(icon.getAttribute('aria-hidden')).toBe('true');
  expect(icon.getAttribute('aria-label')).toBeNull();
});
