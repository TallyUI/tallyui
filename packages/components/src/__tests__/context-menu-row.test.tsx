import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuLabel,
  ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub,
  ContextMenuSubContent, ContextMenuSubTrigger,
} from '../ui/context-menu';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

afterEach(cleanup);

describe('Context menu rows at v2 MenuRow size (CONTEXT-MENU-ROW-44)', () => {
  const fixture = () => render(
    <>
      <ContextMenu open>
        <ContextMenuContent testID="row-panel">
          <ContextMenuLabel testID="row-label"><Text>Heading</Text></ContextMenuLabel>
          <ContextMenuItem testID="row-item"><Text>Item</Text></ContextMenuItem>
          <ContextMenuSeparator testID="row-rule" />
          <ContextMenuCheckboxItem testID="row-check" checked={false} onCheckedChange={vi.fn()}>
            <Text>Check</Text>
          </ContextMenuCheckboxItem>
          <ContextMenuRadioGroup value="a" onValueChange={vi.fn()}>
            <ContextMenuRadioItem testID="row-radio" value="a"><Text>Radio</Text></ContextMenuRadioItem>
          </ContextMenuRadioGroup>
          <ContextMenuSub open>
            <ContextMenuSubTrigger testID="row-sub"><Text>More</Text></ContextMenuSubTrigger>
            <ContextMenuSubContent testID="row-subpanel">
              <ContextMenuItem testID="row-subitem"><Text>Inner</Text></ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
      <PortalHost />
    </>,
  );

  it("CM1 an item is v2's 44 px row with 14 px text", () => {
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

  it('CM2 the sub trigger and a sub menu item take the same row', () => {
    const { getByTestId, getByText } = fixture();
    for (const [id, name] of [['row-sub', 'More'], ['row-subitem', 'Inner']] as const) {
      const row = renderedClasses(getByTestId(id));
      expect(row).toEqual(expect.arrayContaining(['min-h-11', 'px-2.5', 'rounded-md', 'text-base', 'gap-2']));
      expect(row).not.toContain('text-sm');
      const text = renderedClasses(getByText(name));
      expect(text).toContain('text-base');
      expect(text).not.toContain('text-sm');
    }
    const chevron = getByTestId('row-sub').querySelector('svg');
    expect(chevron).not.toBeNull();
    expect(chevron?.getAttribute('width')).toBe('18');
  });

  it('CM3 checkbox and radio rows are 44 px and their text is 14 px', () => {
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

  it("CM4 both panels take v2's p-1.5, the rule bleeds to the panel edge and the label insets as v2's", () => {
    const { getByTestId } = fixture();
    for (const id of ['row-panel', 'row-subpanel']) {
      const panel = renderedClasses(getByTestId(id));
      expect(panel).toContain('p-1.5');
      expect(panel).not.toContain('p-1');
      expect(panel).toContain('min-w-50');
      expect(panel).not.toContain('min-w-[8rem]');
    }
    const rule = renderedClasses(getByTestId('row-rule'));
    expect(rule).toContain('-mx-1.5');
    expect(rule).not.toContain('-mx-1');
    const label = renderedClasses(getByTestId('row-label'));
    expect(label).toEqual(expect.arrayContaining(['px-2.5', 'text-sm', 'font-semibold']));
    expect(label).not.toContain('px-2');
  });

  it("CM5 both panels are flat with v2's rounded-lg corners and the separator uses the border color", () => {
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
});
