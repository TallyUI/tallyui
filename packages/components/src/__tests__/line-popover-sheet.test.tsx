import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessibilityInfo, Animated, BackHandler, Platform, Pressable, View } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { Popover, PortalHost } from '@tallyui/primitives';
import { closeOpenKeypad, LinePopover, type LinePopoverProps } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { Button, Dialog, DialogContent, DialogTitle } from '../ui';
import { SHEET_PANEL_CLASS, SheetPanel } from '../ui/sheet';
import { findFiber } from './fiber';

const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
const wide = { ...phone, width: 1280, height: 800 };
let dimensions = phone;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  dimensions = phone;
});

type Kind = 'quantity' | 'price' | 'count';
const id = (kind: Kind, part: string) => screen.getByTestId(`${kind}-popover-${part}`);
const click = (kind: Kind, part: string) => fireEvent.click(id(kind, part));
function type(text: string) {
  for (const key of text) { vi.setSystemTime(Date.now() + 40); fireEvent.keyDown(document, { key }); }
  vi.useRealTimers();
}
async function closed(kind: Kind) {
  await waitFor(() => expect(screen.queryByTestId(`${kind}-popover`)).toBeNull());
}

async function open(kind: Kind, props: Partial<LinePopoverProps> = {}, reduced = true) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const write = vi.fn(props.onApply ?? (() => null));
  const refused = vi.fn();
  const view = () => <>
    {kind === 'count' ? <QuantityKeypad name="Shirt" value={2} onCommit={write} onRefused={refused} />
      : <LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 1000 : 2}
        commit="close" {...props} onApply={write} onCloseRefused={refused} />}
    <button data-testid="outside" />
    <PortalHost />
  </>;
  const { rerender } = render(view());
  const trigger = id(kind, 'trigger');
  act(() => trigger.focus());
  if (Platform.OS === 'web') expect(fireEvent.keyDown(trigger, { key: 'Enter' })).toBe(true);
  fireEvent.click(trigger);
  const panel = await screen.findByTestId(`${kind}-popover-panel`);
  return { write, refused, trigger, panel, turn: () => rerender(view()) };
}

