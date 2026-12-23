import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuCheckboxItem,
  ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSub, ContextMenuSubTrigger, ContextMenuSubContent,
} from '../ui/context-menu';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from '../ui/dropdown-menu';
import { Text } from '../ui/text';
import { findFiber } from './fiber';

// A phone opens these menus as a bottom sheet (phone-sheet.test.tsx); this file is about the anchored panel.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const cases = [
  {
    kind: 'DropdownMenuItem',
    menu: (
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuItem testID="row-on"><Text>On</Text></DropdownMenuItem>
          <DropdownMenuItem testID="row-off" disabled><Text>Off</Text></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    kind: 'DropdownMenuCheckboxItem',
    menu: (
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem testID="row-on" checked={false} onCheckedChange={vi.fn()}><Text>On</Text></DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem testID="row-off" disabled checked={false} onCheckedChange={vi.fn()}><Text>Off</Text></DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    kind: 'DropdownMenuRadioItem',
    menu: (
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup value="x" onValueChange={vi.fn()}>
            <DropdownMenuRadioItem testID="row-on" value="a"><Text>On</Text></DropdownMenuRadioItem>
            <DropdownMenuRadioItem testID="row-off" disabled value="b"><Text>Off</Text></DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    kind: 'DropdownMenuSubTrigger',
    menu: (
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger testID="row-on"><Text>On</Text></DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuItem><Text>Child</Text></DropdownMenuItem></DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger testID="row-off" disabled><Text>Off</Text></DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuItem><Text>Child</Text></DropdownMenuItem></DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    kind: 'ContextMenuItem',
    menu: (
      <ContextMenu open>
        <ContextMenuContent>
          <ContextMenuItem testID="row-on"><Text>On</Text></ContextMenuItem>
          <ContextMenuItem testID="row-off" disabled><Text>Off</Text></ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    ),
  },
  {
    kind: 'ContextMenuCheckboxItem',
    menu: (
      <ContextMenu open>
        <ContextMenuContent>
          <ContextMenuCheckboxItem testID="row-on" checked={false} onCheckedChange={vi.fn()}><Text>On</Text></ContextMenuCheckboxItem>
          <ContextMenuCheckboxItem testID="row-off" disabled checked={false} onCheckedChange={vi.fn()}><Text>Off</Text></ContextMenuCheckboxItem>
        </ContextMenuContent>
      </ContextMenu>
    ),
  },
  {
    kind: 'ContextMenuRadioItem',
    menu: (
      <ContextMenu open>
        <ContextMenuContent>
          <ContextMenuRadioGroup value="x" onValueChange={vi.fn()}>
            <ContextMenuRadioItem testID="row-on" value="a"><Text>On</Text></ContextMenuRadioItem>
            <ContextMenuRadioItem testID="row-off" disabled value="b"><Text>Off</Text></ContextMenuRadioItem>
          </ContextMenuRadioGroup>
        </ContextMenuContent>
      </ContextMenu>
    ),
  },
  {
    kind: 'ContextMenuSubTrigger',
    menu: (
      <ContextMenu open>
        <ContextMenuContent>
          <ContextMenuSub>
            <ContextMenuSubTrigger testID="row-on"><Text>On</Text></ContextMenuSubTrigger>
            <ContextMenuSubContent><ContextMenuItem><Text>Child</Text></ContextMenuItem></ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger testID="row-off" disabled><Text>Off</Text></ContextMenuSubTrigger>
            <ContextMenuSubContent><ContextMenuItem><Text>Child</Text></ContextMenuItem></ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
    ),
  },
];

function rowClasses(id: string) {
  const className = findFiber(screen.getByTestId(id), (fiber) =>
    typeof fiber.type !== 'string' && typeof fiber.memoizedProps?.className === 'string')?.memoizedProps?.className;
  return (className as string).split(/\s+/);
}

it.each(cases)('D1 $kind: a disabled row carries opacity-45', ({ menu }) => {
  render(<>{menu}<PortalHost /></>);
  expect(rowClasses('row-off')).toContain('opacity-45');
});

it.each(cases)('D2 $kind: an enabled row does not', ({ menu }) => {
  render(<>{menu}<PortalHost /></>);
  expect(rowClasses('row-on')).not.toContain('opacity-45');
});
