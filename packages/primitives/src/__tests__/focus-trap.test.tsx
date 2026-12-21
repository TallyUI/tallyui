import { fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { Platform, Pressable } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as AlertDialog from '../alert-dialog';
import * as Dialog from '../dialog';
import { PortalHost } from '../portal';
import * as Select from '../select';
import * as Tooltip from '../tooltip';

function openDialog(children?: ReactNode, Modal: typeof Dialog | typeof AlertDialog = Dialog) {
  render(
    <>
      <button data-testid="outside">Outside</button>
      <Modal.Root>
        <Modal.Trigger testID="trigger">Open</Modal.Trigger>
        <Modal.Portal>
          <Modal.Content testID="panel">
            <Pressable testID="first" />
            <Pressable testID="middle" />
            {children}
            <Pressable testID="last" />
          </Modal.Content>
        </Modal.Portal>
      </Modal.Root>
      <PortalHost />
    </>
  );
  const trigger = screen.getByTestId('trigger');
  trigger.focus();
  fireEvent.click(trigger);
  return {
    trigger,
    first: screen.getByTestId('first'),
    last: screen.getByTestId('last'),
    outside: screen.getByTestId('outside'),
  };
}

const innerDialog = (
  <Dialog.Root>
    <Dialog.Trigger testID="inner-trigger">Open inner</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Content>
        <Pressable testID="inner-first" />
        <Pressable testID="inner-last" />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

describe('dialog focus trap', () => {
  const platform = Platform as { OS: string };
  const originalOS = platform.OS;

  afterEach(() => {
    platform.OS = originalOS;
    vi.restoreAllMocks();
  });

  for (const [name, Modal] of [
    ['FT1: Dialog', Dialog],
    ['FT2: AlertDialog', AlertDialog],
  ] as const) {
    it(`${name} wraps Tab and Shift+Tab at the panel edges`, () => {
      const { first, last } = openDialog(undefined, Modal);
      last.focus();
      expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe(first);
      expect(fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe(last);
    });
  }

  it('FT3: Tab enters from outside at the first item and Shift+Tab at the last', () => {
    const { first, last, outside } = openDialog();
    outside.focus();
    expect(fireEvent.keyDown(outside, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);
    outside.focus();
    expect(fireEvent.keyDown(outside, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
  });

  it('FT-T1: an open Tooltip above the dialog does not stop Tab entering from outside', () => {
    const { first, outside } = openDialog(
      <Tooltip.Root delayDuration={0}>
        <Tooltip.Trigger testID="tip-trigger" />
        <Tooltip.Portal>
          <Tooltip.Content testID="tooltip">tip</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    );
    fireEvent.pointerEnter(screen.getByTestId('tip-trigger'));
    expect(screen.getByTestId('tooltip')).toBeTruthy();
    outside.focus();
    expect(fireEvent.keyDown(outside, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);
  });

  it('FT4: leaves Tab on a middle item to the browser', () => {
    openDialog();
    const middle = screen.getByTestId('middle');
    middle.focus();
    expect(fireEvent.keyDown(middle, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(middle);
  });

  it('FT5: only the inner dialog traps Tab, even from the outer dialog', () => {
    const { last } = openDialog(innerDialog);
    fireEvent.click(screen.getByTestId('inner-trigger'));
    const innerFirst = screen.getByTestId('inner-first');
    const innerLast = screen.getByTestId('inner-last');
    innerLast.focus();
    expect(fireEvent.keyDown(innerLast, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(innerFirst);
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(innerFirst);
  });

  it('FT6: leaves Tab to a portalled Select above the dialog', () => {
    openDialog(
      <Select.Root>
        <Select.Trigger testID="select-trigger">Open Select</Select.Trigger>
        <Select.Portal>
          <Select.Content testID="select-content">
            <Pressable testID="select-item" />
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    );
    fireEvent.click(screen.getByTestId('select-trigger'));
    const item = screen.getByTestId('select-item');
    expect(screen.getByTestId('panel').contains(item)).toBe(false);
    item.focus();
    expect(fireEvent.keyDown(item, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(item);
  });

  it('FT7: closing returns focus to the trigger', () => {
    const { first, trigger } = openDialog();
    first.focus();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('FT8: closing preserves focus that already moved elsewhere', () => {
    const { first, outside } = openDialog();
    first.focus();
    outside.focus();
    fireEvent.keyDown(outside, { key: 'Escape' });
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('FT9: closing the inner dialog returns focus to its trigger in the outer dialog', () => {
    openDialog(innerDialog);
    const trigger = screen.getByTestId('inner-trigger');
    trigger.focus();
    fireEvent.click(trigger);
    const first = screen.getByTestId('inner-first');
    first.focus();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.queryByTestId('inner-first')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('FT10: a closed force-mounted dialog leaves outside Tab alone', () => {
    render(
      <>
        <button data-testid="outside">Outside</button>
        <Dialog.Root open={false}>
          <Dialog.Portal forceMount>
            <Dialog.Content forceMount>
              <Pressable testID="first" />
              <Pressable testID="last" />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <PortalHost />
      </>
    );
    expect(screen.getByTestId('first')).toBeTruthy();
    const outside = screen.getByTestId('outside');
    outside.focus();
    expect(fireEvent.keyDown(outside, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(outside);
  });

  it.each(['ios', 'android'])('FT11: skips the Tab listener on %s', (os) => {
    platform.OS = os;
    const listen = vi.spyOn(document, 'addEventListener');
    const { last } = openDialog();
    expect(listen).not.toHaveBeenCalledWith('keydown', expect.any(Function), true);
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('FT12: Escape returns focus to the trigger after an input autofocuses', () => {
    const { trigger } = openDialog(<input data-testid="field" autoFocus />);
    const field = screen.getByTestId('field');
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('FT13: replacing dialog A with B returns focus to A’s trigger when B closes', () => {
    function Dialogs() {
      const [openA, setOpenA] = useState(false);
      const [openB, setOpenB] = useState(false);
      return (
        <>
          <Dialog.Root open={openA} onOpenChange={setOpenA}>
            <Dialog.Trigger testID="trigger">Open A</Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Content>
                <Pressable
                  testID="open-b"
                  onPress={() => {
                    setOpenA(false);
                    setOpenB(true);
                  }}
                />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <Dialog.Root open={openB} onOpenChange={setOpenB}>
            <Dialog.Portal>
              <Dialog.Content>
                <Pressable testID="inside-b" />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <PortalHost />
        </>
      );
    }

    render(<Dialogs />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    fireEvent.click(trigger);
    const openB = screen.getByTestId('open-b');
    openB.focus();
    expect(document.activeElement).toBe(openB);
    fireEvent.click(openB);
    expect(screen.queryByTestId('open-b')).toBeNull();
    const insideB = screen.getByTestId('inside-b');
    insideB.focus();
    fireEvent.keyDown(insideB, { key: 'Escape' });
    expect(screen.queryByTestId('inside-b')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