it.each(['wide', 'phone'])('M18 %s price action closes without writing', async (size) => {
  dimensions = size === 'wide' ? wide : phone;
  const onPress = vi.fn();
  const { write } = await open('price', { actions: [{ id: 'discount', label: 'Discount', onPress }] });
  type('5');
  click('price', 'action-discount');
  await closed('price');
  expect(write).not.toHaveBeenCalled();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('M1 quantity: focusing the scrim waits for its press, writes once and returns focus', async () => {
  const { write, trigger } = await open('quantity');
  type('5');
  const scrim = id('quantity', 'overlay');
  act(() => scrim.focus());
  expect(document.activeElement).toBe(scrim);
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(scrim);
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
  expect(document.activeElement).toBe(trigger);
});

it.each([
  ['M2', 'price', '12.50', 1250], ['M3', 'count', '7', 7],
] as const)('%s %s: the scrim saves the entry', async (_, kind, digits, expected) => {
  const { write } = await open(kind);
  type(digits);
  click(kind, 'overlay');
  await closed(kind);
  expect(write).toHaveBeenCalledExactlyOnceWith(expected);
});

for (const kind of ['quantity', 'price', 'count'] as const) {
  it(`M4 ${kind}: Escape discards the entry`, async () => {
    const { write, panel } = await open(kind);
    type('5');
    fireEvent.keyDown(panel, { key: 'Escape' });
    await closed(kind);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['Done', 'Enter'])(`M5 ${kind}: %s saves once`, async (how) => {
    const { write, panel } = await open(kind);
    type('5');
    if (how === 'Done') click(kind, 'done');
    else {
      expect(document.activeElement).toBe(panel);
      fireEvent.keyDown(panel, { key: 'Enter' });
    }
    await closed(kind);
    expect(write).toHaveBeenCalledExactlyOnceWith(kind === 'price' ? 500 : 5);
  });
}

it('M6 a refusal on scrim press goes to the host once', async () => {
  const { write, refused } = await open('quantity', { onApply: () => 'Unavailable' });
  type('5');
  click('quantity', 'overlay');
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
  expect(refused).toHaveBeenCalledExactlyOnceWith('Unavailable');
});

it('M7 a refusal on Done stays in the price sheet', async () => {
  const { write, refused, panel } = await open('price', { onApply: () => 'Unavailable' });
  type('5');
  click('price', 'done');
  expect(write).toHaveBeenCalledExactlyOnceWith(500);
  expect(refused).not.toHaveBeenCalled();
  expect(id('price', 'panel')).toBe(panel);
  expect(within(panel).getByRole('alert').textContent).toBe('Unavailable');
});

it.each([['M8', 'quantity'], ['M9', 'count']] as const)('%s %s refuses 13 digits on close', async (_, kind) => {
  const { write, refused } = await open(kind);
  type('1234567890123');
  click(kind, 'overlay');
  await closed(kind);
  expect(write).not.toHaveBeenCalled();
  expect(refused).toHaveBeenCalledExactlyOnceWith('That number is too large. Nothing was changed.');
});

it.each(['', '2'])('M10 unchanged quantity "%s" writes nothing', async (digits) => {
  const { write } = await open('quantity');
  type(digits);
  click('quantity', 'overlay');
  await closed('quantity');
  expect(write).not.toHaveBeenCalled();
});

it.each(['overlay', 'cancel', 'Escape'])('M11 apply mode: %s discards the price', async (how) => {
  const { write, panel } = await open('price', { commit: 'apply' });
  type('5');
  if (how === 'Escape') fireEvent.keyDown(panel, { key: 'Escape' });
  else click('price', how);
  await closed('price');
  expect(write).not.toHaveBeenCalled();
});

it('M12 Apply writes the price once', async () => {
  const { write } = await open('price', { commit: 'apply' });
  type('5');
  click('price', 'apply');
  await closed('price');
  expect(write).toHaveBeenCalledExactlyOnceWith(500);
});

function holdExit() {
  let finish: Animated.EndCallback;
  vi.spyOn(Animated, 'parallel').mockImplementation(() => ({
    start: (cb: Animated.EndCallback) => { finish = cb; }, stop: () => {}, reset: () => {},
  }) as Animated.CompositeAnimation);
  return () => act(() => finish({ finished: true }));
}

it.each(['overlay', 'done'])('M13 scrim then %s takes only one close', async (next) => {
  const { write } = await open('quantity', {}, false);
  type('5');
  const finish = holdExit();
  if (next === 'overlay') {
    const scrim = id('quantity', 'overlay');
    act(() => { scrim.click(); scrim.click(); });
  } else {
    click('quantity', 'overlay');
    click('quantity', 'done');
  }
  finish();
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
});

it('M14 opening another keypad saves the first', async () => {
  const write = vi.fn(() => null);
  render(<>
    <LinePopover kind="quantity" commit="close" lineName="Shirt" currency="EUR" value={2} onApply={write} />
    <LinePopover kind="price" commit="close" lineName="Mug" currency="EUR" value={800} onApply={write} />
    <PortalHost />
  </>);
  click('quantity', 'trigger');
  await screen.findByTestId('quantity-popover');
  type('5');
  click('price', 'trigger');
  await closed('quantity');
  expect(await screen.findByTestId('price-popover')).toBeTruthy();
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
});

it('M15 closeOpenKeypad saves the entry', async () => {
  const { write } = await open('quantity');
  type('5');
  act(() => { expect(closeOpenKeypad()).toBe(true); });
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
});

it('M16 moving focus outside saves and leaves focus there', async () => {
  const { write } = await open('quantity');
  type('5');
  const outside = screen.getByTestId('outside');
  act(() => outside.focus());
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
  expect(document.activeElement).toBe(outside);
});

it('M17 typing 1 and pressing trash removes without saving', async () => {
  const onRemove = vi.fn();
  const { write } = await open('quantity', { value: 1, onRemove });
  type('1');
  click('quantity', 'remove');
  await closed('quantity');
  expect(write).not.toHaveBeenCalled();
  expect(onRemove).toHaveBeenCalledTimes(1);
});

const propsOf = (node: Element, type: unknown) => findFiber(node, (fiber) => fiber.type === type)?.memoizedProps;
const classes = (node: Element, type: unknown) => String(propsOf(node, type)?.className ?? '').split(/\s+/);
const content = (kind: Kind) => screen.getByTestId(`${kind}-popover`);

it.each([
  ['M19', phone, wide, 'done'], ['M20', wide, phone, 'overlay'],
] as const)('%s keeps the draft across a turn', async (_, from, to, how) => {
  dimensions = from;
  const { write, turn } = await open('quantity');
  type('5');
  dimensions = to;
  turn();
  const panel = await screen.findByTestId('quantity-popover-panel');
  expect(!!propsOf(panel, SheetPanel)).toBe(to === phone);
  expect(id('quantity', 'qty-value').textContent).toBe('5');
  expect(write).not.toHaveBeenCalled();
  click('quantity', how);
  await closed('quantity');
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
});

it.each([['wide', wide, phone], ['phone', phone, wide]] as const)('M24 opened %s, turned, closed and turned back mid-animation: the first look does not return', async (_, from, to) => {
  dimensions = from;
  const { write, turn } = await open('quantity', {}, false);
  type('5');
  // Animations end at once in jsdom: hold both looks' exits.
  holdExit();
  dimensions = to;
  turn();
  click('quantity', 'done');
  // The look that was open at the close is still leaving.
  expect(screen.queryByTestId('quantity-popover')).not.toBeNull();
  dimensions = from;
  turn();
  expect(screen.queryByTestId('quantity-popover')).toBeNull();
  expect(write).toHaveBeenCalledExactlyOnceWith(5);
});

it('M21 two steps while pending then scrim writes just the two counts', async () => {
  let resolve!: (value: null) => void;
  const pending = new Promise<null>((done) => { resolve = done; });
  const write = vi.fn(() => pending);
  render(<><QuantityKeypad name="Shirt" value={2} onCommit={write} /><PortalHost /></>);
  click('count', 'trigger');
  await screen.findByTestId('count-popover');
  click('count', 'step-up');
  click('count', 'step-up');
  click('count', 'overlay');
  await closed('count');
  await act(async () => { resolve(null); await pending; });
  expect(write.mock.calls).toEqual([[3], [4]]);
});

it('M22 scrim saves the lit discount', async () => {
  const { write } = await open('price', { quickDiscounts: [5, 10, 15] });
  fireEvent.click(screen.getByTestId('price-discount-10'));
  click('price', 'overlay');
  await closed('price');
  expect(write).toHaveBeenCalledExactlyOnceWith(900);
});

it('M23 Android back discards a typed quantity', async () => {
  const platform = Platform as { OS: string };
  const original = platform.OS;
  platform.OS = 'android';
  const back = vi.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: vi.fn() });
  try {
    const { write } = await open('quantity');
    click('quantity', 'keypad-key-5');
    expect(id('quantity', 'qty-value').textContent).toBe('5');
    const [name, press] = back.mock.calls.at(-1)!;
    expect(name).toBe('hardwareBackPress');
    act(() => { expect(press()).toBe(true); });
    await closed('quantity');
    expect(write).not.toHaveBeenCalled();
  } finally { platform.OS = original; }
});

for (const [kind, commit, width] of [
  ['quantity', 'close', 'w-[146px]'], ['count', 'close', 'w-[146px]'], ['price', 'close', 'w-[194px]'],
  ['quantity', 'apply', 'w-64'], ['price', 'apply', 'w-64'],
] as const) {
  it(`L1 wide ${kind} ${commit} keeps its anchored panel`, async () => {
    dimensions = wide;
    const { panel } = await open(kind, { commit });
    expect(propsOf(content(kind), Popover.Content)?.className).toBe('z-50');
    expect(classes(panel, Animated.View)).toContain(width);
    expect(screen.queryByText('Done')).toBeNull();
    if (commit === 'close') expect(id(kind, 'done').querySelector('svg')).toBeTruthy();
    else expect(id(kind, 'apply')).toBeTruthy();
  });

  it(`L2 phone ${kind} ${commit} puts the display first in one scrollable sheet`, async () => {
    const { panel } = await open(kind, { commit });
    expect(propsOf(content(kind), Popover.Content)?.className).toBe(SHEET_PANEL_CLASS);
    expect(propsOf(panel, SheetPanel)?.content).toBe('scroll');
    expect(screen.getAllByTestId(`${kind}-popover-overlay`)).toHaveLength(1);
    expect(classes(id(kind, 'overlay'), Popover.Overlay)).toContain('bg-scrim');
    const row = id(kind, commit === 'apply' ? 'value' : kind === 'price' ? 'value-row' : 'steppers');
    expect(row.compareDocumentPosition(id(kind, 'keypad')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(classes(id(kind, 'keypad-key-1'), Pressable)).toContain('bg-muted');
    if (commit === 'close') {
      expect(panel.firstElementChild).toBe(row);
      expect(classes(panel, View)).toContain('gap-2');
      expect(classes(row, View)).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'border-border']));
      if (kind !== 'price') expect(classes(id(kind, 'step-up'), Pressable)).toContain('w-14');
    }
  });
}

