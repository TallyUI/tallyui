import { Activity, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { EntryKeypad } from '../product/entry-keypad';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { SheetPanel } from '../ui/sheet';
import { findFiber } from './fiber';

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
const phone = { ...wide, width: 390, height: 740 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  dimensions = wide;
});

const id = (part: string) => screen.getByTestId('entry-' + part);
const click = (part: string) => fireEvent.click(id(part));
const value = () => id('value').textContent;
const disabled = (direction: string) => id('step-' + direction).getAttribute('aria-disabled') === 'true';
const key = (key: string) => fireEvent.keyDown(document, { key });
const closed = () => waitFor(() => expect(screen.queryByTestId('entry-panel')).toBeNull());

async function setup({ initial = '12', price = false, separator = '.', busy = false, accept = true, reduced = true } = {}) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const onText = vi.fn((_text: string) => accept);
  const onClose = vi.fn();
  const onOpen = vi.fn();
  let outside!: (text: string) => void;
  function Host() {
    const [text, setText] = useState(initial);
    const [reading, setReading] = useState(busy);
    outside = setText;
    return <EntryKeypad kind={price ? 'price' : 'count'} testID="entry" label="Amount" text={text} rest={text}
      places={price ? 2 : 0} separator={separator} busy={reading} onOpen={onOpen} onClose={onClose}
      onText={(next) => {
        if (!onText(next)) return false;
        setReading(false);
        setText(next);
        return true;
      }} />;
  }
  const tree = (state: 'visible' | 'hidden' | 'gone' = 'visible') => <>
    {state !== 'gone' && <Activity mode={state}><Host /></Activity>}
    <EntryKeypad kind="count" testID="other" label="Other" text="0" rest="0" places={0} busy={false}
      onOpen={vi.fn()} onText={() => true} onClose={vi.fn()} />
    <button data-testid="outside" />
    <PortalHost />
  </>;
  const { rerender } = render(tree());
  fireEvent.click(screen.getByTestId('entry'));
  await screen.findByTestId('entry-panel');
  expect(onOpen).toHaveBeenCalledTimes(1);
  return { onText, onClose, change: (text: string) => act(() => outside(text)),
    show: (state?: Parameters<typeof tree>[0]) => rerender(tree(state)) };
}

it('K1 the first digit replaces and the second appends', async () => {
  await setup();
  click('keypad-key-3');
  expect(value()).toBe('3');
  click('keypad-key-4');
  expect(value()).toBe('34');
});

it('K2 backspace edits immediately, down to blank', async () => {
  await setup();
  key('Backspace');
  expect(value()).toBe('1');
  click('keypad-key-backspace');
  expect(value()).toBe('');
  expect(disabled('down')).toBe(true);
  key('ArrowUp');
  expect(value()).toBe('1');
});

it.each(['.', ','])('K3 price backspace and %s in a comma format', async (decimal) => {
  await setup({ initial: '12,50', price: true, separator: ',' });
  key('Backspace');
  expect(value()).toBe('12,5');
  click('done');
  await closed();
  fireEvent.click(screen.getByTestId('entry'));
  await screen.findByTestId('entry-panel');
  key(decimal);
  key('5');
  expect(value()).toBe(decimal + '5');
});

it.each(['.', ','])('Q11 a fresh %s shows alone and a digit continues it, typed and pressed', async (separator) => {
  const { change } = await setup({ initial: '17', price: true, separator });
  const point = [() => key(separator), () => click('keypad-key-decimal')];
  const five = [() => key('5'), () => click('keypad-key-5')];
  for (const first of point) for (const second of five) {
    change('17');
    first();
    expect(value()).toBe(separator);
    second();
    expect(value()).toBe(separator + '5');
  }
});

it('K4 a third decimal reaches the cell', async () => {
  await setup({ price: true });
  for (const digit of '1.234') key(digit);
  expect(value()).toBe('1.234');
});

it('K5 three steps only edit and the next digit replaces', async () => {
  const { onText, onClose } = await setup();
  act(() => { for (let i = 0; i < 3; i++) id('step-up').click(); });
  expect(onText.mock.calls).toEqual([['13'], ['14'], ['15']]);
  expect(onClose).not.toHaveBeenCalled();
  key('6');
  expect(value()).toBe('6');
  key('ArrowDown');
  expect(value()).toBe('5');
});

it('K6 down stops at zero, up works below zero, invalid counts disable both', async () => {
  const { change, onText } = await setup({ initial: '0' });
  expect(disabled('down')).toBe(true);
  key('ArrowDown');
  change('-3');
  expect(disabled('down')).toBe(true);
  click('step-up');
  expect(value()).toBe('-2');
  for (const invalid of ['1.5', '9007199254740992']) {
    change(invalid);
    expect(disabled('up')).toBe(true);
    expect(disabled('down')).toBe(true);
    key('ArrowUp');
  }
  expect(onText).toHaveBeenCalledExactlyOnceWith('-2');
});

it('K7 busy disables both steps until a digit is typed', async () => {
  const { onText } = await setup({ busy: true });
  expect(disabled('up')).toBe(true);
  expect(disabled('down')).toBe(true);
  key('ArrowUp');
  expect(onText).not.toHaveBeenCalled();
  key('7');
  expect(value()).toBe('7');
  expect(disabled('up')).toBe(false);
  expect(disabled('down')).toBe(false);
});

it.each(['done', 'Enter', 'overlay', 'leave', 'other', 'Escape', 'both'])('K8 closes once on %s', async (how) => {
  const { onClose } = await setup();
  const leave = () => screen.getByTestId('outside').focus();
  if (how === 'leave') act(leave);
  else if (how === 'both') act(() => { id('done').click(); leave(); });
  else if (how === 'other') fireEvent.click(screen.getByTestId('other'));
  else if (how === 'Enter' || how === 'Escape') key(how);
  else click(how);
  await closed();
  expect(onClose).toHaveBeenCalledExactlyOnceWith(how === 'Escape');
});

