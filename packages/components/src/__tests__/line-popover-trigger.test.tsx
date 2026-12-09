import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LinePopover } from '../sale/line-popover';

afterEach(cleanup);

// jsdom renders no NativeWind classes: read the className the nearest component above a host node was rendered with.
function renderedClassName(node: Element) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  return fiber.memoizedProps?.className;
}

it.each(['price', 'quantity'] as const)('W1: the %s trigger rests as v2\'s quiet cell: a hover and press wash, no border', (kind) => {
  render(<LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 1250 : 1} onApply={() => null} />);
  const className = renderedClassName(screen.getByTestId(`${kind}-popover-trigger`));
  expect(className).toContain('web:hover:bg-accent');
  expect(className).toContain('active:bg-accent');
  expect(className).not.toContain('border');
});
