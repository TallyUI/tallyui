import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibilityInfo, Animated, ScrollView } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { OrderFilterBar } from '../order/order-filter-bar';
import { DateRangeMenu } from '../reports/date-range-menu';
import { MenuChip } from '../reports/menu-chip';
import { Dialog, DialogContent, DialogTitle, Popover, PopoverContent, PopoverTrigger, SheetInsetProvider, Text } from '../ui';
import { findFiber } from './fiber';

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

const scrollProps = (id: string) => findFiber(byId(id), (fiber) => fiber.type === ScrollView)?.memoizedProps;
const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

function Control({ onOpenChange, children, ...props }: React.ComponentProps<typeof PopoverContent> & {
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger testID="trigger"><Text>Open</Text></PopoverTrigger>
      <PopoverContent testID="panel" overlayTestID="scrim" {...props}>
        {children ?? <Text testID="child">Content</Text>}
      </PopoverContent>
    </Popover>
  );
}

function open(node: React.ReactNode = <Control />, id = 'trigger') {
  const view = render(<>{node}<PortalHost /></>);
  const trigger = byId(id);
  act(() => trigger.focus());
  fireEvent.click(trigger);
  return { ...view, trigger };
}

it('V1: a wide overlay sits below the anchored panel and closes it once', () => {
  setWindow(1280, 800);
  const onOpenChange = vi.fn();
  open(<Control overlay onOpenChange={onOpenChange} />);
  const overlay = byId('scrim');
  expect(overlay.nextElementSibling).toBe(byId('panel'));
  expect(getComputedStyle(overlay).zIndex).toBe('50');
  expect(classes(overlay)).not.toContain('bg-scrim');
  onOpenChange.mockClear();
  fireEvent.click(overlay);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByTestId('panel')).toBeNull();
});

