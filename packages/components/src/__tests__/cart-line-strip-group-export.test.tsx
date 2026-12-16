import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text, View } from 'react-native';
import { CartLineStrip, CartLineStripGroup } from '../index';
import { CartLineStripGroup as fromModule } from '../cart/cart-line-strip';

const matchMedia = window.matchMedia;
const rows = ['A', 'B'].map((name) => (
  <CartLineStrip key={name} name={name} onRemove={vi.fn()}>
    {(wrapTotal) => <View>{wrapTotal(<Text>€1</Text>)}</View>}
  </CartLineStrip>
));

describe('CartLineStripGroup public export', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn((media: string) => ({
      media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList);
  });
  afterEach(() => { cleanup(); window.matchMedia = matchMedia; });

  it('X1: exports the group from the cart line strip module', () => {
    expect(CartLineStripGroup).toBe(fromModule);
  });

  it('X2: opening B closes A in the same group', () => {
    render(<CartLineStripGroup>{rows}</CartLineStripGroup>);
    const totalA = screen.getByRole('button', { name: 'Edit total of A' });
    const totalB = screen.getByRole('button', { name: 'Edit total of B' });
    fireEvent.click(totalA);
    expect(totalA.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(totalB);
    expect(totalA.getAttribute('aria-expanded')).toBe('false');
    expect(totalB.getAttribute('aria-expanded')).toBe('true');
  });

  it('X3: the function child can close the open strip', () => {
    let closeOpen!: () => void;
    render(<CartLineStripGroup>{(close) => { closeOpen = close; return rows; }}</CartLineStripGroup>);
    const totalA = screen.getByRole('button', { name: 'Edit total of A' });
    fireEvent.click(totalA);
    expect(totalA.getAttribute('aria-expanded')).toBe('true');
    act(closeOpen);
    expect(totalA.getAttribute('aria-expanded')).toBe('false');
  });
});
