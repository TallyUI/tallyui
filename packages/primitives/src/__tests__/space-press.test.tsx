import { render, screen, fireEvent } from '@testing-library/react';
import type * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import { spacePressProps } from '../hooks/space-press';
import * as Checkbox from '../checkbox';
import * as Switch from '../switch';
import * as RadioGroup from '../radio-group';
import * as Tabs from '../tabs';
import * as DropdownMenu from '../dropdown-menu';
import * as ContextMenu from '../context-menu';
import * as Select from '../select';
import * as Combobox from '../combobox';
import { PortalHost } from '../portal';

function Probe({ press, disabled }: { press?: () => void; disabled?: boolean }) {
  return (
    <Pressable testID="probe" role="checkbox" {...spacePressProps(press, disabled)}>
      <View testID="child" />
    </Pressable>
  );
}

describe('spacePressProps', () => {
  it('SP1: Space presses once and prevents the default', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    // fireEvent returns false when a handler called preventDefault.
    expect(fireEvent.keyDown(screen.getByTestId('probe'), { key: ' ' })).toBe(false);
    expect(press).toHaveBeenCalledTimes(1);
  });

  it('SP2: another key does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    fireEvent.keyDown(screen.getByTestId('probe'), { key: 'Enter' });
    fireEvent.keyDown(screen.getByTestId('probe'), { key: 'a' });
    expect(press).not.toHaveBeenCalled();
  });

  it('SP3: a repeated Space does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    fireEvent.keyDown(screen.getByTestId('probe'), { key: ' ', repeat: true });
    expect(press).not.toHaveBeenCalled();
  });

  it('SP4: Space on a child does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} />);
    expect(fireEvent.keyDown(screen.getByTestId('child'), { key: ' ' })).toBe(true);
    expect(press).not.toHaveBeenCalled();
  });

  it('SP5: disabled does not press', () => {
    const press = vi.fn();
    render(<Probe press={press} disabled />);
    fireEvent.keyDown(screen.getByTestId('probe'), { key: ' ' });
    expect(press).not.toHaveBeenCalled();
  });

  it('SP6: with no press it returns {}', () => {
    expect(spacePressProps(undefined)).toEqual({});
  });

  it('SP7: a consumer onKeyDown runs once and Space still presses', () => {
    const onKeyDown = vi.fn();
    render(<Checkbox.Root testID="t" defaultChecked={false} {...{ onKeyDown }} />);
    fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('true');
  });

  it('SP8: a consumer onKeyDown that prevents the default stops the press', () => {
    const onKeyDown = (event: { preventDefault: () => void }) => event.preventDefault();
    render(<Checkbox.Root testID="t" defaultChecked={false} {...{ onKeyDown }} />);
    fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' });
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('false');
  });

  it('SP9: a Space an ancestor already prevented does not press', () => {
    const { container } = render(<div><Checkbox.Root testID="t" defaultChecked={false} /></div>);
    // A capturing listener on an ancestor runs before the element's own handler, as a document-level shortcut would.
    container.firstElementChild!.addEventListener('keydown', (event) => event.preventDefault(), true);
    fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' });
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('false');
  });

  it('SP10: on native it returns {}', () => {
    const platform = Platform as { OS: string };
    const os = platform.OS;
    platform.OS = 'ios';
    try {
      expect(spacePressProps(vi.fn())).toEqual({});
    } finally {
      platform.OS = os;
    }
  });
});

// The DropdownMenu and ContextMenu item rows share one shape.
type MenuModule = typeof DropdownMenu | typeof ContextMenu;
function menu(M: MenuModule, children: React.ReactNode) {
  return (
    <div>
      <PortalHost />
      <M.Root defaultOpen>
        <M.Trigger>Menu</M.Trigger>
        <M.Portal>
          <M.Content testID="content">{children}</M.Content>
        </M.Portal>
      </M.Root>
    </div>
  );
}

function menuRows(name: string, M: MenuModule): Row[] {
  const onPress = vi.fn();
  const onCheckedChange = vi.fn();
  const onValueChange = vi.fn();
  const closed = () => expect(screen.queryByTestId('content')).toBeNull();
  return [
    [`${name} item`, () => menu(M, <M.Item testID="t" onPress={onPress}>Go</M.Item>), () => {
      expect(onPress).toHaveBeenCalledTimes(1);
      closed();
    }],
    [`${name} checkbox item`, () => menu(M, <M.CheckboxItem testID="t" checked={false} onCheckedChange={onCheckedChange}>C</M.CheckboxItem>), () => {
      expect(onCheckedChange).toHaveBeenCalledWith(true);
      closed();
    }],
    [`${name} radio item`, () => menu(M, (
      <M.RadioGroup value="a" onValueChange={onValueChange}>
        <M.RadioItem value="a">A</M.RadioItem>
        <M.RadioItem value="b" testID="t">B</M.RadioItem>
      </M.RadioGroup>
    )), () => {
      expect(onValueChange).toHaveBeenCalledWith('b');
      closed();
    }],
    [`${name} sub trigger`, () => menu(M, (
      <M.Sub>
        <M.SubTrigger testID="t">More</M.SubTrigger>
        <M.SubContent><M.Item>Nested</M.Item></M.SubContent>
      </M.Sub>
    )), () => {
      expect(screen.getByTestId('t').getAttribute('aria-expanded')).toBe('true');
    }],
  ];
}

