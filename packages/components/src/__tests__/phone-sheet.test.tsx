// Select and DropdownMenu are bottom sheets on a phone and anchored panels on a wider window, as v2's AnchoredOverlay.
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  Dialog, DialogContent, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Select,
  SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SheetInsetProvider, Text,
} from '../ui';

const dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
const innerHeight = window.innerHeight;

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return {
    ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable),
    Animated: { ...rn.Animated, View: withClass(rn.Animated.View) }, useWindowDimensions: () => dimensions,
  };
});

function setWindow(width: number, height: number) {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setWindow(390, 844);
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerHeight });
});

const classes = (node: Element) => (node.getAttribute('data-class') ?? '').split(/\s+/);
const byId = (id: string) => screen.getByTestId(id);

type PanelProps = { className?: string; style?: object; overlay?: boolean };
const TestSelect = (props: PanelProps) => (
  <Select defaultValue={{ value: 'b', label: 'Banana' }}>
    <SelectTrigger testID="trigger"><Text>Fruit</Text></SelectTrigger>
    <SelectContent testID="panel" overlayTestID="scrim" {...props}>
      <SelectGroup>
        <SelectLabel testID="label" className="pl-2">Fruit</SelectLabel>
        <SelectItem testID="first" value="a" label="Apple"><Text>Apple</Text></SelectItem>
        <SelectItem testID="chosen" value="b" label="Banana"><Text>Banana</Text></SelectItem>
      </SelectGroup>
      <SelectSeparator testID="separator" />
      <SelectItem testID="keep" value="c" label="Cherry" closeOnPress={false}><Text>Cherry</Text></SelectItem>
    </SelectContent>
  </Select>
);
const TestMenu = (props: PanelProps) => (
  <DropdownMenu>
    <DropdownMenuTrigger testID="trigger"><Text>Actions</Text></DropdownMenuTrigger>
    <DropdownMenuContent testID="panel" overlayTestID="scrim" {...props}>
      <DropdownMenuLabel testID="label">Edit</DropdownMenuLabel>
      <DropdownMenuItem testID="first"><Text>Cut</Text></DropdownMenuItem>
      <DropdownMenuItem testID="keep" closeOnPress={false}><Text>Pin</Text></DropdownMenuItem>
      <DropdownMenuSeparator testID="separator" />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger testID="sub-trigger">{({ pressed }) => <Text>{pressed ? 'Pressed' : 'Share'}</Text>}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent testID="sub-panel" className="gap-1">
          <DropdownMenuItem testID="sub-row"><Text>Email</Text></DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </DropdownMenuContent>
  </DropdownMenu>
);
const CONTROLS = [['Select', TestSelect], ['DropdownMenu', TestMenu]] as const;

function open(node: React.ReactNode) {
  const view = render(<>{node}<PortalHost /></>);
  const trigger = byId('trigger');
  Object.assign(trigger, { measureInWindow: (cb: (...box: number[]) => void) => cb(10, 20, 240, 40) });
  act(() => trigger.focus());
  fireEvent.click(trigger);
  return { ...view, trigger };
}