it('K9 a refused key discards once', async () => {
  const { onClose } = await setup({ accept: false });
  key('4');
  await closed();
  expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
});

it('K10 an outside change starts a new number', async () => {
  const { change } = await setup();
  key('4');
  change('95');
  expect(value()).toBe('95');
  key('1');
  expect(value()).toBe('1');
});

it.each(['gone', 'hidden'] as const)('K11 %s while open releases the place without a close', async (state) => {
  const { onClose, show } = await setup();
  key('3');
  show(state);
  fireEvent.click(screen.getByTestId('other'));
  await screen.findByTestId('other-panel');
  expect(onClose).not.toHaveBeenCalled();
});

it.each([true, false])('K12 minus starts a new entry (price %s)', async (price) => {
  await setup({ initial: '5', price });
  key('-');
  expect(value()).toBe('-');
  key('-');
  expect(value()).toBe('--');
});

it.each([wide, phone])('K13 named keypad at $width with the overlay outside the tab order', async (size) => {
  dimensions = size;
  await setup();
  expect(screen.getByRole('button', { name: 'Amount: 12' })).toBe(screen.getByTestId('entry'));
  expect(screen.getByRole('dialog', { name: 'Amount' }).contains(document.activeElement)).toBe(true);
  expect(!!findFiber(id('panel'), (fiber) => fiber.type === SheetPanel)).toBe(size === phone);
  expect(id('overlay').getAttribute('tabindex')).toBe('-1');
  expect(id('overlay').getAttribute('aria-hidden')).toBe('true');
});

it('K14 turning back and forth during exit never brings back the old look', async () => {
  const { show, onClose } = await setup({ reduced: false });
  vi.spyOn(Animated, 'parallel').mockImplementation(() => ({
    start: () => {}, stop: () => {}, reset: () => {},
  }) as Animated.CompositeAnimation);
  dimensions = phone;
  show();
  click('done');
  expect(screen.getAllByTestId('entry-panel')).toHaveLength(1);
  dimensions = wide;
  show();
  expect(screen.queryByTestId('entry-panel')).toBeNull();
  dimensions = phone;
  show();
  expect(screen.queryAllByTestId('entry-panel').length).toBeLessThanOrEqual(1);
  expect(onClose).toHaveBeenCalledExactlyOnceWith(false);
});

it('K15 both keys count before the render', async () => {
  await setup();
  act(() => { key('4'); key('2'); });
  expect(value()).toBe('42');
});

it('R17 a keyboard digit replaces a lone zero', async () => {
  await setup();
  key('0');
  expect(value()).toBe('0');
  key('5');
  expect(value()).toBe('5');
});

it('R18 the focused step button keeps Space but a digit still types', async () => {
  await setup();
  key('4');
  const up = id('step-up');
  act(() => up.focus());
  expect(document.activeElement).toBe(up);
  fireEvent.keyDown(up, { key: ' ' });
  expect(value()).toBe('4');
  fireEvent.keyDown(up, { key: '2' });
  expect(value()).toBe('42');
  // An enabled button stops its own Space before the document hears it; a disabled one does not.
  key('.');
  expect(disabled('up')).toBe(true);
  fireEvent.keyDown(id('step-up'), { key: ' ' });
  expect(value()).toBe('42.');
});

it.each(['-3', '5-'])('R19 a count shows each key of %s as typed', async (text) => {
  await setup({ initial: '9' });
  key(text[0]);
  expect(value()).toBe(text[0]);
  key(text[1]);
  expect(value()).toBe(text);
});

it('N7 a lone minus disables both steps and Backspace blanks it', async () => {
  await setup({ initial: '9' });
  key('-');
  expect(value()).toBe('-');
  expect(disabled('up')).toBe(true);
  expect(disabled('down')).toBe(true);
  key('Backspace');
  expect(value()).toBe('');
});

it('N8 a space on a blank count is not typed', async () => {
  await setup();
  key('4');
  key('Backspace');
  expect(value()).toBe('');
  key(' ');
  key('7');
  expect(value()).toBe('7');
});

it('R20 blocks the checkout shortcut only while open', async () => {
  const checkout = vi.fn();
  const shortcut = () => fireEvent.keyDown(window, { code: 'KeyP', key: 'p', altKey: true });
  function Probe() {
    useShortcut('sale.checkout', checkout);
    return <EntryKeypad kind="count" testID="entry" label="Amount" text="9" rest="9" places={0} busy={false}
      onOpen={vi.fn()} onText={() => true} onClose={vi.fn()} />;
  }
  render(<ShortcutProvider><Probe /><PortalHost /></ShortcutProvider>);
  fireEvent.click(screen.getByTestId('entry'));
  await screen.findByTestId('entry-panel');
  shortcut();
  expect(checkout).not.toHaveBeenCalled();
  click('done');
  await closed();
  shortcut();
  expect(checkout).toHaveBeenCalledTimes(1);
});

it('R23 AltGraph types a character even with Ctrl and Alt set', async () => {
  await setup({ price: true });
  key('4');
  fireEvent.keyDown(document, { key: '@', ctrlKey: true, altKey: true, modifierAltGraph: true });
  expect(value()).toBe('4@');
});

it('ignores composing keys and key code 229', async () => {
  await setup();
  fireEvent.keyDown(document, { key: '4', isComposing: true });
  fireEvent.keyDown(document, { key: '2', keyCode: 229 });
  expect(value()).toBe('12');
});
