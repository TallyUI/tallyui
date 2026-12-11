import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { CartFoot } from '../cart/cart-foot';
import { Cart } from '../sale/cart';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { ShortcutProvider } from '../shell/shortcuts';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const total = { amount: 3125, currency: 'EUR' };
const alt = (code: string, key: string, target: Window | HTMLElement = window) => fireEvent.keyDown(target, { code, key, altKey: true });
const sales = (current?: string) => ['a', 'b', 'c'].map(id => ({
  id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: current === id,
}));

it('C1 checks out only while the enabled foot is mounted', () => {
  const onCheckout = vi.fn();
  const foot = (disabled: boolean) => <CartFoot total={total} onCheckout={onCheckout} disabled={disabled} />;
  const { rerender } = render(foot(false), { wrapper: ShortcutProvider });
  expect(alt('KeyP', 'p')).toBe(false);
  expect(onCheckout).toHaveBeenCalledTimes(1);
  rerender(foot(true));
  expect(alt('KeyP', 'p')).toBe(true);
  expect(onCheckout).toHaveBeenCalledTimes(1);
  rerender(foot(false));
  rerender(<></>);
  expect(alt('KeyP', 'p')).toBe(true);
  expect(onCheckout).toHaveBeenCalledTimes(1);
});

it('C2 runs only bound foot actions and closes the open menu', () => {
  const onPress = vi.fn();
  const action = { label: 'Void', onPress, destructive: true };
  const props = { total, onCheckout: vi.fn(), disabled: true };
  const { rerender } = render(<CartFoot {...props} actions={[{ ...action, shortcut: 'cart.void' }]} />, { wrapper: ShortcutProvider });
  expect(alt('KeyV', 'v')).toBe(false);
  expect(onPress).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(screen.getByTestId('cart-foot-menu')).toBeTruthy();
  expect(alt('KeyV', 'v', screen.getByRole('menuitem'))).toBe(false);
  expect(onPress).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  rerender(<CartFoot {...props} actions={[action]} />);
  expect(alt('KeyV', 'v')).toBe(true);
  expect(onPress).toHaveBeenCalledTimes(2);
});

it('C3 checks out through Cart only when there is a line', () => {
  const onCheckout = vi.fn();
  render(<SaleHarness>{current => <Cart sale={current} checkout={{ onCheckout }} />}</SaleHarness>, { wrapper: ShortcutProvider });
  expect(alt('KeyP', 'p')).toBe(true);
  expect(onCheckout).not.toHaveBeenCalled();
  act(() => sale.add(blue, traits));
  expect(alt('KeyP', 'p')).toBe(false);
  expect(onCheckout).toHaveBeenCalledTimes(1);
});

it('C4 opens the order discount form only when its control is shown', () => {
  const cart = (orderActions: boolean) => <SaleHarness>{current => <Cart sale={current} orderActions={orderActions} />}</SaleHarness>;
  const { rerender } = render(cart(false), { wrapper: ShortcutProvider });
  act(() => sale.add(blue, traits));
  act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
  expect(alt('KeyD', 'd')).toBe(true);
  expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
  rerender(cart(true));
  expect(alt('KeyD', 'd')).toBe(false);
  expect(screen.getByRole('group', { name: 'Order discount' })).toBeTruthy();
});

it('C4 leaves Alt+D alone on an empty cart', () => {
  render(<SaleHarness>{current => <Cart sale={current} />}</SaleHarness>, { wrapper: ShortcutProvider });
  expect(alt('KeyD', 'd')).toBe(true);
  expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
});

it('C4b leaves Alt+D alone with orderActions false and an order discount chip', () => {
  render(
    <SaleHarness capabilities={{ orderCreate: 5 }}>{current => <Cart sale={current} orderActions={false} />}</SaleHarness>,
    { wrapper: ShortcutProvider },
  );
  act(() => sale.add(blue, traits));
  act(() => { sale.applyDiscount(null, { type: 'fixed', value: 50 }); });
  const chip = `Remove discount Order discount −${formatMoney({ amount: 50, currency: 'EUR' })}`;
  expect(screen.getByRole('button', { name: chip })).toBeTruthy();
  expect(alt('KeyD', 'd')).toBe(true);
  expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
});

it('(C4c) Alt+D puts the cursor in the order discount amount', () => {
  render(<SaleHarness>{current => <Cart sale={current} orderActions />}</SaleHarness>, { wrapper: ShortcutProvider });
  act(() => sale.add(blue, traits));
  alt('KeyD', 'd');
  const form = within(screen.getByRole('group', { name: 'Order discount' }));
  expect(document.activeElement).toBe(form.getByRole('textbox', { name: 'Discount value' }));
});

