import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu as DropdownMenuPrimitive, PortalHost } from '@tallyui/primitives';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '../ui/dropdown-menu';
import { Text } from '../ui/text';
import { findFiber } from './fiber';

// A phone opens these menus as a bottom sheet (phone-sheet.test.tsx); this file is about the anchored panel.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

describe('DropdownMenuSub arrow keys (MENU-SUBMENU-ARROWS)', () => {
  const item = (name: string) => screen.getByRole('menuitem', { name });

  function fixture({
    disabledFirst, disabledTrigger, triggerKeyDown, contentKeyDown, nested, ...sub
  }: React.ComponentProps<typeof DropdownMenuSub> & {
    disabledFirst?: boolean;
    disabledTrigger?: boolean;
    triggerKeyDown?: React.KeyboardEventHandler;
    contentKeyDown?: React.KeyboardEventHandler;
    nested?: boolean;
  } = {}) {
    render(
      <>
        <DropdownMenu open>
          <DropdownMenuContent>
            <DropdownMenuItem><Text>Cut</Text></DropdownMenuItem>
            <DropdownMenuItem><Text>Copy</Text></DropdownMenuItem>
            <DropdownMenuSub {...sub}>
              <DropdownMenuSubTrigger disabled={disabledTrigger} onKeyDown={triggerKeyDown}>
                <Text>Share</Text>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent {...{ onKeyDown: contentKeyDown }}>
                <DropdownMenuItem disabled={disabledFirst}><Text>Email</Text></DropdownMenuItem>
                <DropdownMenuItem><Text>Slack</Text></DropdownMenuItem>
                {nested && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><Text>More</Text></DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem><Text>Print</Text></DropdownMenuItem>
                      <DropdownMenuItem><Text>Save</Text></DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
        <PortalHost />
      </>,
    );
    const share = item('Share');
    share.focus();
    return share;
  }

  it('A1 ArrowRight opens the sub menu and focuses its first item', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(false);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(share.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(item('Email'));
  });

  it('A2 ArrowLeft closes the sub menu and returns focus to Share', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ onOpenChange });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const slack = item('Slack');
    slack.focus();
    expect(fireEvent.keyDown(slack, { key: 'ArrowLeft' })).toBe(false);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText('Email')).toBeNull();
    expect(screen.queryByText('Slack')).toBeNull();
    expect(document.activeElement).toBe(share);
    expect(share.getAttribute('aria-expanded')).toBe('false');
  });

  it('A3 ArrowRight focuses the first item of an already open controlled sub menu', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ open: true, onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(false);
    expect(document.activeElement).toBe(item('Email'));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('A4 leaves ordinary items and ArrowLeft in the root menu alone', () => {
    const share = fixture();
    const copy = item('Copy');
    copy.focus();
    expect(fireEvent.keyDown(copy, { key: 'ArrowRight' })).toBe(true);
    expect(document.activeElement).toBe(copy);
    const cut = item('Cut');
    cut.focus();
    expect(fireEvent.keyDown(cut, { key: 'ArrowLeft' })).toBe(true);
    expect(document.activeElement).toBe(cut);
    share.focus();
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const email = item('Email');
    expect(fireEvent.keyDown(email, { key: 'ArrowRight' })).toBe(true);
    expect(document.activeElement).toBe(email);
  });

  it('A5 ArrowRight skips a disabled first item', () => {
    const share = fixture({ disabledFirst: true });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('Slack'));
  });

  it('A6 a disabled trigger ignores ArrowRight', () => {
    const onOpenChange = vi.fn();
    const share = fixture({ disabledTrigger: true, onOpenChange });
    expect(fireEvent.keyDown(share, { key: 'ArrowRight' })).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('A7 calls the trigger handler once and respects preventDefault', () => {
    const triggerKeyDown = vi.fn((event: React.KeyboardEvent) => event.preventDefault());
    const share = fixture({ triggerKeyDown });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(triggerKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('A7 calls the content handler once and still closes on ArrowLeft', () => {
    const contentKeyDown = vi.fn();
    fixture({ defaultOpen: true, contentKeyDown });
    const slack = item('Slack');
    slack.focus();
    fireEvent.keyDown(slack, { key: 'ArrowLeft' });
    expect(contentKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Slack')).toBeNull();
  });

  it('A8 Space opens the sub menu and leaves focus on Share', () => {
    const share = fixture();
    fireEvent.keyDown(share, { key: ' ' });
    expect(item('Email')).toBeTruthy();
    expect(document.activeElement).toBe(share);
  });

  it('A9 ArrowLeft closes only the innermost sub menu', () => {
    const share = fixture({ nested: true });
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    const more = item('More');
    more.focus();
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

  it('A10 Space after an ArrowRight and ArrowLeft round trip leaves focus on Share', () => {
    const share = fixture();
    fireEvent.keyDown(share, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item('Email'));
    fireEvent.keyDown(item('Email'), { key: 'ArrowLeft' });
    expect(screen.queryByText('Email')).toBeNull();
    expect(document.activeElement).toBe(share);
    fireEvent.keyDown(share, { key: ' ' });
    expect(item('Email')).toBeTruthy();
    expect(document.activeElement).toBe(share);
  });

  it('A-HL an open sub menu\'s trigger rests on bg-muted and keeps its focus wash', () => {
    const share = fixture();
    const classes = () => String(findFiber(share, (f) => f.type === DropdownMenuPrimitive.SubTrigger)?.memoizedProps?.className)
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

  it('A11 a consumer preventDefault on ArrowLeft keeps the sub menu open', () => {
    const contentKeyDown = vi.fn((event: React.KeyboardEvent) => {
      if (event.key === 'ArrowLeft') event.preventDefault();
    });
    const share = fixture({ defaultOpen: true, contentKeyDown });
    const slack = item('Slack');
    slack.focus();
    fireEvent.keyDown(slack, { key: 'ArrowLeft' });
    expect(contentKeyDown).toHaveBeenCalledTimes(1);
    expect(item('Slack')).toBeTruthy();
    expect(document.activeElement).toBe(slack);
    expect(share.getAttribute('aria-expanded')).toBe('true');
  });

  describe('DropdownMenuSub Escape focus (SUBMENU-ESCAPE-FOCUS)', () => {
    function controlled(open: boolean, onOpenChange?: (open: boolean) => void, subOpen?: boolean) {
      return (
        <>
          <button>Outside</button>
          <button>Other</button>
          <DropdownMenu open={open} onOpenChange={onOpenChange}>
            <DropdownMenuContent>
              <DropdownMenuItem><Text>Cut</Text></DropdownMenuItem>
              <DropdownMenuItem><Text>Copy</Text></DropdownMenuItem>
              <DropdownMenuSub open={subOpen}>
                <DropdownMenuSubTrigger><Text>Share</Text></DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem><Text>Email</Text></DropdownMenuItem>
                  <DropdownMenuItem><Text>Slack</Text></DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
          <PortalHost />
        </>
      );
    }

    it('A12 Escape closes only the sub menu and returns focus to Share', () => {
      const onOpenChange = vi.fn();
      const share = fixture({ onOpenChange });
      fireEvent.keyDown(share, { key: 'ArrowRight' });
      const email = item('Email');
      expect(document.activeElement).toBe(email);
      fireEvent.keyDown(email, { key: 'Escape' });
      expect(screen.queryByText('Email')).toBeNull();
      expect(screen.queryByText('Slack')).toBeNull();
      expect(item('Cut')).toBeTruthy();
      expect(share.getAttribute('aria-expanded')).toBe('false');
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
      expect(document.activeElement).toBe(share);
    });

    it('A13 Escape closes only the inner sub menu and returns focus to More', () => {
      const share = fixture({ nested: true });
      fireEvent.keyDown(share, { key: 'ArrowRight' });
      const more = item('More');
      more.focus();
      fireEvent.keyDown(more, { key: 'ArrowRight' });
      const print = item('Print');
      expect(document.activeElement).toBe(print);
      fireEvent.keyDown(print, { key: 'Escape' });
      expect(screen.queryByText('Print')).toBeNull();
      expect(item('Email')).toBeTruthy();
      expect(document.activeElement).toBe(more);
    });

    it('A14 two Escapes return focus to Share and then Outside', () => {
      const { rerender } = render(controlled(false));
      const outside = screen.getByText('Outside');
      outside.focus();
      rerender(controlled(true, (open) => rerender(controlled(open))));
      const share = item('Share');
      share.focus();
      fireEvent.keyDown(share, { key: 'ArrowRight' });
      const email = item('Email');
      expect(document.activeElement).toBe(email);
      fireEvent.keyDown(email, { key: 'Escape' });
      expect(document.activeElement).toBe(share);
      fireEvent.keyDown(share, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(outside);
    });

    it('A15 closing the root with Email focused returns focus to Outside', () => {
      const { rerender } = render(controlled(false));
      const outside = screen.getByText('Outside');
      outside.focus();
      rerender(controlled(true));
      const share = item('Share');
      share.focus();
      fireEvent.keyDown(share, { key: 'ArrowRight' });
      expect(document.activeElement).toBe(item('Email'));
      rerender(controlled(false));
      expect(document.activeElement).toBe(outside);
    });

    it('A16 closing the sub menu leaves focus on Other', () => {
      const { rerender } = render(controlled(true, undefined, true));
      expect(item('Email')).toBeTruthy();
      const other = screen.getByText('Other');
      other.focus();
      rerender(controlled(true, undefined, false));
      expect(screen.queryByText('Email')).toBeNull();
      expect(document.activeElement).toBe(other);
    });
  });
});