type Row = [name: string, ui: () => React.ReactElement, check: () => void];
function selectTrigger(disabled?: boolean) {
  return (
    <div>
      <PortalHost />
      <Select.Root disabled={disabled}>
        <Select.Trigger testID="t"><Select.Value placeholder="Pick" /></Select.Trigger>
        <Select.Portal>
          <Select.Content>
            <Select.Item value="apple" label="Apple"><Select.ItemText /></Select.Item>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

const onComboboxChange = vi.fn();
const rows: Row[] = [
  ['checkbox', () => <Checkbox.Root testID="t" defaultChecked={false} />, () => {
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('true');
  }],
  ['switch', () => <Switch.Root testID="t" defaultChecked={false} />, () => {
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('true');
  }],
  ['radio', () => (
    <RadioGroup.Root defaultValue="a">
      <RadioGroup.Item value="a" />
      <RadioGroup.Item value="b" testID="t" />
    </RadioGroup.Root>
  ), () => {
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('true');
  }],
  ['tab', () => (
    <Tabs.Root defaultValue="tab1">
      <Tabs.List>
        <Tabs.Trigger value="tab1">Tab 1</Tabs.Trigger>
        <Tabs.Trigger value="tab2" testID="t">Tab 2</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="tab1" testID="panel-1">One</Tabs.Content>
      <Tabs.Content value="tab2" testID="panel-2">Two</Tabs.Content>
    </Tabs.Root>
  ), () => {
    expect(screen.getByTestId('t').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('panel-2')).toBeTruthy();
    expect(screen.queryByTestId('panel-1')).toBeNull();
  }],
  ...menuRows('dropdown-menu', DropdownMenu),
  ...menuRows('context-menu', ContextMenu),
  ['select trigger', () => selectTrigger(), () => {
    expect(screen.getByTestId('t').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Apple')).toBeTruthy();
  }],
  ['select option', () => (
    <div>
      <PortalHost />
      <Select.Root defaultOpen>
        <Select.Trigger>
          <Select.Value testID="value" placeholder="Pick" />
        </Select.Trigger>
        <Select.Portal>
          <Select.Content testID="content">
            <Select.Item value="apple" label="Apple" testID="t"><Select.ItemText /></Select.Item>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  ), () => {
    expect(screen.getByTestId('value').textContent).toBe('Apple');
    expect(screen.queryByTestId('content')).toBeNull();
  }],
  ['combobox option', () => (
    <div>
      <PortalHost />
      <Combobox.Root defaultOpen onValueChange={onComboboxChange}>
        <Combobox.Input placeholder="Search" />
        <Combobox.Portal>
          <Combobox.Content>
            <Combobox.Item value="apple" label="Apple" testID="t"><Combobox.ItemText /></Combobox.Item>
          </Combobox.Content>
        </Combobox.Portal>
      </Combobox.Root>
    </div>
  ), () => {
    expect(onComboboxChange).toHaveBeenCalledWith({ value: 'apple', label: 'Apple' });
  }],
];

describe('SPS: Space presses each primitive', () => {
  it.each(rows)('%s', (_name, ui, check) => {
    render(ui());
    fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' });
    check();
  });

  it('a disabled checkbox ignores Space', () => {
    render(<Checkbox.Root testID="t" defaultChecked={false} disabled />);
    // The default is left alone too: a disabled checkbox does not swallow Space.
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' })).toBe(true);
    expect(screen.getByTestId('t').getAttribute('aria-checked')).toBe('false');
  });

  it('a disabled Select root does not open on Space', () => {
    render(selectTrigger(true));
    // Trigger's onPress has its own disabled guard, so only the default pins the helper's: a disabled Select leaves Space alone.
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' })).toBe(true);
    expect(screen.getByTestId('t').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Apple')).toBeNull();
  });

  it('a disabled DropdownMenu SubTrigger does not open on Space and leaves its default alone', () => {
    render(menu(DropdownMenu, (
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger testID="t" disabled>More</DropdownMenu.SubTrigger>
        <DropdownMenu.SubContent><DropdownMenu.Item>Nested</DropdownMenu.Item></DropdownMenu.SubContent>
      </DropdownMenu.Sub>
    )));
    expect(fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' })).toBe(true);
    expect(screen.getByTestId('t').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Nested')).toBeNull();
  });

  it('a disabled combobox option ignores Space', () => {
    const onValueChange = vi.fn();
    render(
      <div>
        <PortalHost />
        <Combobox.Root defaultOpen onValueChange={onValueChange}>
          <Combobox.Input placeholder="Search" />
          <Combobox.Portal>
            <Combobox.Content>
              <Combobox.Item value="apple" label="Apple" testID="t" disabled><Combobox.ItemText /></Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );
    fireEvent.keyDown(screen.getByTestId('t'), { key: ' ' });
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