it('(C4d) the Order discount button opens the form without focusing it', () => {
  render(<SaleHarness>{current => <Cart sale={current} orderActions />}</SaleHarness>, { wrapper: ShortcutProvider });
  act(() => sale.add(blue, traits));
  fireEvent.click(screen.getByRole('button', { name: 'Order discount' }));
  const form = within(screen.getByRole('group', { name: 'Order discount' }));
  expect(document.activeElement).not.toBe(form.getByRole('textbox', { name: 'Discount value' }));
});

it('C5 leaves Alt+Arrow to a focused field, keeps its focus, and starts a new cart from a sale', () => {
  const onSelect = vi.fn();
  const onNew = vi.fn();
  const view = (current: string) => <><input /><OpenSaleTabs sales={sales(current)} currency="EUR" onSelect={onSelect} onNew={onNew} /></>;
  const { rerender } = render(view('b'), { wrapper: ShortcutProvider });
  expect(alt('KeyN', 'n')).toBe(false);
  expect(onNew).toHaveBeenCalledTimes(1);
  expect(alt('ArrowLeft', 'ArrowLeft')).toBe(false);
  const field = screen.getByRole('textbox');
  field.focus();
  // #1545 ruling (c): the field keeps Alt+Arrow (Option+Arrow moves by word).
  expect(alt('ArrowRight', 'ArrowRight', field)).toBe(true);
  expect(onSelect.mock.calls).toEqual([['a']]);
  rerender(view('c'));
  expect(document.activeElement).toBe(field);
});

it('C5 steps to and from the blank cart without wrapping', () => {
  const onSelect = vi.fn();
  const onNew = vi.fn();
  const tabs = (current?: string) => <OpenSaleTabs sales={sales(current)} currency="EUR" onSelect={onSelect} onNew={onNew} />;
  const { rerender } = render(tabs('a'), { wrapper: ShortcutProvider });
  expect(alt('ArrowLeft', 'ArrowLeft')).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onNew).not.toHaveBeenCalled();
  rerender(tabs('c'));
  expect(alt('ArrowRight', 'ArrowRight')).toBe(false);
  expect(onNew).toHaveBeenCalledTimes(1);
  onNew.mockClear();
  rerender(tabs());
  expect(alt('KeyN', 'n')).toBe(true);
  expect(alt('ArrowRight', 'ArrowRight')).toBe(true);
  expect(alt('ArrowLeft', 'ArrowLeft')).toBe(false);
  expect(onNew).not.toHaveBeenCalled();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('c');
});

it('C5b steps exactly once for a modified or plain arrow on a focused tab', () => {
  const onSelect = vi.fn();
  const onNew = vi.fn();
  const tabs = (current: string) => <OpenSaleTabs sales={sales(current)} currency="EUR" onSelect={onSelect} onNew={onNew} />;
  const { rerender } = render(tabs('b'), { wrapper: ShortcutProvider });
  const middle = screen.getByTestId('open-sale-tab-b');
  middle.focus();
  expect(document.activeElement).toBe(middle);
  expect(alt('ArrowRight', 'ArrowRight', middle)).toBe(false);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('c');
  rerender(tabs('c'));
  const last = screen.getByTestId('open-sale-tab-c');
  last.focus();
  expect(document.activeElement).toBe(last);
  expect(alt('ArrowRight', 'ArrowRight', last)).toBe(false);
  expect(onNew).toHaveBeenCalledTimes(1);
  rerender(tabs('b'));
  onSelect.mockClear();
  middle.focus();
  fireEvent.keyDown(middle, { code: 'ArrowRight', key: 'ArrowRight' });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('c');
});

it('C6 leaves checkout, discount and new cart alone without a provider', () => {
  const onCheckout = vi.fn();
  const onSelect = vi.fn();
  const onNew = vi.fn();
  render(<><CartFoot total={total} onCheckout={onCheckout} />
    <SaleHarness>{current => <Cart sale={current} />}</SaleHarness>
    <OpenSaleTabs sales={sales('b')} currency="EUR" onSelect={onSelect} onNew={onNew} /></>);
  act(() => sale.add(blue, traits));
  expect(alt('KeyP', 'p')).toBe(true);
  expect(alt('KeyD', 'd')).toBe(true);
  expect(alt('KeyN', 'n')).toBe(true);
  expect(onCheckout).not.toHaveBeenCalled();
  expect(screen.queryByRole('group', { name: 'Order discount' })).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
  expect(onNew).not.toHaveBeenCalled();
});
