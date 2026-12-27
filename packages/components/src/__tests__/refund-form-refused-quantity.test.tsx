import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import type { Button } from '../ui/button';
import { quantityBox } from './refund-quantity';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

// Every render's Confirm and refund buttons, for the tests that press one the screen no longer offers.
const confirmButtons: ComponentProps<typeof Button>[] = [];
const submitButtons: ComponentProps<typeof Button>[] = [];
vi.mock('../ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/button')>();
  return { ...actual, Button: (props: ComponentProps<typeof Button>) => {
    if (props.testID === 'refund-confirm') confirmButtons.push(props);
    if (props.testID === 'refund-submit') submitButtons.push(props);
    return <actual.Button {...props} />;
  } };
});

// 4.00 a shirt and 6.00 a mug, tax included. `leaving` keeps that many shirts to refund after the store's earlier refunds.
const fixture = {
  lines: [
    { id: 'a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'b', name: 'Mug', quantity: 2, totalMinor: 1000, taxMinor: 200 },
  ],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 2400,
};
const leaving = (left: number) => left === 3 ? { refunds: [], refundedMinor: 0 }
  : { refunds: [{ lines: [{ orderLineId: 'a', quantity: 3 - left }] }], refundedMinor: (3 - left) * 400 };
const layouts = ['table', 'stacked'] as const;
const unit = { a: 400, b: 600 };
const names = { a: 'Shirt', b: 'Mug' };
type LineId = keyof typeof unit;
const TOO_LARGE = 'That number is too large. Nothing was changed.';

beforeEach(() => { confirmButtons.length = submitButtons.length = 0; render(<PortalHost />); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const click = (id: string) => fireEvent.click(screen.getByTestId(`count-popover-${id}`));
const type = (digits: string) => [...digits].forEach((digit) => click(`keypad-key-${digit}`));
const isOpen = () => screen.queryByTestId('count-popover-overlay') !== null;
const open = (id: LineId) => { fireEvent.click(quantityBox(id)); expect(isOpen()).toBe(true); };
const done = () => { click('done'); expect(isOpen()).toBe(false); };
const enter = (id: LineId, digits: string) => { open(id); type(digits); done(); };
const lineError = (id: LineId) => screen.queryByTestId(`refund-qty-error-${id}`)?.textContent;
const keypadError = () => within(screen.getByTestId('count-popover-panel')).queryByRole('alert')?.textContent;
const amountOf = (id: LineId) => screen.getByTestId(`refund-line-amount-${id}`).textContent;
const total = () => screen.getByTestId('refund-total').textContent;
const submitDisabled = () => screen.getByTestId('refund-submit').getAttribute('aria-disabled') === 'true'
  || (screen.getByTestId('refund-submit') as HTMLButtonElement).disabled;
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const dialogOpen = () => screen.queryByRole('alertdialog') !== null;

function setup({ left = 3, chosen = {}, ...first }: { left?: number; chosen?: Partial<Record<LineId, number>> } & Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  // Any selection reported while the form says a line asks for too much.
  const reportedBlocked: RefundSelection[] = [];
  const onSelectionChange = vi.fn((selection: RefundSelection) => {
    if (screen.queryByTestId('refund-invalid')?.textContent?.includes(' of ')) reportedBlocked.push(selection);
  });
  let props: RefundFormProps = {
    ...fixture, ...leaving(left), lineLayout: 'table', onConfirm, onCancel: vi.fn(), onSelectionChange, ...first,
  };
  const { rerender } = render(<RefundForm {...props} />);
  const set = (change: Partial<RefundFormProps>) => { props = { ...props, ...change }; rerender(<RefundForm {...props} />); };
  // The reason is filled in, so only the quantities decide whether the refund can be sent.
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  for (const [id, quantity] of Object.entries(chosen)) enter(id as LineId, String(quantity));
  return { onConfirm: props.onConfirm as typeof onConfirm, onSelectionChange, reportedBlocked, set, setLeft: (now: number) => set(leaving(now)) };
}
type Form = ReturnType<typeof setup>;

/** The refused number stays in the box and nothing can be refunded: `left` is what the message says is left. */
function blocked({ reportedBlocked, onConfirm }: Form, id: LineId, quantity: number, left: number) {
  expect(quantityBox(id).textContent).toBe(String(quantity));
  const message = `Only ${left} left to refund.`;
  expect(lineError(id)).toBe(message);
  expect(screen.getByTestId(`refund-qty-error-${id}`).getAttribute('role')).toBe('alert');
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${left} of ${names[id]}.`);
  expect(submitDisabled()).toBe(true);
  expect(screen.getByTestId('refund-submit').textContent).toBe('Process Refund');
  expect(total()).toBe(eur(0));
  expect(amountOf(id)).toBe('0.00');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(dialogOpen()).toBe(false);
  // The caller was told neither the refused number nor what is left in its place.
  expect(reportedBlocked).toEqual([]);
  expect(onConfirm).not.toHaveBeenCalled();
}

/** Each line's box and amount, no message, and the total of them. */
function allowed(quantities: Record<LineId, number>) {
  for (const id of ['a', 'b'] as const) {
    expect(quantityBox(id).textContent).toBe(String(quantities[id]));
    expect(amountOf(id)).toBe(((quantities[id] * unit[id]) / 100).toFixed(2));
    expect(lineError(id)).toBeUndefined();
  }
  expect(total()).toBe(eur(quantities.a * unit.a + quantities.b * unit.b));
  expect(submitDisabled()).toBe(quantities.a + quantities.b === 0);
}

const selected = (quantities: Partial<Record<LineId, number>>) =>
  Object.entries(quantities).map(([orderLineId, quantity]) => ({ orderLineId, quantity, restock: true }));

/** Sends the refund and checks the whole payload, and that the caller was last told the same lines. */
async function sends({ onConfirm, onSelectionChange }: Form, quantities: Partial<Record<LineId, number>>, totalMinor: number) {
  expect(onSelectionChange.mock.lastCall![0].lines).toStrictEqual(selected(quantities));
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe(`Refund ${eur(totalMinor)} for Order #1042?`);
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toStrictEqual({
    lines: selected(quantities), shippingMinor: 0, adjustmentMinor: 0, totalMinor, destination: 'cash', reason: 'Damaged',
  });
}

/** R1's state: 1 was chosen, then 5 was typed with 3 left. */
function refusedFive(first: Parameters<typeof setup>[0] = {}) {
  const form = setup({ chosen: { a: 1 }, ...first });
  enter('a', '5');
  return form;
}

it.each(layouts)('R1: a typed quantity above what is left stays in the box and blocks the refund (%s)', (lineLayout) => {
  const form = setup({ chosen: { a: 1 }, lineLayout });
  const reported = form.onSelectionChange.mock.calls.length;
  enter('a', '5');
  blocked(form, 'a', 5, 3);
  expect(form.onSelectionChange).toHaveBeenCalledTimes(reported);
  // The message keeps its place: under the table's row, last in the stacked line.
  const row = screen.getByTestId('refund-line-a');
  const error = screen.getByTestId('refund-qty-error-a');
  expect(lineLayout === 'table' ? row.nextElementSibling : row.lastElementChild).toBe(error);
});

it.each([
  ['a press outside', () => click('overlay')],
  ['Enter', () => fireEvent.keyDown(document.activeElement!, { key: 'Enter' })],
  ['the focus moving away', () => act(() => screen.getByTestId('refund-reason').focus())],
])('R2: %s keeps the refused number too', (_, close) => {
  const form = setup({ chosen: { a: 1 } });
  open('a');
  fireEvent.keyDown(document.activeElement!, { key: '5' });
  close();
  expect(isOpen()).toBe(false);
  blocked(form, 'a', 5, 3);
});

it('R3: a smaller number within the limit is sent', async () => {
  const form = refusedFive();
  enter('a', '2');
  allowed({ a: 2, b: 0 });
  await sends(form, { a: 2 }, 800);
});

it('R4: the quantity from before the refusal can be typed again', async () => {
  const form = refusedFive();
  enter('a', '1');
  allowed({ a: 1, b: 0 });
  await sends(form, { a: 1 }, 400);
});

it('R5: zero takes the line off the refund', () => {
  const form = refusedFive();
  enter('a', '0');
  allowed({ a: 0, b: 0 });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Choose something to refund.');
  expect(form.onSelectionChange.mock.lastCall![0].lines).toEqual([]);
});

it('R6: minus steps down from the refused number', async () => {
  const form = refusedFive();
  open('a');
  click('step-down');
  expect(keypadError()).toBeUndefined();
  blocked(form, 'a', 4, 3);
  click('step-down');
  expect(keypadError()).toBeUndefined();
  allowed({ a: 3, b: 0 });
  done();
  await sends(form, { a: 3 }, 1200);
});

it('R7: plus on a refused number is refused in the open keypad', () => {
  const form = refusedFive();
  open('a');
  click('step-up');
  expect(isOpen()).toBe(true);
  expect(keypadError()).toBe('Only 3 left to refund.');
  blocked(form, 'a', 5, 3);
  done();
  blocked(form, 'a', 5, 3);
});

it('R7: plus that only returns to the number in the box is no higher number', () => {
  const form = refusedFive();
  open('a');
  type('4');
  click('step-up');
  expect(keypadError()).toBeUndefined();
  done();
  blocked(form, 'a', 5, 3);
});

it.each([['R8: a higher', 7], ['R9: a lower', 4]])('%s number above the limit replaces the refused one', (_, quantity) => {
  const form = refusedFive();
  enter('a', String(quantity));
  blocked(form, 'a', quantity, 3);
});

it('R10: Escape keeps the refused number', () => {
  const form = refusedFive();
  open('a');
  type('2');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(isOpen()).toBe(false);
  blocked(form, 'a', 5, 3);
});

it('R11: plus past the limit changes nothing and leaves no message', async () => {
  const form = setup({ chosen: { a: 3 } });
  open('a');
  click('step-up');
  expect(isOpen()).toBe(true);
  expect(keypadError()).toBe('Only 3 left to refund.');
  allowed({ a: 3, b: 0 });
  done();
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

it("R12: a refused line leaves the other line's quantity and amount alone", () => {
  const form = setup({ chosen: { a: 1 } });
  enter('b', '5');
  blocked(form, 'b', 5, 2);
  expect(quantityBox('a').textContent).toBe('1');
  expect(amountOf('a')).toBe('4.00');
  expect(lineError('a')).toBeUndefined();
});

it('R13: an accepted quantity on another line does not lift the block', async () => {
  const form = refusedFive();
  enter('b', '2');
  blocked(form, 'a', 5, 3);
  expect(quantityBox('b').textContent).toBe('2');
  expect(amountOf('b')).toBe('12.00');
  expect(lineError('b')).toBeUndefined();
  enter('a', '1');
  allowed({ a: 1, b: 2 });
  await sends(form, { a: 1, b: 2 }, 1600);
});

it("R14: another till's refund blocks a quantity that is now too high", () => {
  const form = setup({ chosen: { a: 3 } });
  const reported = form.onSelectionChange.mock.calls.length;
  form.setLeft(1);
  blocked(form, 'a', 3, 1);
  expect(form.onSelectionChange).toHaveBeenCalledTimes(reported);
});

it('R15: a refund taken back allows the quantity again', async () => {
  const form = setup({ chosen: { a: 3 } });
  form.setLeft(1);
  form.setLeft(3);
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

it('R16: with nothing left the box still opens, so the quantity can go to 0', () => {
  const form = setup({ chosen: { a: 2 } });
  form.setLeft(0);
  blocked(form, 'a', 2, 0);
  expect(quantityBox('a').getAttribute('aria-disabled')).not.toBe('true');
  enter('a', '0');
  allowed({ a: 0, b: 0 });
  expect(quantityBox('a').getAttribute('aria-disabled')).toBe('true');
});

it('R16: a refused line is no part of the refund that empties the order', () => {
  // The mugs take all that is left, but the shirts still ask for 2 of 0: the order's rounding goes back with the corrected refund only.
  const form = setup({ chosen: { a: 2, b: 2 }, cashRoundingMinor: 2 });
  form.setLeft(0);
  blocked(form, 'a', 2, 0);
  expect(screen.queryByTestId('refund-rounding')).toBeNull();
  enter('a', '0');
  expect(screen.getByTestId('refund-rounding')).toBeTruthy();
  expect(total()).toBe(eur(1202));
});

it('R17: the limit is the one at the commit, not at the opening', () => {
  const form = setup({ chosen: { a: 1 } });
  open('a');
  type('2');
  form.setLeft(1);
  done();
  blocked(form, 'a', 2, 1);
});

it('R18: a line with nothing left and nothing chosen opens nothing', () => {
  setup({ left: 0 });
  expect(quantityBox('a').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(quantityBox('a'));
  expect(isOpen()).toBe(false);
  allowed({ a: 0, b: 0 });
});

it("R19: another till's refund closes the confirm step, and the correction does not open it again", async () => {
  const form = setup({ chosen: { a: 3 } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(dialogOpen()).toBe(true);
  form.setLeft(1);
  expect(dialogOpen()).toBe(false);
  blocked(form, 'a', 3, 1);
  enter('a', '1');
  expect(dialogOpen()).toBe(false);
  expect(form.onConfirm).not.toHaveBeenCalled();
  allowed({ a: 1, b: 0 });
  await sends(form, { a: 1 }, 400);
});

it('R19: a press that reaches Confirm as the line goes over the limit sends nothing', async () => {
  const form = setup({ chosen: { a: 3 } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  confirmButtons.length = 0;
  form.setLeft(1);
  // The render that saw the limit while the step was still open: its button is disabled, and its press is a no-op as well.
  const pressed = confirmButtons[0]!;
  expect(pressed.disabled).toBe(true);
  await act(async () => { await (pressed.onPress as unknown as () => Promise<void>)(); });
  expect(form.onConfirm).not.toHaveBeenCalled();
});

it('R20: the refund being sent does not block itself when it arrives in `refunds`', async () => {
  let answer!: () => void;
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => { answer = resolve; }));
  const form = setup({ chosen: { a: 2 }, onConfirm });
  const reported = form.onSelectionChange.mock.calls.length;
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  form.setLeft(1);
  expect(dialogOpen()).toBe(true);
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe(`Refund ${eur(800)} for Order #1042?`);
  expect(screen.getByTestId('refund-confirm').textContent).toBe('Refunding…');
  expect(quantityBox('a').textContent).toBe('2');
  expect(amountOf('a')).toBe('8.00');
  expect(total()).toBe(eur(800));
  expect(lineError('a')).toBeUndefined();
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  expect(form.onSelectionChange).toHaveBeenCalledTimes(reported);
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await act(async () => { answer(); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(dialogOpen()).toBe(false);
  // Answered: from here the arrived refund counts, so the same two shirts cannot be sent again.
  expect(lineError('a')).toBe('Only 1 left to refund.');
  expect(submitDisabled()).toBe(true);
});

it('R21: a ready quote for the older selection does not enable the button', () => {
  const form = setup({ chosen: { a: 1 } });
  const { selectionKey } = form.onSelectionChange.mock.lastCall![0];
  form.set({ quote: { selectionKey, status: 'ready', totalMinor: 400, lines: [{ orderLineId: 'a', quantity: 1, netMinor: 333, taxMinor: 67, stockOnly: false }] } });
  expect(submitDisabled()).toBe(false);
  const reported = form.onSelectionChange.mock.calls.length;
  enter('a', '5');
  blocked(form, 'a', 5, 3);
  expect(form.onSelectionChange).toHaveBeenCalledTimes(reported);
});

it.each([['table', 'stacked'], ['stacked', 'table']] as const)('R22: the refused number survives the change from %s to %s', (from, to) => {
  const form = refusedFive({ lineLayout: from });
  form.set({ lineLayout: to });
  blocked(form, 'a', 5, 3);
});

it("R23: the keypad's own refusal shows under the line until a quantity is accepted", async () => {
  const form = setup({ chosen: { a: 1 } });
  open('a');
  type('9780201379624');
  click('overlay');
  expect(isOpen()).toBe(false);
  expect(quantityBox('a').textContent).toBe('1');
  expect(amountOf('a')).toBe('4.00');
  expect(lineError('a')).toBe(TOO_LARGE);
  enter('a', '2');
  allowed({ a: 2, b: 0 });
  await sends(form, { a: 2 }, 800);
});

it('R23: a step refused in the keypad is not kept when a too large number then closes it', () => {
  setup({ chosen: { a: 3 } });
  open('a');
  click('step-up');
  type('9780201379624');
  click('overlay');
  expect(quantityBox('a').textContent).toBe('3');
  expect(lineError('a')).toBe(TOO_LARGE);
});

it('R24: Enter on a too large number shows the refusal in the open keypad', () => {
  setup({ chosen: { a: 1 } });
  open('a');
  type('9780201379624'); // on the screen's keys: this many from a keyboard with no pause is a scan, and that closes the keypad
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  expect(isOpen()).toBe(true);
  expect(keypadError()).toBe(TOO_LARGE);
  expect(quantityBox('a').textContent).toBe('1');
  expect(lineError('a')).toBeUndefined();
  done();
  allowed({ a: 1, b: 0 });
});

// Lap 2: a step refused with digits typed.
const LEFT_3 = 'Only 3 left to refund.';
const steps = [
  ['− and +', () => click('step-down'), () => click('step-up')],
  ['ArrowDown and ArrowUp', () => fireEvent.keyDown(document, { key: 'ArrowDown' }), () => fireEvent.keyDown(document, { key: 'ArrowUp' })],
] as const;
/** What the open keypad shows: its number and its message. */
const shows = (quantity: number, message?: string) => {
  expect(screen.getByTestId('count-popover-qty-value').textContent).toBe(String(quantity));
  expect(keypadError()).toBe(message);
};
/** The state every S row starts from: `chosen` in the box of 3 left, the keypad open with `digits` typed. */
const typing = (digits: string, chosen = 1) => {
  const form = setup({ chosen: { a: chosen } });
  open('a');
  type(digits);
  return form;
};

it.each(steps)('S1, S9: a refused − takes one off the typed number, which Done keeps and blocks (%s)', (_, down) => {
  const form = typing('5');
  down();
  shows(4, LEFT_3);
  expect(quantityBox('a').textContent).toBe('1');
  done();
  blocked(form, 'a', 4, 3);
});

it.each(steps)('S2, S9: a second − reaches what is left (%s)', async (_, down) => {
  const form = typing('5');
  down();
  down();
  shows(3);
  done();
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

it.each(steps)('S3, S9: a refused + leaves the typed number, which Done keeps and blocks (%s)', (_, _down, up) => {
  const form = typing('5');
  up();
  shows(5, LEFT_3);
  up();
  shows(5, LEFT_3);
  done();
  blocked(form, 'a', 5, 3);
});

it.each(steps)('S4, S9: a refused + leaves a typed number that is allowed, and Done saves it (%s)', async (_, _down, up) => {
  const form = typing('3');
  up();
  shows(3, LEFT_3);
  done();
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

it('S5: a digit after a refused step starts a new number', async () => {
  const form = typing('5');
  click('step-down');
  type('2');
  shows(2);
  done();
  allowed({ a: 2, b: 0 });
  await sends(form, { a: 2 }, 800);
});

it('S6: Escape after a refused step keeps the quantity in the box', async () => {
  const form = typing('5');
  click('step-down');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(isOpen()).toBe(false);
  allowed({ a: 1, b: 0 });
  await sends(form, { a: 1 }, 400);
});

it('S7: an accepted + steps from the typed number', async () => {
  const form = typing('2');
  click('step-up');
  shows(3);
  done();
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

it('S8: a refused + with nothing typed shows the quantity in the box', async () => {
  const form = typing('', 3);
  click('step-up');
  shows(3, LEFT_3);
  done();
  allowed({ a: 3, b: 0 });
  await sends(form, { a: 3 }, 1200);
});

// Backspace after a refused step edits the number the step kept.
const KEY_NAMES: Record<string, string> = { '+': 'ArrowUp', '−': 'ArrowDown', '<': 'Backspace' };
const CELLS: Record<string, string> = { '+': 'step-up', '−': 'step-down', '<': 'keypad-key-backspace' };
const ways = [
  ['the keys on the screen', (key: string) => click(CELLS[key] ?? `keypad-key-${key}`)],
  ['the keyboard', (key: string) => fireEvent.keyDown(document, { key: KEY_NAMES[key] ?? key })],
] as const;
/** The box at `chosen` of 3 left, its keypad open, and `keys` pressed: digits, + and −, and < for Backspace. */
const pressing = (press: (key: string) => void, keys: string, chosen = 2) => {
  const form = typing('', chosen);
  for (const key of keys) press(key);
  return form;
};

it.each(ways)('B1: Backspace takes the last digit off the number a refused + kept, and that is refunded (%s)', async (_, press) => {
  const form = pressing(press, '14+');
  shows(14, LEFT_3);
  press('<');
  shows(1);
  done();
  allowed({ a: 1, b: 0 });
  await sends(form, { a: 1 }, 400);
});

// With 2 in the box a dropped number reads 2 as well, so the row also runs from 1.
it.each(ways.flatMap(([way, press]) => [2, 1].map((chosen) => [way, chosen, press] as const)))(
  'B2: Backspace edits the number a refused − took one off (%s, from %i)', async (_, chosen, press) => {
    const form = pressing(press, '25−', chosen);
    shows(24, LEFT_3);
    press('<');
    shows(2);
    done();
    allowed({ a: 2, b: 0 });
    await sends(form, { a: 2 }, 800);
  });

it.each(ways)('B3: Backspace past the first digit shows the number in the box again (%s)', async (_, press) => {
  const form = pressing(press, '25+<<');
  shows(2);
  done();
  allowed({ a: 2, b: 0 });
  await sends(form, { a: 2 }, 800);
});

it.each(ways)('B4: an edited number still above what is left is kept and blocks (%s)', (_, press) => {
  const form = pressing(press, '140+<');
  shows(14);
  done();
  blocked(form, 'a', 14, 3);
});

it.each(ways)('B5: a digit after Backspace is added to the edited number (%s)', (_, press) => {
  const form = pressing(press, '14+<0');
  shows(10);
  done();
  blocked(form, 'a', 10, 3);
});

it.each(ways)('B6: a digit straight after a refused + still starts a new number (%s)', async (_, press) => {
  const form = pressing(press, '14+1');
  shows(1);
  done();
  allowed({ a: 1, b: 0 });
  await sends(form, { a: 1 }, 400);
});

// Lap 2: the confirm step while it closes. Animations end at once under test, so these hold the exit open.
const confirmText = () => screen.queryByTestId('refund-confirm-text')?.textContent;
const asks = (minor: number) => `Refund ${eur(minor)} for Order #1042?`;
const confirmDisabled = () => (screen.getByTestId('refund-confirm') as HTMLButtonElement).disabled;

async function withMotion(first: Parameters<typeof setup>[0]) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const form = setup(first);
  await act(async () => {});
  return form;
}

/** Every animation from here on waits; the result ends the last one. */
function holdMotion() {
  let end: Animated.EndCallback | undefined;
  const held = vi.spyOn(Animated, 'parallel').mockImplementation(() => ({
    start: (callback: Animated.EndCallback) => { end = callback; }, stop: () => {}, reset: () => {},
  }) as unknown as Animated.CompositeAnimation);
  return () => { held.mockRestore(); act(() => end!({ finished: true })); };
}

it('C1: the confirm step keeps its amount while it closes on a line that went over', async () => {
  const form = await withMotion({ chosen: { a: 3 } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(confirmText()).toBe(asks(1200));
  const end = holdMotion();
  form.setLeft(1);
  expect(confirmText()).toBe(asks(1200));
  expect(confirmDisabled()).toBe(true);
  end();
  expect(dialogOpen()).toBe(false);
  blocked(form, 'a', 3, 1);
});

it('C2: the confirm step keeps the sent amount while it closes after the send', async () => {
  const { form, answer } = await sending({ chosen: { a: 2 } }, 800);
  const end = holdMotion();
  form.setLeft(1);
  await answer();
  expect(lineError('a')).toBe('Only 1 left to refund.');
  expect(confirmText()).toBe(asks(800));
  expect(confirmDisabled()).toBe(true);
  end();
  expect(dialogOpen()).toBe(false);
});

it('C3: a late press of the refund button does not leave the confirm step open', async () => {
  const form = await withMotion({ chosen: { a: 3 } });
  const late = submitButtons.at(-1)!;
  expect(late.disabled).toBe(false);
  form.setLeft(1);
  const end = holdMotion();
  act(() => { (late.onPress as unknown as () => void)(); });
  // On its way out with the amount of the press, and never with an amount of 0.00.
  expect(confirmText()).toBe(asks(1200));
  end();
  expect(dialogOpen()).toBe(false);
  blocked(form, 'a', 3, 1);
});

it('C4: the next confirm step shows the corrected amount, also while it closes', async () => {
  const form = await withMotion({ chosen: { a: 3 } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(confirmText()).toBe(asks(1200));
  form.setLeft(1);
  await act(async () => {});
  enter('a', '1');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(confirmText()).toBe(asks(400));
  expect(confirmDisabled()).toBe(false);
  const end = holdMotion();
  fireEvent.click(screen.getByTestId('refund-confirm-cancel'));
  expect(confirmText()).toBe(asks(400));
  end();
  expect(dialogOpen()).toBe(false);
});

it('L6: the confirm step is gone before the browser can paint the line over the limit', async () => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  let setLeft!: (left: number) => void;
  function Host() {
    const [left, change] = useState(3);
    setLeft = change;
    // Longer than the 5 ms React works before it yields, so work left for after the paint cannot run in the same task.
    useLayoutEffect(() => { const from = performance.now(); while (performance.now() - from < 20); }, [left]);
    return <RefundForm {...fixture} {...leaving(left)} lineLayout="table" onConfirm={vi.fn()} onCancel={vi.fn()} />;
  }
  render(<Host />);
  await act(async () => {});
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  enter('a', '3');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(dialogOpen()).toBe(true);
  // Microtasks run after a task and before the paint: what the first one finds is what the browser would draw. act() would run every effect first.
  const painted: boolean[] = [];
  const observer = new MutationObserver(() => { if (lineError('a')) painted.push(dialogOpen()); });
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, { childList: true, subtree: true });
    setLeft(1);
    await vi.waitFor(() => { expect(painted.length).toBeGreaterThan(0); });
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(painted[0]).toBe(false);
});

// Lap 2: nothing shown moves while a refund is being sent.
type First = Omit<NonNullable<Parameters<typeof setup>[0]>, 'quote'>;
/** Opens the confirm step at `totalMinor` and confirms it; the host has not answered yet. */
async function sending({ shipping, quote, ...first }: First & { shipping?: string; quote?: Omit<RefundQuote, 'selectionKey'> }, totalMinor: number) {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const onConfirm = vi.fn(() => new Promise<void>((yes, no) => { resolve = yes; reject = no; }));
  const form = await withMotion({ ...first, onConfirm });
  if (shipping) fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: shipping } });
  const { selectionKey } = form.onSelectionChange.mock.lastCall![0];
  if (quote) form.set({ quote: { selectionKey, ...quote } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(confirmText()).toBe(asks(totalMinor));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  form.onSelectionChange.mockClear();
  return {
    form, selectionKey, sent: (onConfirm.mock.calls as unknown[][])[0]!,
    answer: () => act(async () => { resolve(); }),
    refuse: () => act(async () => { reject(new Error('Offline')); }),
  };
}
const shipped = { chosen: { a: 2 }, orderTotalMinor: 2900, refundableShippingMinor: 500 };

it('F1: shipping that arrives as refunded does not change the refund being sent', async () => {
  const { form, sent } = await sending({ ...shipped, shipping: '5.00' }, 1300);
  form.set({ ...leaving(1), refundableShippingMinor: 0 });
  expect(confirmText()).toBe(asks(1300));
  expect(total()).toBe(eur(1300));
  expect(screen.getByTestId('refund-shipping')).toBeTruthy();
  expect(form.onSelectionChange).not.toHaveBeenCalled();
  expect(sent[0]).toStrictEqual({
    lines: selected({ a: 2 }), shippingMinor: 500, adjustmentMinor: 0, totalMinor: 1300, destination: 'cash', reason: 'Damaged',
  });
});

it('F2: less shipping left shows no message during the send', async () => {
  const { form, answer } = await sending({ ...shipped, shipping: '3.00' }, 1100);
  form.set({ refundableShippingMinor: 200 });
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  expect(confirmText()).toBe(asks(1100));
  await answer();
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`Shipping can be at most ${eur(200)}.`);
});

it.each([
  ['another quote for the selection', (selectionKey: string) => ({ selectionKey, status: 'ready', totalMinor: 900, lines: [] })],
  ['a quote for another selection', () => ({ selectionKey: 'other', status: 'loading' })],
  ['no quote', () => undefined],
] as const)('F3: %s does not change the refund being sent', async (_, next) => {
  const lines = [{ orderLineId: 'a', quantity: 2, netMinor: 694, taxMinor: 139, stockOnly: false }];
  const { form, selectionKey, sent } = await sending({ chosen: { a: 2 }, quote: { status: 'ready' as const, totalMinor: 833, lines } }, 833);
  form.set({ quote: next(selectionKey) as RefundQuote | undefined });
  expect(confirmText()).toBe(asks(833));
  expect(total()).toBe(eur(833));
  expect(amountOf('a')).toBe('8.33');
  expect(screen.queryByTestId('refund-estimate-label')).toBeNull();
  expect(sent[0]).toMatchObject({ totalMinor: 833 });
});

const card = { title: 'Card', available: true };
// The whole order goes back, so its rounding or its remainder share is part of the refund.
const whole = { chosen: { a: 3, b: 2 }, orderTotalMinor: 2402 };
const rounded = { ...whole, cashRoundingMinor: 2 };
const own = { ...whole, originalMethod: { ...card, only: true }, remainderShareMinor: 2 };
it.each<[string, First, Partial<RefundFormProps>]>([
  ['refundedMinor', rounded, { refundedMinor: 2402 }],
  ['unroundedBasis', rounded, { unroundedBasis: { lines: [] } as unknown as RefundFormProps['unroundedBasis'] }],
  ['cashRoundingMinor', rounded, { cashRoundingMinor: 0 }],
  ['remainderShareMinor', own, { remainderShareMinor: 0 }],
  ['orderTotalMinor', rounded, { orderTotalMinor: 100 }],
  ['originalMethod', rounded, { originalMethod: card }],
  ['originalMethod.available', own, { originalMethod: { ...card, available: false, only: true } }],
  ['cashIncrementMinor', rounded, { cashIncrementMinor: 5 }],
  ['lines', rounded, { lines: fixture.lines.map((line) => ({ ...line, totalMinor: 700 })) }],
  ['refunds', rounded, { refunds: leaving(1).refunds }],
  ['currency', rounded, { currency: 'USD' }],
  ['orderReference', rounded, { orderReference: '7' }],
  ['priceTax', rounded, { priceTax: 'excl' }],
  ['defaultRestock', rounded, { defaultRestock: false }],
])('F4: a change of %s moves nothing during the send', async (_, first, change) => {
  const { form } = await sending(first, 2402);
  const html = () => [screen.getByTestId('refund-form').outerHTML, screen.getByTestId('refund-confirm-dialog').outerHTML];
  const before = html();
  form.set(change);
  expect(html()).toEqual(before);
  expect(form.onSelectionChange).not.toHaveBeenCalled();
});

it('F5: after a rejected send the form works from the new props', async () => {
  const { form, refuse } = await sending({ ...shipped, shipping: '5.00' }, 1300);
  form.set({ ...leaving(1), refundableShippingMinor: 0 });
  await refuse();
  expect(dialogOpen()).toBe(false);
  expect(screen.getByTestId('refund-error').textContent).toBe('Offline');
  expect(screen.queryByTestId('refund-shipping')).toBeNull();
  form.onConfirm.mockClear();
  blocked(form, 'a', 2, 1);
  expect(form.onSelectionChange).not.toHaveBeenCalled();
  enter('a', '1');
  allowed({ a: 1, b: 0 });
  expect(form.onSelectionChange.mock.calls).toEqual([[expect.objectContaining({ lines: selected({ a: 1 }), shippingMinor: 0 })]]);
});

it('F5: after a rejected send a selection whose key changed is reported', async () => {
  const { form, refuse } = await sending({ ...shipped, shipping: '5.00' }, 1300);
  form.set({ refundableShippingMinor: 0 });
  expect(form.onSelectionChange).not.toHaveBeenCalled();
  await refuse();
  allowed({ a: 2, b: 0 });
  expect(form.onSelectionChange.mock.calls).toEqual([[expect.objectContaining({ lines: selected({ a: 2 }), shippingMinor: 0 })]]);
});

it('K1: a too large number shows its message on its own line only', () => {
  setup({ chosen: { a: 1, b: 1 } });
  open('a');
  type('9780201379624');
  click('overlay');
  expect(lineError('a')).toBe(TOO_LARGE);
  expect(lineError('b')).toBeUndefined();
});
