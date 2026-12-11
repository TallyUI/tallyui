import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { CartFoot } from '../cart/cart-foot';
import { Cart } from '../sale/cart';
import { ShortcutProvider } from '../shell/shortcuts';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const total = { amount: 3125, currency: 'EUR' };
const alt = (code: string, key: string, target: Window | HTMLElement = window) => fireEvent.keyDown(target, { code, key, altKey: true });

it('(M1) more alone: the ⋮ is named by its label and calls it without a menu', () => {
  const more = { label: 'Order details', onPress: vi.fn() };
  render(<CartFoot total={total} onCheckout={vi.fn()} more={more} />);
  const trigger = screen.getByTestId('cart-foot-more');
  expect(screen.getByRole('button', { name: 'Order details' })).toBe(trigger);
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  expect(trigger.hasAttribute('aria-expanded')).toBe(false);
  fireEvent.click(trigger);
  expect(more.onPress).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
});

it('(M2) more with actions: the menu lists more first, then the actions', () => {
  const more = { label: 'Order details', onPress: vi.fn() };
  render(<CartFoot total={total} onCheckout={vi.fn()} more={more} actions={[{ label: 'Void', onPress: vi.fn() }]} />);
  const trigger = screen.getByRole('button', { name: 'More actions' });
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  fireEvent.click(trigger);
  const menu = within(screen.getByRole('menu'));
  expect(menu.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Order details', 'Void']);
  fireEvent.click(menu.getByRole('menuitem', { name: 'Order details' }));
  expect(more.onPress).toHaveBeenCalledTimes(1);
});

it('(M3) neither more nor actions: no ⋮', () => {
  render(<CartFoot total={total} onCheckout={vi.fn()} />);
  expect(screen.queryByTestId('cart-foot-more')).toBeNull();
});

it('(M4) a shortcut on more is bound in direct mode', () => {
  const onPress = vi.fn();
  render(<CartFoot total={total} onCheckout={vi.fn()} more={{ label: 'Void order', onPress, shortcut: 'cart.void' }} />,
    { wrapper: ShortcutProvider });
  alt('KeyV', 'v');
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('(M5) Cart with noteSheet and no checkout actions: the ⋮ opens Order details at once', () => {
  render(<><SaleHarness>{current => <Cart sale={current} noteSheet={{}} checkout={{ onCheckout: vi.fn() }} />}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(screen.getByTestId('order-note-sheet')).toBeTruthy();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('(M6) Cart with noteSheet and a Void action keeps the menu', () => {
  render(<><SaleHarness>{current => <Cart sale={current} noteSheet={{}}
    checkout={{ onCheckout: vi.fn(), actions: [{ label: 'Void', onPress: vi.fn() }] }} />}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Order details', 'Void']);
});

it('(M7) switching to direct mode closes the menu for good', () => {
  const props = { total, onCheckout: vi.fn(), more: { label: 'Order details', onPress: vi.fn() } };
  const actions = [{ label: 'Void', onPress: vi.fn() }];
  const { rerender } = render(<CartFoot {...props} actions={actions} />);
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(screen.getByRole('menu')).toBeTruthy();

  rerender(<CartFoot {...props} actions={[]} />);
  expect(screen.queryByRole('menu')).toBeNull();
  const trigger = screen.getByTestId('cart-foot-more');
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  expect(trigger.hasAttribute('aria-expanded')).toBe(false);

  rerender(<CartFoot {...props} actions={actions} />);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByTestId('cart-foot-more').getAttribute('aria-expanded')).toBe('false');
});