it('Q1 / V2: a wide window keeps the anchored panel and focus without an overlay by default', () => {
  setWindow(1280, 800);
  const { trigger } = open();
  expect(classes(byId('panel'))).toContain('w-72');
  expect(screen.queryByTestId('scrim')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('V3: overlay on a phone draws only the dimmed sheet scrim', () => {
  open(<Control overlay />);
  const scrim = byId('scrim');
  expect(classes(scrim)).toContain('bg-scrim');
  expect(document.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
  expect(scrim.getAttribute('aria-hidden')).toBe('true');
});

it('Q2: a phone opens a full-width bottom sheet over a scrim', () => {
  const ref = React.createRef<React.ComponentRef<typeof PopoverContent>>();
  open(<Control ref={ref} />);
  expect(ref.current).toBe(byId('panel'));
  expect(classes(byId('panel'))).toEqual(expect.arrayContaining(['bottom-0', 'w-full', 'max-h-[92%]']));
  expect(classes(byId('panel'))).not.toContain('w-72');
  expect(classes(byId('scrim'))).toContain('bg-scrim');
});

it('Q3: the sheet clears the anchored width and height constraints', () => {
  open(<Control className="w-80 p-0" style={{ width: 200, maxHeight: 900, height: 600 }} />);
  const panel = byId('panel');
  expect(classes(panel)).toContain('w-full');
  expect(classes(panel)).not.toContain('w-80');
  expect([panel.style.width, panel.style.maxHeight, panel.style.height]).toEqual(['', '', '']);
});

it('Q4: a landscape phone opens the sheet', () => {
  setWindow(844, 390);
  open();
  expect(classes(byId('panel'))).toContain('bottom-0');
});

it('Q5: sheet={false} keeps the anchored panel and focus on a phone', () => {
  const { trigger } = open(<Control sheet={false} />);
  expect(classes(byId('panel'))).toContain('w-72');
  expect(screen.queryByTestId('scrim')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('Q6: a scrim press closes once', () => {
  const onOpenChange = vi.fn();
  open(<Control onOpenChange={onOpenChange} />);
  onOpenChange.mockClear();
  fireEvent.click(byId('scrim'));
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByTestId('panel')).toBeNull();
});

it('Q7: Escape closes unless the caller prevents it', () => {
  const onEscapeKeyDown = vi.fn();
  const { trigger } = open(<Control onEscapeKeyDown={onEscapeKeyDown} />);
  escape();
  expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('panel')).toBeNull();
  fireEvent.click(trigger);
  onEscapeKeyDown.mockImplementationOnce((event) => event.preventDefault());
  escape();
  expect(onEscapeKeyDown).toHaveBeenCalledTimes(2);
  expect(byId('panel')).toBeTruthy();
});

it('Q8: focus goes to the panel and back to the trigger on Escape', () => {
  const { trigger } = open();
  expect(document.activeElement).toBe(byId('panel'));
  escape();
  expect(document.activeElement).toBe(trigger);
});

it('Q9: a child can take focus on mount and the scrim returns it to the trigger', () => {
  function Child() {
    const ref = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => { ref.current?.focus(); }, []);
    return <button ref={ref} data-testid="inside">Inside</button>;
  }
  const { trigger } = open(<Control><Child /></Control>);
  expect(document.activeElement).toBe(byId('inside'));
  act(() => byId('scrim').focus());
  expect(document.activeElement).toBe(byId('scrim'));
  fireEvent.click(byId('scrim'));
  expect(screen.queryByTestId('panel')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('Q10: closing leaves focus where the caller moved it', () => {
  function MoveFocus() {
    const [shown, setShown] = React.useState(false);
    return (
      <Popover open={shown} onOpenChange={setShown}>
        <button data-testid="outside">Outside</button>
        <PopoverTrigger testID="trigger"><Text>Open</Text></PopoverTrigger>
        <PopoverContent testID="panel">
          <button data-testid="move" onClick={() => { byId('outside').focus(); setShown(false); }}>Move</button>
        </PopoverContent>
      </Popover>
    );
  }
  open(<MoveFocus />);
  fireEvent.click(byId('move'));
  expect(screen.queryByTestId('panel')).toBeNull();
  expect(document.activeElement).toBe(byId('outside'));
});

it('Q11: resizing to wide and back refocuses the sheet and keeps the original return target', () => {
  const { trigger, rerender } = open();
  expect(document.activeElement).toBe(byId('panel'));
  setWindow(1280, 800);
  rerender(<><Control /><PortalHost /></>);
  expect(classes(byId('panel'))).toContain('w-72');
  act(() => trigger.blur());
  setWindow(390, 844);
  rerender(<><Control /><PortalHost /></>);
  expect(classes(byId('panel'))).toContain('bottom-0');
  expect(document.activeElement).toBe(byId('panel'));
  escape();
  expect(document.activeElement).toBe(trigger);
});

it('Q12: a scrim press closes only the popover inside a dialog', () => {
  const onOpenChange = vi.fn();
  open(
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent testID="dialog"><DialogTitle>Dialog</DialogTitle><Control /></DialogContent>
    </Dialog>,
  );
  expect(byId('panel')).toBeTruthy();
  fireEvent.click(byId('scrim'));
  expect(screen.queryByTestId('panel')).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(byId('dialog')).toBeTruthy();
});

it('Q13: the sheet scrolls by default and supports caller scrolling, both without a row wrapper', () => {
  open();
  expect(byId('panel').contains(byId('child'))).toBe(true);
  expect(scrollProps('child')?.keyboardShouldPersistTaps).toBe('handled');
  expect(byId('panel').querySelector('[data-class~="gap-2"]')).toBeNull();
  cleanup();
  open(<Control sheetScroll={false} />);
  expect(byId('child').parentElement).toBe(byId('panel'));
  expect(byId('panel').querySelector('[data-class~="gap-2"]')).toBeNull();
});

it('Q14: the leaving sheet and scrim take no presses and then unmount', async () => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  let finish: Animated.EndCallback | undefined;
  vi.spyOn(Animated, 'parallel').mockImplementation(() => ({ start: (done) => { finish = done; }, stop: vi.fn(), reset: vi.fn() }));
  open();
  await act(async () => {});
  fireEvent.click(byId('scrim'));
  expect(getComputedStyle(byId('panel')).pointerEvents).toBe('none');
  expect(getComputedStyle(byId('scrim').parentElement!).pointerEvents).toBe('none');
  act(() => finish!({ finished: true }));
  expect(screen.queryByTestId('panel')).toBeNull();
  expect(screen.queryByTestId('scrim')).toBeNull();
});

it('Q15: the sheet adds the bottom inset to its padding', () => {
  open(<SheetInsetProvider bottom={34}><Control /></SheetInsetProvider>);
  expect(byId('panel').style.paddingBottom).toBe('42px');
});

const now = () => new Date('2026-11-11T12:00:00Z');
const today = { preset: 'today' as const, range: { from: '2026-11-11', to: '2026-11-11' } };
const picked = { from: '2026-11-03', to: '2026-11-03' };

it('C1: the order date sheet applies a day with Done outside the body', () => {
  const onChange = vi.fn();
  open(<OrderFilterBar fields={['dateRange']} value={{}} onChange={onChange} timezone="UTC" now={now} />, 'order-filter-date');
  const panel = byId('order-filter-date-popover');
  expect(classes(panel)).toContain('bottom-0');
  expect(byId('order-filter-date-scrim')).toBeTruthy();
  expect(byId('order-filter-date-body').parentElement).toBe(panel);
  const done = byId('order-filter-date-done');
  expect(byId('order-filter-date-body').contains(done)).toBe(false);
  fireEvent.click(byId('order-filter-date-calendar-day-2026-11-03'));
  fireEvent.click(done);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ dateRange: picked });
  expect(screen.queryByTestId('order-filter-date-popover')).toBeNull();
});

it('C2: the report date sheet applies a day with Done outside the body', () => {
  const onChange = vi.fn();
  open(<DateRangeMenu value={today} onChange={onChange} timezone="UTC" now={now} />, 'reports-period');
  const panel = byId('reports-period-menu');
  expect(classes(panel)).toContain('bottom-0');
  expect(byId('reports-period-scrim')).toBeTruthy();
  expect(byId('reports-period-body').parentElement).toBe(panel);
  const done = byId('reports-period-apply');
  expect(byId('reports-period-body').contains(done)).toBe(false);
  fireEvent.click(byId('reports-period-calendar-day-2026-11-03'));
  fireEvent.click(done);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'custom', range: picked });
  expect(screen.queryByTestId('reports-period-menu')).toBeNull();
});

it('C3: the landscape report sheet puts presets beside the calendar without an inline panel width', () => {
  setWindow(844, 390);
  open(<DateRangeMenu value={today} onChange={vi.fn()} timezone="UTC" now={now} />, 'reports-period');
  const panel = byId('reports-period-menu');
  expect(classes(panel)).toContain('bottom-0');
  expect(panel.style.width).toBe('');
  const calendar = byId('reports-period-calendar').parentElement!;
  expect(classes(calendar.parentElement!)).toEqual(expect.arrayContaining(['flex-row', 'w-full', 'max-w-[556px]', 'self-center']));
  expect(calendar.previousElementSibling?.contains(byId('reports-period-today'))).toBe(true);
});

function openChip(scroll: boolean) {
  const onChange = vi.fn();
  const { trigger } = open(
    <MenuChip testID="trigger" menuTestID="menu" optionTestID={(value) => value} label="Fruit" value="pear"
      options={[{ value: 'apple', label: 'Apple' }, { value: 'pear', label: 'Pear' }]} scroll={scroll} onChange={onChange} />,
  );
  return { onChange, trigger };
}

it('C4: a phone chip scrolls even with scroll={false}, focuses the checked row and returns on pick', () => {
  const { onChange, trigger } = openChip(false);
  expect(byId('menu-scrim')).toBeTruthy();
  expect(document.activeElement).toBe(byId('pear'));
  const list = scrollProps('pear');
  expect(list?.scrollEnabled).toBe(true);
  expect(list?.style).toEqual({ flexGrow: 0, flexShrink: 1 });
  expect(list?.className ?? '').not.toContain('max-h-96');
  fireEvent.click(byId('apple'));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('apple');
  expect(screen.queryByTestId('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it.each([true, false])('C5: wide chip limits height only when scrolling, scroll=%s', (scroll) => {
  setWindow(1280, 800);
  openChip(scroll);
  const list = scrollProps('pear');
  expect(list?.scrollEnabled).toBe(scroll);
  expect(list?.className).toBe(scroll ? 'max-h-96' : undefined);
});
