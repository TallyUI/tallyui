import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBarcodeScanner } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { EntryKeypad } from '../product/entry-keypad';
import { LinePopover } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
// The keydown listeners now on window.
const live = new Set<unknown>();
beforeEach(() => {
  vi.useFakeTimers();
  live.clear();
  const { addEventListener: add, removeEventListener: remove } = window;
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => { if (args[0] === 'keydown') live.add(args[1]); add.apply(window, args); });
  vi.spyOn(window, 'removeEventListener').mockImplementation((...args: Parameters<typeof remove>) => { if (args[0] === 'keydown') live.delete(args[1]); remove.apply(window, args); });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const LONG = '4006381333931', ZEROS = '00000123', SHORT = '4711';
type Kind = 'price' | 'quantity';
type Hook = { minChars?: number; threshold?: number; enabled?: boolean };
const STORED = { price: 1250, quantity: 1 };

const id = (name: string) => screen.getByTestId(name);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** A real keydown at what has the focus. An Enter nothing prevented presses a focused button, as the browser does. */
function press(key: string, timeStamp?: number) {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  act(() => { target.dispatchEvent(event); });
  if (key === 'Enter' && !event.defaultPrevented && (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button')) fireEvent.click(target);
  return event;
}
/** A scanner in keyboard mode: a key every `gap` ms, then `end`. */
const scan = (code: string, gap = 4, end = ['Enter']) => [...code, ...end].map((key) => { const event = press(key); wait(gap); return event; });
function Hook({ onScan, ...hook }: Hook & { onScan: (code: string) => void }) {
  useBarcodeScanner({ onScan, ...hook });
  return null;
}
function setup(kind: Kind, commit: 'close' | 'apply', hooks: Record<string, Hook> = {}) {
  const onApply = vi.fn(() => null), onScan = vi.fn(), pressed = vi.fn();
  const tree = (now: typeof hooks, line = true) => <>
    {Object.entries(now).map(([key, hook]) => <Hook key={key} {...hook} onScan={onScan} />)}
    <button data-testid="other" onClick={pressed} />
    {line && <LinePopover kind={kind} lineName="Shirt" currency="EUR" value={STORED[kind]} commit={commit} onApply={onApply} />}
    <PortalHost />
  </>;
  const { rerender } = render(tree(hooks));
  const trigger = `${kind}-popover-trigger`;
  return {
    onApply, onScan, pressed,
    show: (now: typeof hooks, line?: boolean) => rerender(tree(now, line)),
    open() {
      act(() => id(trigger).focus());
      fireEvent.click(id(trigger));
      wait(300);
      expect(isOpen(kind)).toBe(true);
    },
  };
}
const isOpen = (kind: Kind | 'count') => screen.queryByTestId(`${kind}-popover-panel`) !== null;
const typed = () => id('quantity-popover-qty-value').textContent;

const ROWS: [string, string, Hook | undefined][] = [
  [LONG, 'no hook', undefined], [ZEROS, 'no hook', undefined],
  [LONG, 'the hook', {}], [ZEROS, 'the hook', {}], [SHORT, 'the hook at minChars 4', { minChars: 4 }],
];

describe.each([['K1', 'price', 'close'], ['K2', 'price', 'apply'], ['K3', 'quantity', 'close'], ['K4', 'quantity', 'apply']] as const)('%s cart %s, commit="%s"', (_k, kind, commit) => {
  describe.each(ROWS)('%s with %s', (code, _with, hook) => {
    it.each(['', '2'])('typed "%s" before: the scan closes the keypad and writes nothing', (before) => {
      const { open, onApply, onScan } = setup(kind, commit, hook && { hook });
      open();
      if (before) { press(before); wait(300); }
      const heard = vi.fn();
      document.addEventListener('keydown', heard);
      const events = scan(code);
      wait(1000);
      document.removeEventListener('keydown', heard);
      expect(isOpen(kind)).toBe(false);
      expect(onApply).not.toHaveBeenCalled();
      expect(id(`${kind}-popover-trigger-value`).textContent).toBe(kind === 'price' ? '€12.50' : '1');
      expect(document.activeElement).toBe(id(`${kind}-popover-trigger`));
      expect(onScan.mock.calls).toEqual(hook ? [[code]] : []);
      // The key that makes it a scan and all after it stop at the window.
      const least = hook?.minChars ?? 8;
      expect(events.slice(least - 1).every((event) => event.defaultPrevented)).toBe(true);
      expect(heard).toHaveBeenCalledTimes(hook ? 1 : least - 1);
    });
  });
  describe.each([['Enter', undefined], ['Tab', undefined], ['Enter', {}], ['Tab', {}]])('%s, hook %j', (end, hook) => {
    it.each([
      ['L1 00000123 with a slow first gap closes only on the end key', ZEROS],
      ['L2 seven fast digits close only on the end key', '4006381'],
    ])('%s', (_title, code) => {
      const { open, onApply, onScan } = setup(kind, commit, hook && { hook });
      open();
      scan(code.slice(0, 1), code === ZEROS ? 40 : 4, []);
      scan(code.slice(1), 4, []);
      expect(isOpen(kind)).toBe(true);
      expect(press(end).defaultPrevented).toBe(true);
      expect(isOpen(kind)).toBe(false);
      wait(1000);
      expect(onApply).not.toHaveBeenCalled();
      expect(onScan).not.toHaveBeenCalled();
      expect(id(`${kind}-popover-trigger-value`).textContent).toBe(kind === 'price' ? '€12.50' : '1');
    });
  });
});

it.each([['Enter', undefined], ['Tab', undefined], ['Enter', {}], ['Tab', {}]])('K5 the scanner\'s %s (hook %j) presses nothing, and an Enter 300 ms later opens the keypad', (end, hook) => {
  setup('price', 'close', hook && { hook }).open();
  // A slow scanner's last key still counts: the time runs from the key before it.
  scan(LONG, 4, []);
  wait(140);
  expect(press(end).defaultPrevented).toBe(true);
  wait(300);
  expect(isOpen('price')).toBe(false);
  expect(document.activeElement).toBe(id('price-popover-trigger'));
  press('Enter');
  wait(300);
  expect(isOpen('price')).toBe(true);
});

describe.each([undefined, {}])('K6 a person, hook %j', (hook) => {
  it.each([60, 40])('13 digits %i ms apart are typed, and Enter refuses them as today', (gap) => {
    const { open, onApply } = setup('quantity', 'close', hook && { hook });
    open();
    scan(LONG, gap, []);
    expect(typed()).toBe(LONG);
    wait(300);
    press('Enter');
    expect(within(id('quantity-popover')).getByRole('alert').textContent).toBe('That number is too large. Nothing was changed.');
    expect(onApply).not.toHaveBeenCalled();
  });
  it.each([60, 40])('8 digits %i ms apart are written on Enter', (gap) => {
    const { open, onApply } = setup('price', 'close', hook && { hook });
    open();
    scan(ZEROS, gap);
    wait(300);
    expect(onApply.mock.calls).toEqual([[12300]]);
    expect(isOpen('price')).toBe(false);
  });
});

/** How many keys of a burst it takes to close the keypad. */
function closesAt(open: () => void, gap = 4) {
  open();
  let count = 0;
  while (isOpen('quantity') && count < 20) { count++; scan('1', gap, []); }
  press('Escape');
  wait(300);
  return count;
}

it('K7 the shortest barcode closes it: 8 keys, or the hook\'s minChars', () => {
  const { open, show } = setup('quantity', 'close');
  open();
  // Slow typing before it does not count.
  scan('123', 60, []);
  wait(200);
  scan('4006381', 4, []);
  wait(300);
  expect(typed()).toBe('1234006381');
  press('Escape');
  expect(closesAt(open)).toBe(8);
  show({ a: {} });
  expect(closesAt(open)).toBe(8);
  show({ a: { minChars: 4 } });
  expect(closesAt(open)).toBe(4);
});

it.each([['price', undefined, 471100], ['quantity', undefined, 4711], ['price', {}, 400], ['quantity', {}, 4]] as const)('K8 known limit (#3378): %s, hook %j: Enter or Done writes %i', (kind, hook, written) => {
  const { open, onApply } = setup(kind, 'close', hook && { hook });
  open();
  scan(SHORT);
  wait(300);
  if (hook) fireEvent.click(id(`${kind}-popover-done`));
  expect(onApply.mock.calls).toEqual([[written]]);
});

it('K9 the rule is that of the hook enabled last, and the defaults when none is', () => {
  const { open, show } = setup('quantity', 'close');
  const off = { minChars: 4, enabled: false }, four = { minChars: 4 }, six = { minChars: 6 };
  for (const [hooks, keys, gap] of [
    [{ a: four }, 4], [{ a: off }, 8], [{ a: off, b: six }, 6], [{ a: four, b: six }, 4], [{ b: six }, 6],
    [{ b: { ...six, threshold: 60 } }, 6, 40], [{}, 8], [{}, 20, 40],
  ] as [Record<string, Hook>, number, number?][]) {
    show(hooks);
    expect(closesAt(open, gap), JSON.stringify(hooks)).toBe(keys);
  }
});

describe('K10 nothing is left behind', () => {
  it('after a scan', () => {
    setup('price', 'close').open();
    scan(LONG);
    wait(140);
    expect(live.size).toBe(1);
    wait(1000);
    expect([vi.getTimerCount(), live.size]).toEqual([0, 0]);
  });
  it('when the line is removed while the burst still runs, whose rest still presses nothing', () => {
    const { open, show, pressed } = setup('price', 'close');
    open();
    scan(LONG.slice(0, 3), 4, []);
    show({}, false);
    act(() => id('other').focus());
    expect(scan(LONG.slice(3)).every((event) => event.defaultPrevented)).toBe(true);
    expect(pressed).not.toHaveBeenCalled();
    wait(1000);
    expect([vi.getTimerCount(), live.size]).toEqual([0, 0]);
    press('Enter');
    expect(pressed).toHaveBeenCalledTimes(1);
  });
  it('when the keypad is closed without a scan', () => {
    setup('price', 'close').open();
    press('2');
    fireEvent.click(id('price-popover-done'));
    expect(press('7').defaultPrevented).toBe(true);
    wait(1000);
    expect([vi.getTimerCount(), live.size]).toEqual([0, 0]);
  });
});

it.each([[undefined, 100], [{}, 200]])('K11 a second scan right after the first (hook %j, %i ms) opens no keypad', (hook, pause) => {
  const { open, onApply } = setup('price', 'close', hook && { hook });
  open();
  scan(LONG);
  wait(pause);
  scan(ZEROS);
  wait(1000);
  expect(isOpen('price')).toBe(false);
  expect(onApply).not.toHaveBeenCalled();
});

it('L3 Enter writes six fast digits without a hook', () => {
  const { open, onApply } = setup('quantity', 'close');
  open();
  scan('400638');
  expect(onApply.mock.calls).toEqual([[400638]]);
});

it('L3 six fast digits and Enter with the hook leave the keypad open with the first digit', () => {
  setup('quantity', 'close', { hook: {} }).open();
  scan('400638');
  wait(300);
  expect(isOpen('quantity')).toBe(true);
  expect(typed()).toBe('4');
});

it('L4 Enter 200 ms after seven fast digits writes the quantity once', () => {
  const { open, onApply } = setup('quantity', 'close');
  open();
  scan('000012', 4, []);
  press('3');
  wait(200);
  press('Enter');
  expect(onApply.mock.calls).toEqual([[123]]);
});

it('L5 4711 and Enter close without writing when minChars is 5', () => {
  const { open, onApply } = setup('quantity', 'close', { hook: { minChars: 5 } });
  open();
  scan(SHORT);
  wait(1000);
  expect(isOpen('quantity')).toBe(false);
  expect(onApply).not.toHaveBeenCalled();
});

it('L6 a 300 ms pause after seven fast digits leaves all eight digits on the open keypad', () => {
  setup('quantity', 'close').open();
  scan('400638', 4, []);
  press('1');
  wait(300);
  press('3');
  expect(isOpen('quantity')).toBe(true);
  expect(typed()).toBe('40063813');
});

it('L7 Done after typing 2 lets a 7 through 60 ms later', () => {
  setup('quantity', 'close').open();
  press('2');
  fireEvent.click(id('quantity-popover-done'));
  expect(isOpen('quantity')).toBe(false);
  wait(60);
  expect(press('7').defaultPrevented).toBe(false);
});

it('L8 clicking the trigger 100 ms after a scan opens a keypad that takes the next digit', () => {
  setup('quantity', 'close').open();
  scan(LONG, 4, []);
  press('Enter');
  expect(isOpen('quantity')).toBe(false);
  wait(100);
  fireEvent.click(id('quantity-popover-trigger'));
  press('5');
  expect(typed()).toBe('5');
});

it('L9 Escape after two fast digits lets a 7 through 60 ms later', () => {
  setup('quantity', 'close').open();
  scan('23', 4, []);
  press('Escape');
  expect(isOpen('quantity')).toBe(false);
  wait(60);
  expect(press('7').defaultPrevented).toBe(false);
});

it('L10 a 200 ms threshold never closes the keypad with keys 180 ms apart', () => {
  const { open } = setup('quantity', 'close', { hook: { minChars: 6, threshold: 200 } });
  expect(closesAt(open, 180)).toBe(20);
});

describe.each([['Enter', undefined], ['Tab', undefined], ['Enter', {}], ['Tab', {}]])('%s, hook %j', (end, hook) => {
  it.each([[LONG, 4], [ZEROS, 40]])('L12 scanning %s with a first gap of %i ms closes the refund keypad without writing', (code, gap) => {
    const onCommit = vi.fn(() => null);
    render(<>
      {hook && <Hook {...hook} onScan={vi.fn()} />}
      <QuantityKeypad name="Shirt" value={1} onCommit={onCommit} />
      <PortalHost />
    </>);
    const trigger = id('count-popover-trigger');
    act(() => trigger.focus());
    fireEvent.click(trigger);
    wait(300);
    expect(isOpen('count')).toBe(true);
    scan(code.slice(0, 1), gap, []);
    scan(code.slice(1), 4, [end]);
    wait(1000);
    expect(isOpen('count')).toBe(false);
    expect(onCommit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });
});

it.each([
  ['400638', 4, 'Enter', {}],
  ['400638', 4, 'Tab', {}],
  ['400638', 4, 'Tab', undefined],
  ['4006381', 40, 'Enter', {}],
])('L13 %s with a first gap of %i ms, %s and Enter closes only on the second end key (hook %j)', (code, gap, end, hook) => {
  const { open, onApply } = setup('quantity', 'close', hook && { hook });
  open();
  scan(code.slice(0, 1), gap, []);
  scan(code.slice(1), 4, [end]);
  expect(isOpen('quantity')).toBe(true);
  expect(press('Enter').defaultPrevented).toBe(true);
  expect(isOpen('quantity')).toBe(false);
  wait(1000);
  expect(onApply).not.toHaveBeenCalled();
});

function interruptedScan(key: string) {
  scan('0', 10, []);
  scan('012', 50, [key]);
  scan('345', 50, []);
  press('Enter');
  wait(300);
}

it.each([['Backspace', 1345], ['Shift', 12345]])('L14 without a hook, 0012, %s, 345 and Enter writes %i once', (key, value) => {
  const { open, onApply } = setup('quantity', 'close');
  open();
  interruptedScan(key);
  expect(onApply.mock.calls).toEqual([[value]]);
});

it.each(['Backspace', 'Shift'])('L14 with the hook, 0012, %s, 345 and Enter leaves the keypad open without writing', (key) => {
  const { open, onApply } = setup('quantity', 'close', { hook: {} });
  open();
  interruptedScan(key);
  expect(isOpen('quantity')).toBe(true);
  expect(onApply).not.toHaveBeenCalled();
});

it('a keypad that closes on a refused key keeps the rest of the burst from its trigger', () => {
  const onClose = vi.fn();
  render(<><EntryKeypad kind="count" testID="entry" label="Stock" text="5" rest="5" places={0} busy={false}
    onOpen={vi.fn()} onText={() => false} onClose={onClose} /><PortalHost /></>);
  act(() => id('entry').focus());
  fireEvent.click(id('entry'));
  wait(300);
  expect(scan(LONG).slice(1).every((event) => event.defaultPrevented)).toBe(true);
  wait(1000);
  expect(onClose.mock.calls).toEqual([[true]]);
  expect(screen.queryByTestId('entry-value')).toBeNull();
  expect(document.activeElement).toBe(id('entry'));
});

it('K8 a refused digit keeps the rest of a delayed scan from pressing the trigger', () => {
  const onOpen = vi.fn(), onClose = vi.fn();
  render(<><EntryKeypad kind="count" testID="entry" label="Stock" text="5" rest="5" places={0} busy={false}
    onOpen={onOpen} onText={() => false} onClose={onClose} /><PortalHost /></>);
  act(() => id('entry').focus());
  fireEvent.click(id('entry'));
  wait(300);
  wait(1);
  const start = performance.now();
  wait(200);
  const events = [...LONG, 'Enter'].map((key, index) => {
    wait(30);
    return press(key, start + index * 4);
  });
  expect(events.slice(1).every((event) => event.defaultPrevented)).toBe(true);
  wait(1000);
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onClose.mock.calls).toEqual([[true]]);
  expect(screen.queryByTestId('entry-value')).toBeNull();
  expect(document.activeElement).toBe(id('entry'));
});