describe.each(CONTROLS)('%s', (name, Control) => {
  it('S1: at 1280 x 800 it is the anchored panel, with no dimmed scrim', () => {
    setWindow(1280, 800);
    open(<Control />);
    expect(classes(byId('panel'))).toEqual(expect.arrayContaining(['z-50', 'rounded-lg', 'bg-popover']));
    expect(classes(byId('panel'))).not.toContain('bottom-0');
    expect(byId('panel').style.minWidth).toBe(name === 'Select' ? '240px' : '');
    expect(classes(byId('scrim'))).not.toContain('bg-scrim');
    cleanup();
    open(<Control overlay={false} />);
    expect(screen.queryByTestId('scrim')).toBeNull();
  });

  it('S2, S3: on a phone it is a full-width sheet over a scrim, and a caller width does not win', () => {
    open(<Control className="w-64 min-w-40" style={{ width: 256, minWidth: 200 }} overlay={false} />);
    const panel = byId('panel');
    expect(classes(panel)).toEqual(expect.arrayContaining(['fixed', 'bottom-0', 'w-full', 'min-w-0', 'max-h-[92%]', 'bg-card']));
    expect(classes(panel)).not.toContain('w-64');
    expect(classes(panel)).not.toContain('min-w-40');
    expect([panel.style.width, panel.style.minWidth, panel.style.position]).toEqual(['', '', '']);
    expect(classes(byId('scrim'))).toContain('bg-scrim');
    expect(classes(byId('label'))).toContain('uppercase');
    expect(classes(byId('label').parentElement!)).toEqual(['h-9', 'justify-center', 'px-2']);
    expect(classes(byId('separator'))).toContain('-mx-2');
    expect(document.querySelectorAll('[role="menu"], [role="listbox"]')).toHaveLength(1);
    if (name === 'Select') {
      expect(byId('chosen').getAttribute('role')).toBe('option');
      expect([byId('first'), byId('chosen')].map((row) => row.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    }
  });

  it('S13: a caller max-height does not override the sheet cap', () => {
    open(<Control style={{ maxHeight: 900 }} />);
    expect(byId('panel').style.maxHeight).toBe('');
  });

  it('S5: a phone on its side, 844 x 390, gives the sheet', () => {
    setWindow(844, 390);
    open(<Control />);
    expect(classes(byId('panel'))).toContain('bottom-0');
  });

  it.each([
    ['a scrim press', () => fireEvent.click(byId('scrim'))],
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
  ])('S6: inside a Dialog, %s closes the sheet only', (_how, leave) => {
    const onOpenChange = vi.fn();
    render(
      <>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent testID="dialog"><DialogTitle>Dialog</DialogTitle><Control /></DialogContent>
        </Dialog>
        <PortalHost />
      </>,
    );
    fireEvent.click(byId('trigger'));
    expect(byId('panel')).toBeTruthy();
    leave();
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(byId('dialog')).toBeTruthy();
  });

  it('S7: a pick closes the sheet; a row with closeOnPress={false} does not', () => {
    open(<Control />);
    fireEvent.click(byId('keep'));
    expect(byId('panel')).toBeTruthy();
    fireEvent.click(byId('first'));
    expect(screen.queryByTestId('panel')).toBeNull();
  });

  it('S8: focus enters the sheet, and returns to the trigger after Escape and after a mouse press on the scrim', () => {
    const { trigger } = open(<Control />);
    expect(byId('panel').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    act(() => byId('scrim').focus());
    expect(document.activeElement).toBe(byId('scrim'));
    fireEvent.click(byId('scrim'));
    expect(document.activeElement).toBe(trigger);
  });

  it('S9: the bottom padding is 8 plus the inset', () => {
    open(<Control />);
    expect(byId('panel').style.paddingBottom).toBe('8px');
    cleanup();
    open(<SheetInsetProvider bottom={34}><Control /></SheetInsetProvider>);
    expect(byId('panel').style.paddingBottom).toBe('42px');
  });

  it('S10: crossing the phone line while open keeps it open, moves focus into the new panel and still returns it', () => {
    setWindow(1280, 800);
    const { rerender, trigger } = open(<Control />);
    const anchored = byId('panel');
    for (const [width, sheet] of [[390, true], [1280, false]] as const) {
      setWindow(width, 844);
      rerender(<><Control /><PortalHost /></>);
      expect(classes(byId('panel')).includes('bottom-0')).toBe(sheet);
      expect(byId('panel')).not.toBe(anchored);
      expect(byId('panel').contains(document.activeElement)).toBe(true);
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
  });

  it('S11: ArrowDown walks the rows of the sheet, a flat sub menu\'s included', () => {
    open(<Control />);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    for (const id of name === 'Select' ? ['first', 'chosen', 'keep'] : ['first', 'keep', 'sub-row']) {
      expect(document.activeElement).toBe(byId(id));
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    }
  });

  it('S12: with motion, the leaving sheet takes no presses and is then gone; a wide menu never replays that exit', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    // Under vitest Animated finishes at once, so hold each animation and end it by hand.
    let finish: Animated.EndCallback | undefined;
    vi.spyOn(Animated, 'parallel').mockImplementation(() => ({ start: (done) => { finish = done; }, stop: vi.fn(), reset: vi.fn() }));
    const { rerender } = open(<Control />);
    await act(async () => {});
    fireEvent.click(byId('scrim'));
    expect(getComputedStyle(byId('panel')).pointerEvents).toBe('none');
    expect(getComputedStyle(byId('scrim').parentElement!).pointerEvents).toBe('none');
    act(() => finish!({ finished: true }));
    expect(screen.queryByTestId('panel')).toBeNull();
    setWindow(1280, 800);
    rerender(<><Control /><PortalHost /></>);
    fireEvent.click(byId('trigger'));
    fireEvent.click(byId('scrim'));
    setWindow(390, 844);
    rerender(<><Control /><PortalHost /></>);
    expect(screen.queryByTestId('panel')).toBeNull();
  });
});

it('S4: a sub menu lies flat: its trigger is a caption and its rows need no press', () => {
  open(<TestMenu />);
  const caption = byId('sub-trigger');
  expect(caption.getAttribute('role')).toBeNull();
  expect(classes(caption)).toEqual(['h-9', 'flex-row', 'items-center', 'gap-2', 'px-2']);
  expect(classes(screen.getByText('Share'))).toEqual(expect.arrayContaining(['text-xs', 'uppercase', 'text-muted-foreground']));
  expect(caption.querySelector('svg')).toBeNull();
  fireEvent.click(caption);
  expect(byId('sub-row')).toBeTruthy();
  expect(byId('sub-panel').getAttribute('role')).toBeNull();
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  fireEvent.click(byId('sub-row'));
  expect(screen.queryByTestId('panel')).toBeNull();
});