it('L3 phone Done is one full-width filled button named Done', async () => {
  await open('quantity');
  const done = screen.getByRole('button', { name: 'Done' });
  expect(done).toBe(id('quantity', 'done'));
  expect(done.textContent).toBe('Done');
  expect(propsOf(done, Button)).toBeTruthy();
  expect(classes(done, Pressable)).toEqual(expect.arrayContaining(['bg-primary', 'w-full']));
});

it('L4 only the lit discount is pressed and filled', async () => {
  await open('price', { quickDiscounts: [5, 10, 15] });
  fireEvent.click(screen.getByTestId('price-discount-10'));
  for (const percent of [5, 10, 15]) {
    const key = screen.getByTestId(`price-discount-${percent}`);
    expect(key.getAttribute('aria-pressed')).toBe(String(percent === 10));
    expect(classes(key, Pressable)).toEqual(expect.arrayContaining(percent === 10
      ? ['bg-selected', 'border-selected'] : ['bg-transparent', 'border-border']));
  }
});

it('L5 the panel takes focus and immediate Enter closes without writing', async () => {
  const { write, panel } = await open('quantity');
  expect(document.activeElement).toBe(panel);
  fireEvent.keyDown(panel, { key: 'Enter' });
  await closed('quantity');
  expect(write).not.toHaveBeenCalled();
});

