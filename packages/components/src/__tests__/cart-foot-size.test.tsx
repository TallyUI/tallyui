import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CartFoot } from '../cart/cart-foot';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => (
      <Base ref={ref} {...props} dataSet={{ class: props.className }} />
    ));
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text) };
});

afterEach(cleanup);

describe('CartFoot size', () => {
  it('centres a fixed 44 px square actions button', () => {
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}}
      actions={[{ label: 'Order details', onPress: () => {} }]} />);
    const classes = (screen.getByTestId('cart-foot-more').getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['h-11', 'w-11', 'self-center']));
    expect(classes).not.toContain('min-h-12');
    expect(classes).not.toContain('min-w-12');
  });

  it("draws v2's 18 px more icon on a rounded-lg box", () => {
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}}
      actions={[{ label: 'Order details', onPress: () => {} }]} />);
    const more = screen.getByTestId('cart-foot-more');
    const classes = (more.getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['rounded-lg', 'h-11', 'w-11']));
    expect(classes).not.toContain('rounded-md');
    const svg = more.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('width')).toBe('18');
    expect(svg?.getAttribute('height')).toBe('18');
    expect(more.textContent).not.toContain('⋮');
  });

  it('gives Checkout a 56 px minimum height and fills the remaining width', () => {
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}} />);
    const classes = (screen.getByTestId('cart-checkout').getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['min-h-14', 'flex-1']));
    expect(classes).not.toContain('min-h-12');
  });

  it("gives Checkout v2's commit radius, padding and label size", () => {
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}} />);
    const checkout = screen.getByTestId('cart-checkout');
    const classes = (checkout.getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['rounded-lg', 'px-6']));
    expect(classes).not.toContain('rounded-md');
    expect(classes).not.toContain('px-4');
    const label = checkout.querySelector('[data-class~="text-primary-foreground"]');
    const labelClasses = (label?.getAttribute('data-class') ?? '').split(/\s+/);
    expect(labelClasses).toEqual(expect.arrayContaining(['text-lg', 'font-semibold']));
  });

  it('keeps the Checkout minimum height and opacity when disabled', () => {
    render(<CartFoot total={{ amount: 3125, currency: 'EUR' }} onCheckout={() => {}} disabled />);
    const classes = (screen.getByTestId('cart-checkout').getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['min-h-14', 'opacity-50']));
  });
});
