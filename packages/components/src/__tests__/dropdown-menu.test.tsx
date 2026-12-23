import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '../ui/dropdown-menu';
import { Text } from '../ui/text';
import { fiberPath, renderedClasses, renderedClassName } from './fiber';

// A phone opens these menus as a bottom sheet (phone-sheet.test.tsx); this file is about the anchored panel.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

// PortalHost renders a bare fragment, so a View with its own testID gives the portal's children one parent to inspect.
function menu(overlayTestID?: string, overlay?: boolean) {
  return render(
    <>
      <DropdownMenu defaultOpen>
        <DropdownMenuContent testID="plain-menu" overlay={overlay} overlayTestID={overlayTestID}>
          <Text>Menu body</Text>
        </DropdownMenuContent>
      </DropdownMenu>
      <View testID="host"><PortalHost /></View>
    </>,
  );
}

// The Content's node as a direct child of the portal host, walking up if its testID sits on an inner node.
function contentNode(): Element {
  const host = screen.getByTestId('host');
  let node: Element = screen.getByTestId('plain-menu');
  while (node.parentElement !== host) {
    expect(node.parentElement).not.toBeNull();
    node = node.parentElement as Element;
  }
  return node;
}

describe('DropdownMenuContent overlay (#2025)', () => {
  it('D1 renders no overlay beside the content with overlay={false}', () => {
    menu(undefined, false);
    const content = contentNode();
    expect(content.previousElementSibling).toBeNull();
    expect(content.nextElementSibling).toBeNull();
  });

  it('D2 renders the overlay right before the content in the portal host', () => {
    menu('scrim');
    const content = contentNode();
    const scrim = screen.getByTestId('scrim');
    expect(scrim.parentElement).toBe(screen.getByTestId('host'));
    expect(scrim.nextElementSibling).toBe(content);
  });

  it('D3 closes the menu on a press on the overlay', () => {
    menu('scrim');
    expect(screen.getByTestId('plain-menu')).toBeTruthy();
    fireEvent.click(screen.getByTestId('scrim'));
    expect(screen.queryByTestId('plain-menu')).toBeNull();
  });

  it('D4 the overlay is not a keyboard Tab stop', () => {
    menu('scrim');
    // Without tabIndex={-1}, react-native-web renders this Pressable with tabindex="0" even under accessible={false} (mutation s3).
    expect(screen.getByTestId('scrim').getAttribute('tabindex')).toBe('-1');
  });

  it('D5 the overlay Pressable gets focusable={false}, for Android TalkBack and hardware keyboards (#2042)', () => {
    menu('scrim');
    // react-native-web folds focusable into the tabindex D4 already pins, so the DOM cannot show it; read the props the
    // Overlay element was given instead: the outermost fiber above the node that carries the overlay's testID.
    const node = screen.getByTestId('scrim');
    const overlayProps = fiberPath(node).filter((fiber) => fiber.memoizedProps?.testID === 'scrim').at(-1)?.memoizedProps;
    expect(overlayProps?.accessible).toBe(false);
    expect(overlayProps?.focusable).toBe(false);
  });

  it('D7 the overlay is hidden from screen readers on web', () => {
    menu('scrim');
    expect(screen.getByTestId('scrim').getAttribute('aria-hidden')).toBe('true');
  });

  it('D6 renders the overlay by default, and a press on it closes the menu (#2038)', () => {
    menu();
    const overlay = contentNode().previousElementSibling;
    expect(overlay).not.toBeNull();
    fireEvent.click(overlay as Element);
    expect(screen.queryByTestId('plain-menu')).toBeNull();
  });
});

