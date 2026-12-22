import { cleanup, render, screen, within } from '@testing-library/react';
import { Pressable } from 'react-native';
import { afterEach, expect, it } from 'vitest';
import { CartLine } from '../cart/cart-line';
import { renderedClasses, renderedProp } from './fiber';

afterEach(cleanup);

const eur = (amount: number) => ({ amount, currency: 'EUR' });
const line = { name: 'Coffee', quantity: 2, unitPrice: eur(500), lineTotal: eur(900), locale: 'en' };

it('L1: the Total cell strikes the original above the discounted total', () => {
  render(<CartLine {...line} lineOriginalTotal={eur(1000)} />);
  const original = screen.getByTestId('cart-line-original-total');
  const total = screen.getByText('€9.00');
  expect(original).toBe(screen.getByLabelText('Before discount €10.00'));
  expect(original.textContent).toBe('€10.00');
  expect(original.style.textDecoration).toContain('line-through');
  expect(renderedClasses(original)).toEqual(expect.arrayContaining(['leading-tight', 'text-muted-foreground', 'text-base', 'line-through']));
  expect(renderedProp(original, 'numberOfLines', { skipHost: true })).toBe(1);
  expect(original.parentElement).toBe(total.parentElement);
  expect(total.parentElement!.textContent).toBe('€10.00€9.00');
});

it('L2: turning off On Sale for Total leaves only the discounted amount', () => {
  render(<CartLine {...line} lineOriginalTotal={eur(1000)} columns={{ total: { onSale: false } }} />);
  expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
  expect(screen.getByText('€9.00').parentElement!.textContent).toBe('€9.00');
});

it('L3: a missing, equal or lower original leaves only the total', () => {
  const { rerender } = render(<CartLine {...line} />);
  for (const original of [undefined, eur(900), eur(800)]) {
    rerender(<CartLine {...line} lineOriginalTotal={original} />);
    expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
    expect(screen.getByText('€9.00').parentElement!.textContent).toBe('€9.00');
  }
});

it('L4: a different or unformattable currency leaves the total or its dash alone', () => {
  const { rerender } = render(<CartLine {...line} lineOriginalTotal={{ amount: 1000, currency: 'USD' }} />);
  expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
  expect(screen.getByText('€9.00').parentElement!.textContent).toBe('€9.00');
  rerender(<CartLine {...line} lineTotal={{ amount: 900, currency: 'XXX' }} lineOriginalTotal={{ amount: 1000, currency: 'XXX' }} />);
  expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
  expect(screen.getByText('—').parentElement!.textContent).toBe('—');
});

it('L5: hiding Total also hides the struck original', () => {
  render(<CartLine {...line} lineOriginalTotal={eur(1000)} columns={{ total: { show: false } }} />);
  expect(screen.queryByTestId('cart-line-original-total')).toBeNull();
  expect(screen.queryByText('€10.00')).toBeNull();
  expect(screen.queryByText('€9.00')).toBeNull();
});

it('L6: wrapTotal puts both amounts inside the press target', () => {
  render(<CartLine {...line} lineOriginalTotal={eur(1000)} wrapTotal={(content) => <Pressable accessibilityRole="button">{content}</Pressable>} />);
  const target = within(screen.getByRole('button'));
  expect(target.getByTestId('cart-line-original-total').textContent).toBe('€10.00');
  expect(target.getByText('€9.00')).toBeTruthy();
});
