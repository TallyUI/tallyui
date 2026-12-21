import { PortalHost } from '@tallyui/primitives';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Animated, BackHandler, Platform, Pressable, Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { NavDrawer } from '../shell/nav-drawer';
import type { ShellNavItem } from '../shell/nav-item';
import { Dialog, DialogContent } from '../ui/dialog';

const platform = Platform as { OS: string };
const originalOS = platform.OS;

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

const items: ShellNavItem[] = [
  { id: 'pos', label: 'POS', icon: <Text>p</Text> },
  { id: 'orders', label: 'Orders', icon: <Text>o</Text>, badge: 3 },
  { id: 'settings', label: 'Settings', icon: <Text>s</Text>, group: 'bottom' },
];

function renderDrawer(initialOpen = true) {
  const onDrawerChange = vi.fn<(open: boolean) => void>();
  const onDialogChange = vi.fn<(open: boolean) => void>();

  function Harness() {
    const [drawerOpen, setDrawerOpen] = useState(initialOpen);
    const [dialogOpen, setDialogOpen] = useState(false);
    onDrawerChange.mockImplementation(setDrawerOpen);
    onDialogChange.mockImplementation(setDialogOpen);
    return (
      <>
        <Pressable testID="open-drawer" accessibilityLabel="Open drawer" onPress={() => setDrawerOpen(true)} />
        <NavDrawer
          open={drawerOpen}
          onOpenChange={onDrawerChange}
          items={items}
          onNavigate={vi.fn()}
          footer={
            <Dialog open={dialogOpen} onOpenChange={onDialogChange}>
              <Pressable testID="open-dialog" accessibilityLabel="Open" onPress={() => setDialogOpen(true)} />
              <DialogContent testID="layer-dialog">
                <Pressable testID="dialog-first" accessibilityLabel="First" />
                <Pressable testID="dialog-last" accessibilityLabel="Last" />
              </DialogContent>
            </Dialog>
          }
        />
        <PortalHost />
      </>
    );
  }

  render(<Harness />);
  return { onDrawerChange, onDialogChange };
}

it('consumes Android back and closes the open drawer', async () => {
  const press = installFakeBackHandler();
  const { onDrawerChange } = renderDrawer();
  expect(screen.getByTestId('nav-drawer')).toBeTruthy();
  // React Native Web finishes test animations synchronously. Hold the exit slide for the second back.
  let finish: ((result: { finished: boolean }) => void) | undefined;
  vi.spyOn(Animated, 'timing').mockReturnValueOnce({
    start(callback) { finish = callback; },
    stop() {},
    reset() {},
  });
  act(press);
  expect(onDrawerChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
  expect(screen.getByTestId('nav-drawer')).toBeTruthy();
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
  expect(onDrawerChange).toHaveBeenCalledTimes(1);
  act(() => finish!({ finished: true }));
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
});

it('passes Android back to the system when the drawer is closed', () => {
  const press = installFakeBackHandler();
  const { onDrawerChange } = renderDrawer(false);
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
  expect(onDrawerChange).not.toHaveBeenCalled();
});

it('closes the dialog on Android back and the drawer on the next back', { timeout: 20_000 }, async () => {
  const press = installFakeBackHandler();
  const { onDrawerChange, onDialogChange } = renderDrawer();
  fireEvent.click(screen.getByTestId('open-dialog'));
  expect(screen.getByTestId('layer-dialog')).toBeTruthy();
  act(press);
  expect(onDialogChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(onDrawerChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('nav-drawer-panel')).toBeTruthy();

  act(press);
  expect(onDrawerChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
});

it('hands focus back to the opener after a backdrop press', async () => {
  renderDrawer(false);
  const opener = screen.getByTestId('open-drawer');
  act(() => opener.focus());
  fireEvent.click(opener);
  expect(screen.getByTestId('nav-drawer-panel').contains(document.activeElement)).toBe(true);

  const backdrop = screen.getByTestId('nav-drawer-backdrop');
  act(() => backdrop.focus());
  expect(document.activeElement).toBe(backdrop);
  fireEvent.click(backdrop);
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
  expect(document.activeElement).toBe(opener);
});

it('closes only the dialog on web Escape inside it', { timeout: 20_000 }, async () => {
  const { onDrawerChange, onDialogChange } = renderDrawer();
  fireEvent.click(screen.getByTestId('open-dialog'));
  const first = screen.getByTestId('dialog-first');
  act(() => first.focus());
  fireEvent.keyDown(first, { key: 'Escape' });
  expect(onDialogChange).toHaveBeenCalledExactlyOnceWith(false);
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(onDrawerChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('nav-drawer-panel')).toBeTruthy();
});

it('keeps web Tab inside the dialog above the drawer', { timeout: 20_000 }, async () => {
  renderDrawer();
  fireEvent.click(screen.getByTestId('open-dialog'));
  const dialog = screen.getByTestId('layer-dialog');
  const panel = screen.getByTestId('nav-drawer-panel');
  const first = screen.getByTestId('dialog-first');
  const last = screen.getByTestId('dialog-last');
  await act(async () => first.focus());
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'Tab', bubbles: true, cancelable: true });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(panel.contains(document.activeElement)).toBe(false);

  act(() => last.focus());
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: 'Tab', bubbles: true, cancelable: true });
  expect(document.activeElement).toBe(first);
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(panel.contains(document.activeElement)).toBe(false);
});

it('closes the drawer on web Escape after the dialog closes', { timeout: 20_000 }, async () => {
  const { onDrawerChange } = renderDrawer();
  fireEvent.click(screen.getByTestId('open-dialog'));
  fireEvent.keyDown(screen.getByTestId('dialog-first'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('layer-dialog')).toBeNull());
  expect(onDrawerChange).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onDrawerChange).toHaveBeenCalledExactlyOnceWith(false);
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
});
