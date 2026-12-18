import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LinePopover } from '../sale/line-popover';
import { renderedClassName, renderedProp } from './fiber';

afterEach(cleanup);

it.each(['price', 'quantity'] as const)('W1: the %s trigger rests as v2\'s quiet cell: a hover and press wash, no border', (kind) => {
  render(<LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 1250 : 1} onApply={() => null} />);
  const className = renderedClassName(screen.getByTestId(`${kind}-popover-trigger`));
  expect(className).toContain('web:hover:bg-accent');
  expect(className).toContain('active:bg-accent');
  expect(className).not.toContain('border');
});

it('the quantity trigger caps its box at 44 px and clips its number to one line as v2', () => {
  render(<LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1234567890123} onApply={() => null} />);
  expect(renderedClassName(screen.getByTestId('quantity-popover-trigger'))).toContain('max-w-11');
  const value = screen.getByTestId('quantity-popover-trigger-value');
  expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBe(1);
  expect(renderedClassName(value)).toContain('max-w-full');
  expect(value.textContent).toBe('1234567890123');
});

it('the price trigger keeps its width and wrapping', () => {
  render(<LinePopover kind="price" lineName="Shirt" currency="EUR" value={1250} onApply={() => null} />);
  expect(renderedClassName(screen.getByTestId('price-popover-trigger'))).not.toContain('max-w-11');
  const value = screen.getByTestId('price-popover-trigger-value');
  expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBeUndefined();
});