describe('DropdownMenuContent keyboard (CUST-SYNC-MENU-A11Y)', () => {
  const fixture = (open: boolean, onOpenChange?: (open: boolean) => void) => (
    <>
      <button>Outside</button>
      <button>Other</button>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuContent>
          <DropdownMenuItem><Text>First</Text></DropdownMenuItem>
          <DropdownMenuItem disabled><Text>Second</Text></DropdownMenuItem>
          <DropdownMenuItem><Text>Third</Text></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PortalHost />
    </>
  );

  it('K1 opening moves the focus to the menu itself', () => {
    const { rerender } = render(fixture(false));
    screen.getByText('Outside').focus();
    rerender(fixture(true));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
  });

  it('K2 ArrowDown, ArrowUp, Home and End walk the enabled items without wrapping', () => {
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

  it('K3 ArrowUp from the menu itself focuses the last item', () => {
    render(fixture(true));
    expect(fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' })).toBe(false);
    expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[2]);
  });

  it('K4 closing returns the focus to the element focused before the menu opened', () => {
    const { rerender } = render(fixture(false));
    const outside = screen.getByText('Outside');
    outside.focus();
    rerender(fixture(true, (open) => rerender(fixture(open))));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('K5 closing leaves the focus alone when the user moved it out', () => {
    const { rerender } = render(fixture(false));
    screen.getByText('Outside').focus();
    rerender(fixture(true));
    expect(document.activeElement).toBe(screen.getByRole('menu'));
    const other = screen.getByText('Other');
    other.focus();
    rerender(fixture(false));
    expect(document.activeElement).toBe(other);
  });

  it('K6 an item lays out its icon and label with gap-2', () => {
    render(fixture(true));
    expect(renderedClassName(screen.getAllByRole('menuitem')[0])).toContain('gap-2');
  });

  const nested = (onContextMenu?: () => void) => (
    <>
      <DropdownMenu open>
        <DropdownMenuContent {...{ onContextMenu }}>
          <DropdownMenuItem><Text>Cut</Text></DropdownMenuItem>
          <DropdownMenuItem><Text>Copy</Text></DropdownMenuItem>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger><Text>Share</Text></DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem><Text>Email</Text></DropdownMenuItem>
              <DropdownMenuItem><Text>Slack</Text></DropdownMenuItem>
              <DropdownMenuItem><Text>Link</Text></DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <PortalHost />
    </>
  );

  it('K7 arrows, Home and End stay in the submenu without wrapping', () => {
    render(nested());
    const [, , , email, slack, link] = screen.getAllByRole('menuitem');
    email.focus();
    for (const [key, target] of [
      ['ArrowDown', slack], ['ArrowDown', link], ['ArrowDown', link],
      ['Home', email], ['End', link], ['ArrowUp', slack],
    ] as const) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(document.activeElement).toBe(target);
    }
  });

  it('K8 walking the root menu skips the open submenu items', () => {
    render(nested());
    const [cut, copy, share] = screen.getAllByRole('menuitem');
    copy.focus();
    for (const [key, target] of [
      ['ArrowDown', share], ['ArrowDown', share], ['End', share], ['Home', cut],
    ] as const) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(document.activeElement).toBe(target);
    }
  });

  it('K9 menu content calls the consumer and prevents the browser context menu', () => {
    const onContextMenu = vi.fn();
    render(nested(onContextMenu));
    expect(fireEvent.contextMenu(screen.getAllByRole('menu')[0])).toBe(false);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });
});

describe('Menu rows at v2 MenuRow size (MENU-ROW-44)', () => {
  const fixture = () => render(
    <>
      <DropdownMenu open>
        <DropdownMenuContent testID="row-panel">
          <DropdownMenuLabel testID="row-label"><Text>Heading</Text></DropdownMenuLabel>
          <DropdownMenuItem testID="row-item"><Text>Item</Text></DropdownMenuItem>
          <DropdownMenuSeparator testID="row-rule" />
          <DropdownMenuCheckboxItem testID="row-check" checked={false} onCheckedChange={vi.fn()}>
            <Text>Check</Text>
          </DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="a" onValueChange={vi.fn()}>
            <DropdownMenuRadioItem testID="row-radio" value="a"><Text>Radio</Text></DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger testID="row-sub"><Text>More</Text></DropdownMenuSubTrigger>
            <DropdownMenuSubContent testID="row-subpanel">
              <DropdownMenuItem testID="row-subitem"><Text>Inner</Text></DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <PortalHost />
    </>,
  );

  it("MR1 an item is v2's 44 px row with 14 px text", () => {
    const { getByTestId, getByText } = fixture();
    const row = renderedClasses(getByTestId('row-item'));
    expect(row).toEqual(expect.arrayContaining(['min-h-11', 'px-2.5', 'py-1.5', 'rounded-md', 'text-base', 'gap-2']));
    expect(row).not.toContain('text-sm');
    expect(row).not.toContain('px-2');
    expect(row).not.toContain('rounded-sm');
    const text = renderedClasses(getByText('Item'));
    expect(text).toContain('text-base');
    expect(text).not.toContain('text-sm');
  });

  it('MR2 the sub trigger and a sub menu item take the same row', () => {
    const { getByTestId, getByText } = fixture();
    for (const [id, name] of [['row-sub', 'More'], ['row-subitem', 'Inner']] as const) {
      const row = renderedClasses(getByTestId(id));
      expect(row).toEqual(expect.arrayContaining(['min-h-11', 'px-2.5', 'rounded-md', 'text-base']));
      expect(row).not.toContain('text-sm');
      const text = renderedClasses(getByText(name));
      expect(text).toContain('text-base');
      expect(text).not.toContain('text-sm');
    }
  });

  it('MR3 checkbox and radio rows are 44 px and their text is 14 px', () => {
    const { getByTestId, getByText } = fixture();
    for (const [id, name] of [['row-check', 'Check'], ['row-radio', 'Radio']] as const) {
      const row = renderedClasses(getByTestId(id));
      expect(row).toEqual(expect.arrayContaining(['min-h-11', 'px-2.5', 'rounded-md', 'text-base', 'gap-2']));
      expect(row).not.toContain('pl-8');
      expect(row).not.toContain('pr-2');
      expect(row).not.toContain('text-sm');
      const text = renderedClasses(getByText(name));
      expect(text).toContain('text-base');
      expect(text).not.toContain('text-sm');
    }
  });

  it("MR4 both panels take v2's p-1.5, the rule bleeds to the panel edge and the label insets as v2's", () => {
    const { getByTestId } = fixture();
    for (const id of ['row-panel', 'row-subpanel']) {
      const panel = renderedClasses(getByTestId(id));
      expect(panel).toContain('p-1.5');
      expect(panel).not.toContain('p-1');
    }
    const rule = renderedClasses(getByTestId('row-rule'));
    expect(rule).toContain('-mx-1.5');
    expect(rule).not.toContain('-mx-1');
    const label = renderedClasses(getByTestId('row-label'));
    expect(label).toEqual(expect.arrayContaining(['px-2.5', 'text-sm', 'font-semibold']));
    expect(label).not.toContain('px-2');
  });

  it("MR7 both panels are flat with v2's rounded-lg corners and the separator uses the border color", () => {
    const { getByTestId } = fixture();
    for (const id of ['row-panel', 'row-subpanel']) {
      const panel = renderedClasses(getByTestId(id));
      expect(panel).toContain('rounded-lg');
      expect(panel).not.toContain('rounded-md');
      expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
    }
    const rule = renderedClasses(getByTestId('row-rule'));
    expect(rule).toContain('bg-border');
    expect(rule).not.toContain('bg-muted');
  });

  it("MR5 both panels are v2's min-w-50", () => {
    const { getByTestId } = fixture();
    for (const id of ['row-panel', 'row-subpanel']) {
      const panel = renderedClasses(getByTestId(id));
      expect(panel).toContain('min-w-50');
      expect(panel).not.toContain('min-w-[8rem]');
    }
  });

  it("MR6 the sub trigger draws v2's trailing chevron and a gap-2 row", () => {
    const { getByTestId } = fixture();
    expect(renderedClasses(getByTestId('row-sub'))).toContain('gap-2');
    const chevron = getByTestId('row-sub').querySelector('svg');
    expect(chevron).not.toBeNull();
    expect(chevron?.getAttribute('width')).toBe('18');
    expect(getByTestId('row-item').querySelector('svg')).toBeNull();
  });
});
