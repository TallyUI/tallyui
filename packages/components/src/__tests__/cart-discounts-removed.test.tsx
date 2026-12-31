import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { useSale } from '@tallyui/pos';
import { afterEach, expect, it, vi } from 'vitest';
import { Cart } from '../sale/cart';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

type Removed = ReturnType<typeof useSale>['discountsRemoved'];
const show = (discountsRemoved: Removed, dismissDiscountsRemoved = vi.fn()) => {
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, discountsRemoved, dismissDiscountsRemoved }} />}</SaleHarness>);
  return dismissDiscountsRemoved;
};

it.each([
  [true, [], 'the discount on this sale was removed'],
  [false, ['spring'], 'the coupon spring on this sale was removed'],
  [false, ['spring', 'summer'], 'the coupons spring, summer on this sale were removed'],
  [true, ['spring'], 'the discount and the coupon spring on this sale were removed'],
  [true, ['spring', 'summer'], 'the discount and the coupons spring, summer on this sale were removed'],
] as const)('CD1 discount %s and coupons %j: %s', (discount, coupons, what) => {
  show({ discount, coupons });
  expect(within(screen.getByTestId('cart-discounts-removed'))
    .getByText(`The store's settings changed, so ${what}. Check the sale before taking payment.`)).toBeTruthy();
});

it('CD2 shows on an empty cart, and still with a product on it', () => {
  show({ discount: true, coupons: [] });
  expect(sale.order.lineItems).toHaveLength(0);
  expect(screen.getByTestId('cart-discounts-removed')).toBeTruthy();
  act(() => { sale.add(blue, traits); });
  expect(sale.order.lineItems).toHaveLength(1);
  expect(screen.getByTestId('cart-discounts-removed')).toBeTruthy();
});

it('CD3 dismisses only on Dismiss', () => {
  const dismiss = show({ discount: true, coupons: [] });
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByTestId('cart-discounts-removed')).getByRole('button', { name: 'Dismiss' }));
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it('CD4 draws nothing for null, or for a sale from before the field', () => {
  show(null);
  expect(screen.queryByTestId('cart-discounts-removed')).toBeNull();
  cleanup();
  render(<SaleHarness>{({ discountsRemoved: _removed, ...older }) => <Cart sale={older as ReturnType<typeof useSale>} />}</SaleHarness>);
  expect(screen.getByTestId('cart-empty')).toBeTruthy();
  expect(screen.queryByTestId('cart-discounts-removed')).toBeNull();
});
