import * as React from 'react';
import { TextInput } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu as ContextMenuPrimitive, PortalHost } from '@tallyui/primitives';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger,
  ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger,
} from '../ui/context-menu';
import { Text } from '../ui/text';
import { findFiber } from './fiber';

afterEach(cleanup);

describe('ContextMenuContent keyboard (CONTEXT-MENU-KEYS)', () => {
  const fixture = (open: boolean, onOpenChange?: (open: boolean) => void) => (
    <>
      <button>Outside</button>
      <button>Other</button>
      <ContextMenu open={open} onOpenChange={onOpenChange}>
        <ContextMenuContent>
          <ContextMenuItem><Text>First</Text></ContextMenuItem>
          <ContextMenuItem disabled><Text>Second</Text></ContextMenuItem>
          <ContextMenuItem><Text>Third</Text></ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <PortalHost />
    </>
  );

  it('CK1 opening moves the focus to the menu itself', () => {
    const { rerender } = render(fixture(false));
    screen.getByText('Outside').focus();
    rerender(fixture(true));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
  });

  it('CK2 ArrowDown, ArrowUp, Home and End walk the enabled items without wrapping', () => {
    render(fixture(true));
    const content = screen.getByRole('menu');
    const [first, , third] = screen.getAllByRole('menuitem');
    for (const [key, target] of [
      ['ArrowDown', first], ['ArrowDown', third], ['ArrowDown', third],
      ['ArrowUp', first], ['ArrowUp', first], ['End', third], ['Home', first],
    ] as const) {
      expect(fireEvent.keyDown(content, { key })).toBe(false);
      expect(document.activeElement).toBe(target);
    }
  });

  it('CK3 ArrowUp from the menu itself focuses the last item', () => {
    render(fixture(true));
    expect(fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' })).toBe(false);
    expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[2]);
  });

  it('CK4 closing returns the focus to the element focused before the menu opened', () => {
    const { rerender } = render(fixture(false));
    const outside = screen.getByText('Outside');
    outside.focus();
    rerender(fixture(true, (open) => rerender(fixture(open))));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('CK5 closing leaves the focus alone when the user moved it out', () => {
    const { rerender } = render(fixture(false));
    screen.getByText('Outside').focus();
    rerender(fixture(true));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
    const other = screen.getByText('Other');
    other.focus();
    rerender(fixture(false));
    expect(document.activeElement).toBe(other);
  });

  const nested = (onContextMenu?: () => void) => (
    <>
      <ContextMenu open>
        <ContextMenuContent {...{ onContextMenu }}>
          <ContextMenuItem><Text>Cut</Text></ContextMenuItem>
          <ContextMenuItem><Text>Copy</Text></ContextMenuItem>
          <ContextMenuSub open>
            <ContextMenuSubTrigger><Text>Share</Text></ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem><Text>Email</Text></ContextMenuItem>
              <ContextMenuItem><Text>Slack</Text></ContextMenuItem>
              <ContextMenuItem><Text>Link</Text></ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
      <PortalHost />
    </>
  );

  it('CK7 arrows, Home and End stay in the submenu without wrapping', () => {
    render(nested());
    const [, , , email, slack, link] = screen.getAllByRole('menuitem');
    act(() => email.focus());
    for (const [key, target] of [
      ['ArrowDown', slack], ['ArrowDown', link], ['ArrowDown', link],
      ['Home', email], ['End', link], ['ArrowUp', slack],
    ] as const) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(document.activeElement).toBe(target);
    }
  });

  it('CK8 walking the root menu skips the open submenu items', () => {
    render(nested());
    const [cut, copy, share] = screen.getAllByRole('menuitem');
    act(() => copy.focus());
    for (const [key, target] of [
      ['ArrowDown', share], ['ArrowDown', share], ['End', share], ['Home', cut],
    ] as const) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(document.activeElement).toBe(target);
    }
  });

  it('CK9 menu content calls the consumer and prevents the browser context menu', () => {
    const onContextMenu = vi.fn();
    render(nested(onContextMenu));
    expect(fireEvent.contextMenu(screen.getAllByRole('menu')[0])).toBe(false);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });
});

const item = (name: string) => screen.getByRole('menuitem', { name });

