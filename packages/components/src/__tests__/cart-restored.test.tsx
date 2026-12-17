import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Cart } from '../sale/cart';
import { SaleHarness, sale } from './sale-harness';

afterEach(cleanup);

it('explains that the sale was brought back and lets the cashier dismiss the notice', () => {
  const restored = { at: '2026-12-17T10:00:00.000Z' };
  const dismissRestored = vi.fn();
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, restored, dismissRestored }} />}</SaleHarness>);
  const notice = within(screen.getByTestId('cart-restored'));
  expect(notice.getByText('Sale brought back')).toBeTruthy();
  expect(notice.getByText('The till stopped during this sale. It is back as it was, with the payments already taken.')).toBeTruthy();
  fireEvent.click(notice.getByRole('button', { name: 'Dismiss' }));
  expect(dismissRestored).toHaveBeenCalledTimes(1);
});

it('hides the notice when the sale was not restored', () => {
  render(<SaleHarness>{() => <Cart sale={{ ...sale, restored: null, dismissRestored: sale.dismissRestored }} />}</SaleHarness>);
  expect(screen.queryByTestId('cart-restored')).toBeNull();
});
