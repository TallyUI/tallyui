import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import type { Button } from '../ui/button';
import { quantityBox } from './refund-quantity';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

// Every render's Confirm button, for the test that presses one the screen no longer offers.
const confirmButtons: ComponentProps<typeof Button>[] = [];
vi.mock('../ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/button')>();
  return { ...actual, Button: (props: ComponentProps<typeof Button>) => {
    if (props.testID === 'refund-confirm') confirmButtons.push(props);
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

beforeEach(() => { confirmButtons.length = 0; render(<PortalHost />); });
afterEach(cleanup);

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
  for (const key of '9780201379624') fireEvent.keyDown(document.activeElement!, { key });
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  expect(isOpen()).toBe(true);
  expect(keypadError()).toBe(TOO_LARGE);
  expect(quantityBox('a').textContent).toBe('1');
  expect(lineError('a')).toBeUndefined();
  done();
  allowed({ a: 1, b: 0 });
});
