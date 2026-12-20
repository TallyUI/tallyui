import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { AppShell, type ShellNavItem } from '../shell';
import { Combobox, ComboboxContent } from '../ui/combobox';
import { HoverCard, HoverCardContent } from '../ui/hover-card';
import { Popover, PopoverContent } from '../ui/popover';
import { Select, SelectContent, SelectSeparator } from '../ui/select';
import { Tooltip, TooltipContent } from '../ui/tooltip';
import { renderedClasses } from './fiber';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

afterEach(cleanup);
afterEach(() => vi.unstubAllGlobals());

it('OF1 SelectContent is rounded-lg with no shadow', () => {
  render(
    <>
      <Select open onOpenChange={vi.fn()}>
        <SelectContent testID="select"><Text>Picker body</Text></SelectContent>
      </Select>
      <PortalHost />
    </>,
  );
  const panel = renderedClasses(screen.getByTestId('select'));
  expect(panel).toContain('rounded-lg');
  expect(panel).not.toContain('rounded-md');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});

it('OF2 SelectSeparator draws bg-border, not bg-muted', () => {
  render(
    <>
      <Select open onOpenChange={vi.fn()}>
        <SelectContent testID="select"><SelectSeparator testID="sep" /></SelectContent>
      </Select>
      <PortalHost />
    </>,
  );
  const rule = renderedClasses(screen.getByTestId('sep'));
  expect(rule).toContain('bg-border');
  expect(rule).not.toContain('bg-muted');
});

it('OF3 ComboboxContent is rounded-lg with no shadow', () => {
  render(
    <>
      <Combobox open onOpenChange={vi.fn()}>
        <ComboboxContent testID="combobox"><Text>Picker body</Text></ComboboxContent>
      </Combobox>
      <PortalHost />
    </>,
  );
  const panel = renderedClasses(screen.getByTestId('combobox'));
  expect(panel).toContain('rounded-lg');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});

it('OF4 PopoverContent is rounded-lg with no shadow', () => {
  render(
    <>
      <Popover open onOpenChange={vi.fn()}>
        <PopoverContent testID="popover"><Text>Picker body</Text></PopoverContent>
      </Popover>
      <PortalHost />
    </>,
  );
  const panel = renderedClasses(screen.getByTestId('popover'));
  expect(panel).toContain('rounded-lg');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});

it('OF5 HoverCardContent is rounded-lg with no shadow', () => {
  render(
    <>
      <HoverCard open onOpenChange={vi.fn()}>
        <HoverCardContent testID="hover-card"><Text>Details</Text></HoverCardContent>
      </HoverCard>
      <PortalHost />
    </>,
  );
  const panel = renderedClasses(screen.getByTestId('hover-card'));
  expect(panel).toContain('rounded-lg');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});

it('OF6 TooltipContent is rounded-lg with no shadow', () => {
  render(
    <>
      <Tooltip open onOpenChange={vi.fn()}>
        <TooltipContent testID="tooltip"><Text>Hint</Text></TooltipContent>
      </Tooltip>
      <PortalHost />
    </>,
  );
  const panel = renderedClasses(screen.getByTestId('tooltip'));
  expect(panel).toContain('rounded-lg');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});

const items: ShellNavItem[] = [
  { id: 'pos', label: 'POS', icon: <Text>p</Text> },
  { id: 'orders', label: 'Orders', icon: <Text>o</Text>, badge: 3 },
];

function Shell() {
  return (
    <AppShell navItems={items} activeId="pos" onNavigate={vi.fn()}>
      <Text>Page</Text>
    </AppShell>
  );
}

it('OF7 the nav rail hint is rounded-lg with no shadow', () => {
  vi.stubGlobal('innerHeight', dimensions.height);
  render(<Shell />);
  fireEvent.focus(screen.getByTestId('nav-item-orders'));
  const hint = screen.getByTestId('nav-rail-label-orders');
  const panel = (hint.getAttribute('data-class') ?? '').split(/\s+/);
  expect(panel).toContain('rounded-lg');
  expect(panel.some((name) => name.startsWith('shadow'))).toBe(false);
});