function subMenu({
  disabledFirst, disabledTrigger, triggerKeyDown, contentKeyDown, nested, ...sub
}: React.ComponentProps<typeof ContextMenuSub> & {
  disabledFirst?: boolean;
  disabledTrigger?: boolean;
  triggerKeyDown?: React.KeyboardEventHandler;
  contentKeyDown?: React.KeyboardEventHandler;
  nested?: boolean;
} = {}, rootOpen = true, onRootOpenChange?: (open: boolean) => void) {
  return (
    <>
      <button>Outside</button>
      <button>Other</button>
      <ContextMenu open={rootOpen} onOpenChange={onRootOpenChange}>
        <ContextMenuContent>
          <ContextMenuItem><Text>Cut</Text></ContextMenuItem>
          <ContextMenuItem><Text>Copy</Text></ContextMenuItem>
          <ContextMenuSub {...sub}>
            <ContextMenuSubTrigger disabled={disabledTrigger} onKeyDown={triggerKeyDown}>
              <Text>Share</Text>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent {...{ onKeyDown: contentKeyDown }}>
              <ContextMenuItem disabled={disabledFirst}><Text>Email</Text></ContextMenuItem>
              <ContextMenuItem><Text>Slack</Text></ContextMenuItem>
              {nested && (
                <ContextMenuSub>
                  <ContextMenuSubTrigger><Text>More</Text></ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    <ContextMenuItem><Text>Print</Text></ContextMenuItem>
                    <ContextMenuItem><Text>Save</Text></ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuSub>
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
      <PortalHost />
    </>
  );
}

function fixture(options?: Parameters<typeof subMenu>[0]) {
  render(subMenu(options));
  const share = item('Share');
  act(() => share.focus());
  return share;
}

describe('ContextMenuSub arrow keys (CONTEXT-MENU-KEYS)', () => {
  it('CA1 ArrowRight opens the sub menu and focuses its first item', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(false);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(item('Email'));
  });

  it('CA2 ArrowLeft closes the sub menu and returns focus to Share', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ onOpenChange });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const slack = item('Slack');
    act(() => slack.focus());
    expect(fireEvent.keyDown(slack, { key: 'ArrowLeft' })).toBe(false);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText('Email')).toBeNull();
    expect(screen.queryByText('Slack')).toBeNull();
    expect(document.activeElement).toBe(share);
    expect(share.getAttribute('aria-expanded')).toBe('false');
  });

  it('CA3 ArrowRight focuses the first item of an already open controlled sub menu', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ open: true, onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(false);
    expect(document.activeElement).toBe(item('Email'));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('CA4 leaves ordinary items and ArrowLeft in the root menu alone', () => {
    const share = fixture();
    const copy = item('Copy');
    act(() => copy.focus());
    expect(fireEvent.keyDown(copy, { key: 'ArrowRight' })).toBe(true);
    expect(document.activeElement).toBe(copy);
    const cut = item('Cut');
    act(() => cut.focus());
    expect(fireEvent.keyDown(cut, { key: 'ArrowLeft' })).toBe(true);
    expect(document.activeElement).toBe(cut);
    act(() => share.focus());
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const email = item('Email');
    expect(fireEvent.keyDown(email, { key: 'ArrowRight' })).toBe(true);
    expect(document.activeElement).toBe(email);
  });

  it('CA5 ArrowRight skips a disabled first item', () => {
    const share = fixture({ disabledFirst: true });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('Slack'));
  });

  it('CA6 a disabled trigger ignores ArrowRight', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ disabledTrigger: true, onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('CA7 calls the trigger handler once and respects preventDefault', () => {
    const triggerKeyDown = vi.fn((event: React.KeyboardEvent) => event.preventDefault());
    const share = fixture({ triggerKeyDown });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(triggerKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('CA7 calls the content handler once and still closes on ArrowLeft', () => {
    const contentKeyDown = vi.fn();
    fixture({ defaultOpen: true, contentKeyDown });
    const slack = item('Slack');
    act(() => slack.focus());
    fireEvent.keyDown(slack, { key: 'ArrowLeft' });
    expect(contentKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Slack')).toBeNull();
  });

  it('CA8 Space opens the sub menu and leaves focus on Share', () => {
    const share = fixture();
    fireEvent.keyDown(share, { key: ' ' });
    expect(item('Email')).toBeTruthy();
    expect(document.activeElement).toBe(share);
  });

  it('CA-HL an open sub menu\'s trigger rests on bg-muted and keeps its focus wash', () => {
    const share = fixture();
    const classes = () => String(findFiber(share, (f) => f.type === ContextMenuPrimitive.SubTrigger)?.memoizedProps?.className)
      .split(/\s+/);
    expect(classes()).toContain('web:focus:bg-accent');
    expect(classes()).not.toContain('bg-muted');
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('Email'));
    expect(classes()).toContain('bg-muted');
    expect(classes()).toContain('web:focus:bg-accent');
    fireEvent.keyDown(item('Email'), { key: 'ArrowLeft' });
    expect(screen.queryByText('Email')).toBeNull();
    expect(classes()).not.toContain('bg-muted');
  });

  it('CA9 ArrowLeft closes only the innermost sub menu', () => {
    const share = fixture({ nested: true });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const more = item('More');
    act(() => more.focus());
    fireEvent.keyDown(more, { key: 'ArrowRight' });
    const print = item('Print');
    expect(document.activeElement).toBe(print);
    expect(fireEvent.keyDown(print, { key: 'ArrowLeft' })).toBe(false);
    expect(screen.queryByText('Print')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(item('Email')).toBeTruthy();
    expect(item('Slack')).toBeTruthy();
    expect(share.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('ContextMenuSub Escape focus (CONTEXT-MENU-KEYS)', () => {
  it('CA12 Escape closes only the sub menu and focuses Share', () => {
    const share = fixture();
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const email = item('Email');
    fireEvent.keyDown(email, { key: 'Escape' });
    expect(screen.queryByText('Email')).toBeNull();
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(item('Cut')).toBeTruthy();
    expect(document.activeElement).toBe(share);
  });

  it('CA13 Escape on Print closes only the inner sub menu and focuses More', () => {
    const share = fixture({ nested: true });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const more = item('More');
    act(() => more.focus());
    fireEvent.keyDown(more, { key: 'ArrowRight' });
    const print = item('Print');
    expect(document.activeElement).toBe(print);
    fireEvent.keyDown(print, { key: 'Escape' });
    expect(screen.queryByText('Print')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(item('Email')).toBeTruthy();
  });

  it('CA14 Escape returns focus to Share and a second Escape returns it to Outside', () => {
    const { rerender } = render(subMenu({}, false));
    const outside = screen.getByText('Outside');
    outside.focus();
    rerender(subMenu({}, true, (open) => rerender(subMenu({}, open))));
    const share = item('Share');
    act(() => share.focus());
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    fireEvent.keyDown(item('Email'), { key: 'Escape' });
    expect(document.activeElement).toBe(share);
    fireEvent.keyDown(share, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('CA15 closing the root while Email has focus returns focus to Outside', () => {
    const { rerender } = render(subMenu({}, false));
    const outside = screen.getByText('Outside');
    outside.focus();
    rerender(subMenu());
    const share = item('Share');
    act(() => share.focus());
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('Email'));
    rerender(subMenu({}, false));
    expect(document.activeElement).toBe(outside);
  });

  it('CA16 closing the sub menu leaves focus on Other when the user moved it there', () => {
    const { rerender } = render(subMenu({ open: true }));
    const other = screen.getByText('Other');
    other.focus();
    rerender(subMenu({ open: false }));
    expect(document.activeElement).toBe(other);
  });
});

describe('ContextMenuTrigger keyboard open (CONTEXT-MENU-KEYBOARD-OPEN-NARROW)', () => {
  type TriggerProps = React.ComponentProps<typeof ContextMenuTrigger>;
  const keyFixture = (props: Partial<TriggerProps> = {}, children = <Text>Row</Text>) => (
    <>
      <ContextMenu>
        <ContextMenuTrigger testID="t" {...props}>{children}</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem><Text>Edit</Text></ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <PortalHost />
    </>
  );

  it('KO1 Shift+F10 opens the menu and prevents the default', () => {
    render(keyFixture());
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('KO2 the Menu key opens the menu', () => {
    render(keyFixture());
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: 'ContextMenu' })).toBe(false);
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('KO3 plain F10 and Shift+Enter leave the menu closed', () => {
    render(keyFixture());
    const trigger = screen.getByTestId('t');
    expect(fireEvent.keyDown(trigger, { key: 'F10' })).toBe(true);
    expect(fireEvent.keyDown(trigger, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('KO4 a disabled trigger stays closed on Shift+F10', () => {
    render(keyFixture({ disabled: true }));
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'F10', shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('KO5 calls the caller onKeyDown and respects its preventDefault', () => {
    const onKeyDown = vi.fn((event: React.KeyboardEvent) => event.preventDefault());
    render(keyFixture({ onKeyDown }));
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'F10', shiftKey: true });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0][0].key).toBe('F10');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('KO5b a caller onKeyDown that does not preventDefault still lets Shift+F10 open the menu', () => {
    const onKeyDown = vi.fn();
    render(keyFixture({ onKeyDown }));
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: 'F10', shiftKey: true })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0][0].key).toBe('F10');
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  // react-native-web's TextInput stops keydown from bubbling, so the trigger never sees keys typed in a field inside it. This pins that a field keeps the browser's own menu.
  it('KO7 Shift+F10 from a text input inside the trigger leaves the browser its own menu (editable targets are skipped)', () => {
    render(keyFixture({}, <TextInput testID="field" />));
    const field = screen.getByTestId('field');
    expect(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement).toBe(true);
    expect(fireEvent.keyDown(field, { key: 'F10', shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('KO6 an object ref and a function ref each receive the node with open()', () => {
    const objectRef = React.createRef<React.ComponentRef<typeof ContextMenuTrigger>>();
    render(keyFixture({ ref: objectRef }));
    expect(typeof (objectRef.current as { open?: unknown } | null)?.open).toBe('function');
    cleanup();
    let node: unknown = null;
    render(keyFixture({ ref: (value: unknown) => { node = value; } }));
    expect(typeof (node as { open?: unknown } | null)?.open).toBe('function');
  });
});
