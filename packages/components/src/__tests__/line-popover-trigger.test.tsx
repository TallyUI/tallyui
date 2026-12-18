import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LinePopover } from '../sale/line-popover';
import { renderedClassName } from './fiber';

afterEach(cleanup);

it.each(['price', 'quantity'] as const)('W1: the %s trigger rests as v2\'s quiet cell: a hover and press wash, no border', (kind) => {
  render(<LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 1250 : 1} onApply={() => null} />);
  const className = renderedClassName(screen.getByTestId(`${kind}-popover-trigger`));
  expect(className).toContain('web:hover:bg-accent');
  expect(className).toContain('active:bg-accent');
  expect(className).not.toContain('border');
});