it.each([['quantity', 'Quantity for Shirt'], ['price', 'Price for Shirt'], ['count', 'Quantity for Shirt']] as const)(
  'L10 the %s sheet is a named dialog and its scrim is hidden from Tab and screen readers', async (kind, name) => {
    await open(kind);
    expect(screen.getByRole('dialog', { name }).contains(document.activeElement)).toBe(true);
    const scrim = id(kind, 'overlay');
    expect(scrim.getAttribute('tabindex')).toBe('-1');
    expect(scrim.getAttribute('aria-hidden')).toBe('true');
  });

it('L6 holding the opening Enter does not press Done', async () => {
  const { panel, write } = await open('quantity');
  fireEvent.keyDown(panel, { key: 'Enter', repeat: true });
  expect(id('quantity', 'panel')).toBe(panel);
  expect(write).not.toHaveBeenCalled();
});

it.each(['Escape', 'overlay'])('L7 %s closes only the keypad inside a dialog', async (how) => {
  const change = vi.fn();
  render(<>
    <Dialog open onOpenChange={change}>
      <DialogContent testID="outer">
        <DialogTitle>Cart</DialogTitle>
        <LinePopover kind="quantity" commit="close" lineName="Shirt" value={2} currency="EUR" onApply={() => null} />
      </DialogContent>
    </Dialog>
    <PortalHost />
  </>);
  fireEvent.click(await screen.findByTestId('quantity-popover-trigger'));
  const panel = await screen.findByTestId('quantity-popover-panel');
  if (how === 'Escape') fireEvent.keyDown(panel, { key: 'Escape' });
  else click('quantity', 'overlay');
  await closed('quantity');
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByTestId('outer')).toBeTruthy();
});

it('L8 silences checkout only while open', async () => {
  const checkout = vi.fn();
  let presses = 0;
  // 40 ms apart: two keys closer than 24 ms are a scan, and its rest is kept from the next test's trigger too.
  const shortcut = () => {
    vi.setSystemTime(Date.now() + 40 * ++presses);
    fireEvent.keyDown(window, { code: 'KeyP', key: 'p', altKey: true });
    vi.useRealTimers();
  };
  function Probe() {
    useShortcut('sale.checkout', checkout);
    return <LinePopover kind="quantity" commit="close" lineName="Shirt" currency="EUR" value={2} onApply={() => null} />;
  }
  render(<ShortcutProvider><Probe /><PortalHost /></ShortcutProvider>);
  click('quantity', 'trigger');
  await screen.findByTestId('quantity-popover');
  shortcut();
  expect(checkout).not.toHaveBeenCalled();
  click('quantity', 'overlay');
  await closed('quantity');
  shortcut();
  expect(checkout).toHaveBeenCalledTimes(1);
});

it('L9 the leaving sheet ignores presses on digits and Done', async () => {
  const { write, panel } = await open('quantity', {}, false);
  type('5');
  const finish = holdExit();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(getComputedStyle(content('quantity')).pointerEvents).toBe('none');
  click('quantity', 'keypad-key-7');
  click('quantity', 'done');
  finish();
  await closed('quantity');
  expect(write).not.toHaveBeenCalled();
});
