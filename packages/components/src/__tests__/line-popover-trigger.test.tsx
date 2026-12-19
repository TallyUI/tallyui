import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LinePopover } from '../sale/line-popover';
import { renderedClassName, renderedClasses, renderedProp } from './fiber';

afterEach(cleanup);

it('W1: the price trigger rests as v2\'s quiet cell: a hover and press wash, no border', () => {
  render(<LinePopover kind="price" lineName="Shirt" currency="EUR" value={1250} onApply={() => null} />);
  const className = renderedClassName(screen.getByTestId('price-popover-trigger'));
  expect(className).toContain('web:hover:bg-accent');
  expect(className).toContain('active:bg-accent');
  expect(className).not.toContain('border');
});

it('W1q: the quantity trigger rests in v2\'s field box: a 1 px border, the card fill, 8 px radius, 44 px high', () => {
  render(<LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={() => null} />);
  const trigger = renderedClasses(screen.getByTestId('quantity-popover-trigger'));
  expect(trigger).toEqual(expect.arrayContaining([
    'border', 'border-border', 'bg-card', 'rounded-lg', 'h-11', 'min-w-9', 'max-w-11', 'web:hover:bg-accent', 'active:bg-accent',
  ]));
  expect(trigger).toContain('px-0');
  expect(trigger).not.toContain('px-1');
  expect(trigger).not.toContain('max-w-12');
  expect(trigger).not.toContain('rounded-md');
  const value = renderedClasses(screen.getByTestId('quantity-popover-trigger-value'));
  expect(value).toContain('font-semibold');
  expect(value).toContain('text-base');
  expect(value).not.toContain('text-sm');
});

it('the quantity trigger caps its box at 44 px and clips its number to one line as v2', () => {
  render(<LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1234567890123} onApply={() => null} />);
  const trigger = renderedClassName(screen.getByTestId('quantity-popover-trigger'));
  expect(trigger).toContain('max-w-11');
  expect(trigger).not.toContain('self-stretch');
  expect(trigger).not.toContain('-mx-1');
  const value = screen.getByTestId('quantity-popover-trigger-value');
  expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBe(1);
  expect(renderedClassName(value)).toContain('max-w-full');
  expect(renderedClasses(value)).toContain('text-xs');
  expect(value.textContent).toBe('1234567890123');
});

it('the price trigger fills its cell with v2\'s 4 px bleed and clips a long price to one line', () => {
  render(<LinePopover kind="price" lineName="Shirt" currency="EUR" value={12345600} onApply={() => null} />);
  const trigger = renderedClassName(screen.getByTestId('price-popover-trigger'));
  expect(trigger).toContain('-mx-1');
  expect(trigger).toContain('self-stretch');
  expect(trigger).toContain('items-end');
  expect(trigger).not.toContain('max-w-11');
  const value = screen.getByTestId('price-popover-trigger-value');
  expect(renderedProp(value, 'numberOfLines', { skipHost: true })).toBe(1);
  expect(renderedClassName(value)).toContain('max-w-full');
  expect(value.textContent).toContain('123,456.00');
});
