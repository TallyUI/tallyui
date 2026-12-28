import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MoneyFormatProvider, type MoneyFormat } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { QuantityKeypad, type QuantityKeypadProps } from '../sale/quantity-keypad';

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => { cleanup(); dimensions = wide; });

const PLACES = 'Use at most 6 decimal places.';
const TOO_LARGE = 'That number is too large. Nothing was changed.';
const comma: MoneyFormat = { position: 'right_space', thousandSeparator: '.', decimalSeparator: ',', symbol: '€' };

const click = (id: string) => fireEvent.click(screen.getByTestId(`count-popover-${id}`));
const key = (name: string) => fireEvent.keyDown(document, { key: name });
const type = (keys: string) => [...keys].forEach((name) => click(`keypad-key-${name === '.' ? 'decimal' : name}`));
const box = () => screen.getByTestId('count-popover-trigger-value').textContent;
const shown = () => within(screen.getByRole('dialog', { name: 'Quantity for Shirt' })).getByTestId('count-popover-qty-value').textContent;
const isOpen = () => screen.queryByTestId('count-popover-overlay') !== null;

function setup(initial: number, { commit = () => null, allowDecimal = true, format }:
  { commit?: QuantityKeypadProps['onCommit']; allowDecimal?: boolean; format?: MoneyFormat } = {}) {
  const onCommit = vi.fn(commit);
  const onRefused = vi.fn();
  const ui = (value: number) => <MoneyFormatProvider locale="en" format={format}>
    <QuantityKeypad name="Shirt" value={value} onCommit={onCommit} onRefused={onRefused} allowDecimal={allowDecimal} />
    <PortalHost />
  </MoneyFormatProvider>;
  const { rerender } = render(ui(initial));
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  return { onRefused, writes: () => onCommit.mock.calls.map(([quantity]) => quantity), update: (value: number) => rerender(ui(value)) };
}

it('K1: without allowDecimal there is no decimal key and a typed . or , is ignored', () => {
  const { writes } = setup(3, { allowDecimal: false, format: comma });
  expect(screen.queryByTestId('count-popover-keypad-key-decimal')).toBeNull();
  type('1');
  key('.');
  key(',');
  type('5');
  expect(shown()).toBe('15');
  click('done');
  expect(writes()).toEqual([15]);
});

it.each([['wide', 1280, 800], ['phone', 390, 844]])('K2: 0.5 is written on a %s window', async (_, width, height) => {
  dimensions = { ...wide, width, height };
  const { writes } = setup(3);
  await screen.findByTestId('count-popover-panel');
  type('0.5');
  expect(shown()).toBe('0.5');
  click('done');
  expect(writes()).toEqual([0.5]);
  expect(isOpen()).toBe(false);
});

it('K3: a lone decimal point writes nothing', () => {
  const { writes, onRefused } = setup(3);
  type('.');
  expect(shown()).toBe('0.');
  click('done');
  expect(isOpen()).toBe(false);
  expect(writes()).toEqual([]);
  expect(onRefused).not.toHaveBeenCalled();
});

it('K4: 2. is written as 2', () => {
  const { writes } = setup(3);
  type('2.');
  click('done');
  expect(writes()).toEqual([2]);
});

it.each(['0', '0.0'])('K5: %s over a stored 2.5 is written as 0', (typed) => {
  const { writes } = setup(2.5);
  expect(box()).toBe('2.5');
  type(typed);
  click('done');
  expect(writes()).toEqual([0]);
});

it('K6: six decimals are written', () => {
  const { writes } = setup(3);
  type('0.333333');
  click('done');
  expect(writes()).toEqual([0.333333]);
});

it('K7: a seventh decimal is refused whole, on Done and on a press outside', () => {
  const { writes, onRefused } = setup(3);
  type('0.3333333');
  click('done');
  expect(isOpen()).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe(PLACES);
  type('4');
  expect(shown()).toBe('4');
  expect(screen.queryByRole('alert')).toBeNull();
  type('.1234567');
  click('overlay');
  expect(isOpen()).toBe(false);
  expect(onRefused.mock.calls).toEqual([[PLACES]]);
  expect(writes()).toEqual([]);
});

it('K8: a barcode after 12. is refused whole', () => {
  const { writes, onRefused } = setup(3);
  type('12.9780201379624');
  click('done');
  expect(screen.getByRole('alert').textContent).toBe(PLACES);
  click('overlay');
  expect(writes()).toEqual([]);
  expect(onRefused).not.toHaveBeenCalled();
});

it.each(['9999999.5', '9999999.1234567'])('K9: %s is too large', (typed) => {
  const { writes } = setup(3);
  type(typed);
  click('done');
  expect(screen.getByRole('alert').textContent).toBe(TOO_LARGE);
  expect(writes()).toEqual([]);
});

it('K10: + twice from 0.1 leaves no float tail', () => {
  const { writes, update } = setup(0.1);
  click('step-up');
  update(1.1);
  click('step-up');
  expect(shown()).toBe('2.1');
  expect(writes()).toEqual([1.1, 2.1]);
  cleanup();
  // 0.14 + 1 is 1.1400000000000001 in floats.
  const tail = setup(0.14);
  click('step-up');
  expect(tail.writes()).toEqual([1.14]);
});

it('K11: + adds one to the typed number', () => {
  const { writes } = setup(0.3);
  type('0.1');
  click('step-up');
  expect(writes()).toEqual([1.1]);
});

it('K11: ArrowUp adds one to the typed number and leaves no float tail', () => {
  const { writes } = setup(0.3);
  type('0.14');
  key('ArrowUp');
  expect(writes()).toEqual([1.14]);
});

it('K12: − from 2.3 gives 1.3, also with ArrowDown', () => {
  const { writes } = setup(2.3);
  click('step-down');
  expect(writes()).toEqual([1.3]);
  cleanup();
  const arrow = setup(2.3);
  key('ArrowDown');
  expect(arrow.writes()).toEqual([1.3]);
});

it('K13: − from 0.5 stops at 0, where − is off', () => {
  const { writes, update } = setup(0.5);
  click('step-down');
  expect(writes()).toEqual([0]);
  update(0);
  expect(shown()).toBe('0');
  expect(screen.getByTestId('count-popover-step-down').getAttribute('aria-disabled')).toBe('true');
  click('step-down');
  key('ArrowDown');
  expect(writes()).toEqual([0]);
});

it.each(['.', ','])('K14: a comma store shows its separator and takes a typed %s', (pressed) => {
  const { writes } = setup(2.5, { format: comma });
  expect(box()).toBe('2,5');
  expect(shown()).toBe('2,5');
  expect(screen.getByTestId('count-popover-keypad-key-decimal').textContent).toBe(',');
  type('1');
  key(pressed);
  type('25');
  expect(shown()).toBe('1,25');
  click('done');
  expect(writes()).toEqual([1.25]);
});

it('K15: a step refused at once keeps the typed 0.5, still unsaved', () => {
  const { writes } = setup(3, { commit: (next) => next === 1.5 ? 'Refused' : null });
  type('0.5');
  click('step-up');
  expect(shown()).toBe('0.5');
  expect(screen.getByRole('alert').textContent).toBe('Refused');
  expect(writes()).toEqual([1.5]);
  click('done');
  expect(writes()).toEqual([1.5, 0.5]);
});
