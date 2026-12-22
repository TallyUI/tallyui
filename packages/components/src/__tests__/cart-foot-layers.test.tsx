import { Dialog, PortalHost } from '@tallyui/primitives';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BackHandler, Platform, Pressable } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { CartFoot } from '../cart/cart-foot';

const platform = Platform as { OS: string };
const originalOS = platform.OS;
const total = { amount: 3125, currency: 'EUR' };
const foot = <CartFoot total={total} onCheckout={vi.fn()} actions={[{ label: 'Void', onPress: vi.fn() }]} />;

function installFakeBackHandler() {
  platform.OS = 'android';
  const handlers: Array<() => boolean | null | undefined> = [];
  vi.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    if (!handlers.includes(handler)) handlers.push(handler);
    return {
      remove() {
        const index = handlers.indexOf(handler);
        if (index !== -1) handlers.splice(index, 1);
      },
    };
  });
  vi.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});

  return function press() {
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]?.()) return;
    }
    BackHandler.exitApp();
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  platform.OS = originalOS;
});

function openMenu() {
  const trigger = screen.getByTestId('cart-foot-more');
  fireEvent.click(trigger);
  expect(screen.getByTestId('cart-foot-menu')).toBeTruthy();
  return trigger;
}

function openDialogAboveMenu() {
  render(foot);
  openMenu();
  render(
    <>
      <Dialog.Root defaultOpen>
        <Dialog.Portal>
          <Dialog.Content testID="layer-dialog">
            <Pressable testID="dialog-button" accessibilityLabel="First" />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <PortalHost />
    </>
  );
  expect(screen.getByTestId('layer-dialog')).toBeTruthy();
}

it('B1 consumes Android back and closes the open menu', () => {
  const press = installFakeBackHandler();
  render(foot);
  openMenu();
  act(press);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
});

it('B2 passes Android back through before opening and after dismissal', () => {
  const press = installFakeBackHandler();
  render(foot);
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
  openMenu();
  act(press);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(2);
});

it('B3 passes Android back through with more alone', () => {
  const press = installFakeBackHandler();
  const more = { label: 'Order details', onPress: vi.fn() };
  render(<CartFoot total={total} onCheckout={vi.fn()} more={more} />);
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  expect(more.onPress).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
});

it('B4 closes the dialog on Android back and the menu on the next back', async () => {
  const press = installFakeBackHandler();
  openDialogAboveMenu();
  act(press);
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(screen.getByTestId('cart-foot-menu')).toBeTruthy();
  act(press);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
});

it('B5 closes on web Escape and returns focus to the ⋮', () => {
  render(foot);
  const trigger = openMenu();
  const item = screen.getByRole('menuitem');
  expect(document.activeElement).toBe(item);
  fireEvent.keyDown(item, { key: 'Escape' });
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('B6 closes only the dialog on web Escape', async () => {
  openDialogAboveMenu();
  fireEvent.keyDown(screen.getByTestId('dialog-button'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(screen.getByTestId('cart-foot-menu')).toBeTruthy();
});

it('B7 closes on an outside press and lets the sibling button receive it', () => {
  const onPress = vi.fn();
  render(<>{foot}<Pressable accessibilityRole="button" testID="sibling" onPress={onPress} /></>);
  openMenu();
  const sibling = screen.getByTestId('sibling');
  fireEvent.pointerDown(sibling, { pointerType: 'touch' });
  act(() => sibling.focus());
  fireEvent.click(sibling, { detail: 1 });
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
  expect(document.activeElement).toBe(sibling);
});

it('B8 leaves the menu open until the ⋮ click closes it once', () => {
  render(foot);
  const trigger = openMenu();
  fireEvent.pointerDown(trigger);
  expect(screen.getByTestId('cart-foot-menu')).toBeTruthy();
  fireEvent.click(trigger);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
});

it('B9 closes the enclosing dialog and menu with one overlay press', async () => {
  render(
    <>
      <Dialog.Root defaultOpen>
        <Dialog.Portal>
          <Dialog.Overlay testID="overlay" />
          <Dialog.Content testID="layer-dialog">{foot}</Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <PortalHost />
    </>
  );
  openMenu();
  const overlay = screen.getByTestId('overlay');
  fireEvent.pointerDown(overlay);
  fireEvent.click(overlay);
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
});

it('B10 runs the pressed item once and closes the menu', () => {
  const onPress = vi.fn();
  render(<CartFoot total={total} onCheckout={vi.fn()} actions={[{ label: 'Void', onPress }]} />);
  openMenu();
  const item = screen.getByRole('menuitem');
  fireEvent.pointerDown(item);
  fireEvent.click(item);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('cart-foot-menu')).toBeNull();
});
