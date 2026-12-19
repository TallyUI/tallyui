import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuRadioGroup, ContextMenuRadioItem,
} from '../ui/context-menu';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem,
} from '../ui/dropdown-menu';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

afterEach(cleanup);

describe.each([
  {
    name: 'DropdownMenu', Menu: DropdownMenu, Content: DropdownMenuContent, CheckboxItem: DropdownMenuCheckboxItem,
    RadioGroup: DropdownMenuRadioGroup, RadioItem: DropdownMenuRadioItem,
  },
  {
    name: 'ContextMenu', Menu: ContextMenu, Content: ContextMenuContent, CheckboxItem: ContextMenuCheckboxItem,
    RadioGroup: ContextMenuRadioGroup, RadioItem: ContextMenuRadioItem,
  },
])('$name check indicators', ({ Menu, Content, CheckboxItem, RadioGroup, RadioItem }) => {
  const fixture = (checked = true, value = 'b') => (
    <>
      <Menu open>
        <Content>
          <CheckboxItem testID="check-on" checked={checked} onCheckedChange={vi.fn()}><Text>On</Text></CheckboxItem>
          <CheckboxItem testID="check-off" checked={false} onCheckedChange={vi.fn()}><Text>Off</Text></CheckboxItem>
          <RadioGroup value={value} onValueChange={vi.fn()}>
            <RadioItem testID="radio-a" value="a"><Text>A</Text></RadioItem>
            <RadioItem testID="radio-b" value="b"><Text>B</Text></RadioItem>
          </RadioGroup>
        </Content>
      </Menu>
      <PortalHost />
    </>
  );

  it('MC1 the checked box has a primary fill and a 12 px check', () => {
    render(fixture());
    const box = screen.getByTestId('check-on').firstElementChild!;
    expect(renderedClasses(box)).toEqual(expect.arrayContaining([
      'size-5', 'rounded-sm', 'border', 'border-primary', 'bg-primary',
    ]));
    expect(box.querySelector('svg')?.getAttribute('width')).toBe('12');
  });

  it('MC2 the unchecked box has a card fill and no check', () => {
    render(fixture());
    const box = screen.getByTestId('check-off').firstElementChild!;
    expect(renderedClasses(box)).toEqual(expect.arrayContaining(['size-5', 'border-border', 'bg-card']));
    expect(renderedClasses(box)).not.toContain('bg-primary');
    expect(box.querySelector('svg')).toBeNull();
  });

  it('MC3 only the selected radio has a 16 px check', () => {
    render(fixture());
    expect(screen.getByTestId('radio-b').querySelector('svg')?.getAttribute('width')).toBe('16');
    expect(screen.getByTestId('radio-a').querySelector('svg')).toBeNull();
  });

  it('MC4 unchecking clears the box and changing the group value moves the radio check', () => {
    const { rerender } = render(fixture());
    expect(screen.getByTestId('check-on').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('radio-b').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('radio-a').querySelector('svg')).toBeNull();
    rerender(fixture(false));
    const box = screen.getByTestId('check-on').firstElementChild!;
    expect(box.querySelector('svg')).toBeNull();
    expect(renderedClasses(box)).not.toContain('bg-primary');
    rerender(fixture(false, 'a'));
    expect(screen.getByTestId('radio-b').querySelector('svg')).toBeNull();
    expect(screen.getByTestId('radio-a').querySelector('svg')).not.toBeNull();
  });

  it('MC5 each leading slot is aria-hidden', () => {
    render(fixture());
    for (const id of ['check-on', 'check-off', 'radio-a', 'radio-b']) {
      expect(screen.getByTestId(id).firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    }
  });
});
