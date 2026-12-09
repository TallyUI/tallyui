import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ToastClose } from '../ui';

afterEach(cleanup);

// jsdom renders no NativeWind classes: read the className the nearest component above a host node was rendered with.
function ownClassName(node: Element) {
  const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))!;
  type Fiber = { type: unknown; memoizedProps: { className?: string }; return?: Fiber };
  let fiber: Fiber | undefined = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && typeof fiber.type === 'string') fiber = fiber.return;
  return fiber?.memoizedProps.className ?? '';
}
const classes = (node: Element) => ownClassName(node).split(' ');

it('(TC1) hides the close button only on web devices that can hover, so touch-only web and native always show it (#2004)', () => {
  render(<ToastClose testID="toast-close" />);
  const own = classes(screen.getByTestId('toast-close'));
  expect(own).toEqual(expect.arrayContaining(['web:can-hover:opacity-0', 'web:group-hover:opacity-100', 'web:hover:opacity-100', 'web:focus:opacity-100']));
  expect(own).not.toContain('opacity-0');
});

it('(TC2) still merges a className passed by the caller', () => {
  render(<ToastClose testID="toast-close" className="right-4" />);
  const own = classes(screen.getByTestId('toast-close'));
  expect(own).toContain('right-4');
  expect(own).not.toContain('right-2');
  expect(own).toContain('web:can-hover:opacity-0');
});
