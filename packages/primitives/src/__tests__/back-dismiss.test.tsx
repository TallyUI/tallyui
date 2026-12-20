import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AlertDialog from '../alert-dialog';
import * as Combobox from '../combobox';
import * as ContextMenu from '../context-menu';
import * as Dialog from '../dialog';
import * as DropdownMenu from '../dropdown-menu';
import * as Popover from '../popover';
import { PortalHost } from '../portal';
import * as Select from '../select';
import { installFakeBackHandler } from './fake-back-handler';

describe('hardware back dismissal', () => {
  const platform = Platform as { OS: string };
  const originalOS = platform.OS;
  let back: ReturnType<typeof installFakeBackHandler>;

  beforeEach(() => {
    platform.OS = 'android';
    back = installFakeBackHandler();
  });

  afterEach(() => {
    back.restore();
    platform.OS = originalOS;
  });

  it('BD1: the fake tries newest first and exits only if all listeners decline', () => {
    render(<PortalHost />);
    const calls: string[] = [];
    BackHandler.addEventListener('hardwareBackPress', () => {
      calls.push('first');
      return false;
    });
    let consume = true;
    BackHandler.addEventListener('hardwareBackPress', () => {
      calls.push('middle');
      return consume;
    });
    BackHandler.addEventListener('hardwareBackPress', () => {
      calls.push('last');
      return false;
    });

    act(back.press);
    expect(calls).toEqual(['last', 'middle']);
    expect(back.exits()).toBe(0);
    consume = false;
    calls.length = 0;
    act(back.press);
    expect(calls).toEqual(['last', 'middle', 'first']);
    expect(back.exits()).toBe(1);
  });

  it('BD2: closing a Dialog leaves the next press to the system', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog" />
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    expect(screen.getByTestId('dialog')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('dialog')).toBeNull();
    expect(back.exits()).toBe(0);
    expect(back.count()).toBe(0);
    act(back.press);
    expect(back.exits()).toBe(1);
  });

  it('BD3: a Dialog can prevent Escape and still consume back', () => {
    const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog" onEscapeKeyDown={onEscapeKeyDown} />
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    act(back.press);
    expect(onEscapeKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    expect(screen.getByTestId('dialog')).toBeTruthy();
    expect(back.exits()).toBe(0);
  });

  it('BD4: back closes the AlertDialog, then its Dialog, then exits', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog">
              <AlertDialog.Root defaultOpen>
                <AlertDialog.Portal>
                  <AlertDialog.Content testID="alert" />
                </AlertDialog.Portal>
              </AlertDialog.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    expect(screen.getByTestId('alert')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('alert')).toBeNull();
    expect(screen.getByTestId('dialog')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('dialog')).toBeNull();
    expect(back.exits()).toBe(0);
    act(back.press);
    expect(back.exits()).toBe(1);
  });

  it('BD5: back closes a Select opened inside a Dialog first', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog">
              <Select.Root>
                <Select.Trigger testID="trigger">
                  <Select.Value placeholder="Pick a fruit" />
                </Select.Trigger>
                <Select.Portal>
                  <Select.Content testID="select">
                    <Select.Item value="apple" label="Apple">
                      <Select.ItemText />
                    </Select.Item>
                  </Select.Content>
                </Select.Portal>
              </Select.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('select')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('select')).toBeNull();
    expect(screen.getByTestId('dialog')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('dialog')).toBeNull();
    expect(back.exits()).toBe(0);
  });

  it('BD6: a DropdownMenu Sub closes first even when it subscribes before its parent', () => {
    render(
      <>
        <PortalHost />
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Portal>
            <DropdownMenu.Content testID="menu">
              <DropdownMenu.Sub defaultOpen>
                <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
                <DropdownMenu.SubContent testID="sub">
                  <DropdownMenu.Item>Nested</DropdownMenu.Item>
                </DropdownMenu.SubContent>
              </DropdownMenu.Sub>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </>
    );
    expect(screen.getByTestId('sub')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('sub')).toBeNull();
    expect(screen.getByTestId('menu')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('menu')).toBeNull();
    expect(back.exits()).toBe(0);
  });

  it.each([
    { name: 'Popover', Overlay: Popover },
    { name: 'Combobox', Overlay: Combobox },
    { name: 'ContextMenu', Overlay: ContextMenu },
  ])('BD7: one press closes an open $name', ({ Overlay }) => {
    render(
      <>
        <PortalHost />
        <Overlay.Root defaultOpen>
          <Overlay.Portal>
            <Overlay.Content testID="content" />
          </Overlay.Portal>
        </Overlay.Root>
      </>
    );
    expect(screen.getByTestId('content')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('content')).toBeNull();
    expect(back.exits()).toBe(0);
  });

  it.each([
    { name: 'Popover', Overlay: Popover },
    { name: 'AlertDialog', Overlay: AlertDialog },
  ])('BD8: preventDefault keeps the $name open and consumes back', ({ Overlay }) => {
    render(
      <>
        <PortalHost />
        <Overlay.Root defaultOpen>
          <Overlay.Portal>
            <Overlay.Content testID="content" onEscapeKeyDown={(event) => event.preventDefault()} />
          </Overlay.Portal>
        </Overlay.Root>
      </>
    );
    act(back.press);
    expect(screen.getByTestId('content')).toBeTruthy();
    expect(back.exits()).toBe(0);
  });

  it('BD9: an earlier app listener only receives back after the Dialog closes', () => {
    function App() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <PortalHost />
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Portal>
              <Dialog.Content testID="dialog" />
            </Dialog.Portal>
          </Dialog.Root>
        </>
      );
    }
    render(<App />);
    const listener = vi.fn(() => true);
    BackHandler.addEventListener('hardwareBackPress', listener);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByTestId('dialog')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('dialog')).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    act(back.press);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('BD10: unmounting removes the open Dialog and Popover subscriptions', () => {
    const { unmount } = render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content />
          </Dialog.Portal>
        </Dialog.Root>
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content />
          </Popover.Portal>
        </Popover.Root>
      </>
    );
    expect(back.count()).toBe(2);
    unmount();
    expect(back.count()).toBe(0);
  });

  it('BD11: a closed force-mounted Dialog leaves back to the system', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root open={false}>
          <Dialog.Portal forceMount>
            <Dialog.Content forceMount testID="dialog" />
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    expect(screen.getByTestId('dialog')).toBeTruthy();
    expect(back.count()).toBe(0);
    act(back.press);
    expect(back.exits()).toBe(1);
  });

  it.each(['web', 'ios'])('BD12: Dialog, Popover and Select never subscribe on %s', (os) => {
    platform.OS = os;
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog" />
          </Dialog.Portal>
        </Dialog.Root>
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content testID="popover" />
          </Popover.Portal>
        </Popover.Root>
        <Select.Root defaultOpen>
          <Select.Portal>
            <Select.Content testID="select" />
          </Select.Portal>
        </Select.Root>
      </>
    );
    expect(screen.getByTestId('dialog')).toBeTruthy();
    expect(screen.getByTestId('popover')).toBeTruthy();
    expect(screen.getByTestId('select')).toBeTruthy();
    expect(BackHandler.addEventListener).not.toHaveBeenCalled();
  });

  it('BD13: an inline Select list (forceMount + disablePositioningStyle) is not a back layer', () => {
    const list = <Select.Content forceMount disablePositioningStyle testID="inline-list" />;
    const dialog = (showList: boolean) => (
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog">
              <Select.Root defaultOpen>{showList && list}</Select.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    const { rerender } = render(dialog(false));
    expect(screen.getByTestId('dialog')).toBeTruthy();
    rerender(dialog(true));
    expect(screen.getByTestId('inline-list')).toBeTruthy();
    act(back.press);
    expect(screen.queryByTestId('dialog')).toBeNull();

    rerender(
      <>
        <PortalHost />
        <Select.Root defaultOpen>{list}</Select.Root>
      </>
    );
    expect(screen.getByTestId('inline-list')).toBeTruthy();
    expect(back.count()).toBe(0);
    act(back.press);
    expect(back.exits()).toBe(1);
  });
});
