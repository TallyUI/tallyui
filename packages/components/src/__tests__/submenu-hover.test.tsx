import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem,
  ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger,
} from '../ui/context-menu';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '../ui/dropdown-menu';
import { Text } from '../ui/text';

beforeEach(() => { vi.useFakeTimers(); });
// A phone opens these menus as a bottom sheet (phone-sheet.test.tsx); this file is about the anchored panel.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each([
  {
    name: 'DropdownMenu', Menu: DropdownMenu, Content: DropdownMenuContent, Item: DropdownMenuItem,
    Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent,
  },
  {
    name: 'ContextMenu', Menu: ContextMenu, Content: ContextMenuContent, Item: ContextMenuItem,
    Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent,
  },
])('$name sub menu hover', ({ Menu, Content, Item, Sub, SubTrigger, SubContent }) => {
  const item = (name: string) => screen.getByRole('menuitem', { name });

  function fixture({ disabled = false, nested = false, controlled = false } = {}) {
    const onOpenChange = vi.fn();
    function Fixture() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <Menu open>
            <Content>
              <Item><Text>Cut</Text></Item>
              <Item><Text>Copy</Text></Item>
              <Sub open={controlled ? open : undefined} onOpenChange={(next) => {
                onOpenChange(next);
                if (controlled) setOpen(next);
              }}>
                <SubTrigger disabled={disabled}><Text>Share</Text></SubTrigger>
                <SubContent>
                  <Item><Text>Email</Text></Item>
                  <Item><Text>Slack</Text></Item>
                  {nested && (
                    <Sub>
                      <SubTrigger><Text>More</Text></SubTrigger>
                      <SubContent>
                        <Item><Text>Print</Text></Item>
                      </SubContent>
                    </Sub>
                  )}
                </SubContent>
              </Sub>
            </Content>
          </Menu>
          <PortalHost />
        </>
      );
    }
    const { unmount } = render(<Fixture />);
    return { share: item('Share'), onOpenChange, unmount };
  }

  const move = (target: HTMLElement, pointerType = 'mouse') => act(() => {
    fireEvent.pointerMove(target, { pointerType });
  });
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const press = (target: HTMLElement) => act(() => {
    fireEvent.pointerDown(target, { pointerType: 'mouse' });
    fireEvent.click(target);
  });

  it('H1 opens at 100 ms without moving focus', () => {
    const { share } = fixture();
    const focused = document.activeElement;
    move(share);
    advance(99);
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
    advance(1);
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(item('Email')).toBeTruthy();
    expect(document.activeElement).toBe(focused);
  });

  it('H2 cancels the timer when the mouse leaves', () => {
    const { share } = fixture();
    move(share);
    advance(50);
    act(() => { fireEvent.pointerLeave(share, { pointerType: 'mouse' }); });
    advance(200);
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('H3 ignores touch and pen movement', () => {
    const { share } = fixture();
    move(share, 'touch');
    move(share, 'pen');
    advance(200);
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('H4 leaves a disabled trigger closed', () => {
    const { share } = fixture({ disabled: true });
    move(share);
    advance(200);
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('H5 stays open over a sub item and closes over a sibling', () => {
    const { share } = fixture();
    move(share);
    advance(100);
    move(item('Email'));
    expect(share.getAttribute('aria-expanded')).toBe('true');
    move(item('Cut'));
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('H6 a mouse press on an open trigger never requests a close', () => {
    const { share, onOpenChange } = fixture({ controlled: true });
    move(share);
    advance(100);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(item('Email')).toBeTruthy();
    press(share);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(item('Email')).toBeTruthy();
  });

  it('H7 clicks without pointerdown still toggle', () => {
    const { share } = fixture();
    act(() => { fireEvent.click(share); });
    expect(item('Email')).toBeTruthy();
    act(() => { fireEvent.click(share); });
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('H8 Escape closes the sub menu after a mouse press', () => {
    const { share, onOpenChange } = fixture({ controlled: true });
    move(share);
    advance(100);
    expect(item('Email')).toBeTruthy();
    press(share);
    act(() => { fireEvent.keyDown(item('Email'), { key: 'Escape' }); });
    expect(share.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Email')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(item('Cut')).toBeTruthy();
  });

  it('H9 hovering a nested trigger opens it and keeps its parent open', () => {
    const { share } = fixture({ nested: true });
    move(share);
    advance(100);
    const more = item('More');
    move(more);
    advance(100);
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(item('Print')).toBeTruthy();
  });

  it('H10 unmount cancels a pending open', () => {
    const { share, onOpenChange, unmount } = fixture({ controlled: true });
    move(share);
    unmount();
    advance(200);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('H11 a right or middle press on an open trigger leaves Escape working', () => {
    const { share } = fixture({ controlled: true });
    for (const button of [2, 1]) {
      move(share);
      advance(100);
      act(() => { fireEvent.pointerDown(share, { pointerType: 'mouse', button }); });
      act(() => { fireEvent.keyDown(item('Email'), { key: 'Escape' }); });
      expect(share.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByText('Email')).toBeNull();
    }
  });

  it('H12 touch and pen movement over a sibling leaves the sub open', () => {
    const { share } = fixture();
    move(share);
    advance(100);
    move(item('Cut'), 'touch');
    move(item('Cut'), 'pen');
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(item('Email')).toBeTruthy();
  });
});
