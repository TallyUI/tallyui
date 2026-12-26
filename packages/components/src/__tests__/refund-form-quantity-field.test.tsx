import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { quantityBox } from './refund-quantity';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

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

beforeEach(() => { render(<PortalHost />); });
afterEach(cleanup);

const click = (id: string) => fireEvent.click(screen.getByTestId(`count-popover-${id}`));
const type = (digits: string) => [...digits].forEach((digit) => click(`keypad-key-${digit}`));
const isOpen = () => screen.queryByTestId('count-popover-overlay') !== null;
const open = (id: string) => { fireEvent.click(quantityBox(id)); expect(isOpen()).toBe(true); };
const done = () => { click('done'); expect(isOpen()).toBe(false); };
const enter = (id: string, digits: string) => { open(id); type(digits); done(); };
const lineError = (id: string) => screen.queryByTestId(`refund-qty-error-${id}`)?.textContent;
const keypadError = () => within(screen.getByTestId('count-popover-panel')).queryByRole('alert')?.textContent;

/** The line's box and its priced amount: both must show the quantity the form will send. */
function shows(id: string, quantity: number) {
  expect(quantityBox(id).textContent).toBe(String(quantity));
  expect(screen.getByTestId(`refund-line-amount-${id}`).textContent).toBe((quantity * (id === 'a' ? 4 : 6)).toFixed(2));
}

/** A refused quantity stays in the box, is worth nothing and blocks the refund. */
function refuses(id: string, quantity: number, message: string) {
  expect(quantityBox(id).textContent).toBe(String(quantity));
  expect(screen.getByTestId(`refund-line-amount-${id}`).textContent).toBe('0.00');
  expect(lineError(id)).toBe(message);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.queryByTestId('refund-confirm')).toBeNull();
}

function setup(left = 3, chosen = 0, lineLayout: RefundFormProps['lineLayout'] = 'table') {
  const onConfirm = vi.fn();
  const form = (now: number) => <RefundForm {...fixture} {...leaving(now)} lineLayout={lineLayout} onConfirm={onConfirm} onCancel={vi.fn()} />;
  const { rerender } = render(form(left));
  if (chosen) enter('a', String(chosen));
  shows('a', chosen);
  return { onConfirm, setLeft: (now: number) => rerender(form(now)) };
}

async function sent(onConfirm: ReturnType<typeof vi.fn>) {
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  return onConfirm.mock.calls[0]![0];
}
const payload = (quantities: Record<string, number>, totalMinor: number) => ({
  lines: Object.entries(quantities).map(([orderLineId, quantity]) => ({ orderLineId, quantity, restock: true })),
  shippingMinor: 0, adjustmentMinor: 0, totalMinor, destination: 'cash', reason: 'Damaged',
});

it.each(layouts)('Q1: plus counts at once, before the keypad closes (%s)', (layout) => {
  setup(3, 0, layout);
  open('a');
  click('step-up');
  expect(isOpen()).toBe(true);
  shows('a', 1);
  expect(keypadError()).toBeUndefined();
  expect(lineError('a')).toBeUndefined();
});

it.each(layouts)('Q2: Done takes a typed quantity, and the refund sends it (%s)', async (layout) => {
  const { onConfirm } = setup(3, 0, layout);
  enter('a', '2');
  shows('a', 2);
  expect(lineError('a')).toBeUndefined();
  expect(await sent(onConfirm)).toStrictEqual(payload({ a: 2 }, 800));
});

it('Q3: a press outside takes the typed quantity', () => {
  setup();
  open('a');
  type('2');
  click('overlay');
  expect(isOpen()).toBe(false);
  shows('a', 2);
  expect(lineError('a')).toBeUndefined();
});

it('Q4: Escape drops the typed quantity', () => {
  setup();
  open('a');
  type('2');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(isOpen()).toBe(false);
  shows('a', 0);
  expect(lineError('a')).toBeUndefined();
});

it('Q5: plus at the limit is refused in the open keypad', () => {
  setup(3, 3);
  open('a');
  click('step-up');
  expect(isOpen()).toBe(true);
  expect(keypadError()).toBe('Only 3 left to refund.');
  shows('a', 3);
  done();
  shows('a', 3);
  expect(lineError('a')).toBeUndefined();
});

it.each(layouts)('Q6: a typed quantity above the limit is refused under the line and never sent (%s)', (layout) => {
  const { onConfirm } = setup(3, 1, layout);
  enter('a', '5');
  refuses('a', 5, 'Only 3 left to refund.');
  const error = screen.getByTestId('refund-qty-error-a');
  expect(error.getAttribute('role')).toBe('alert');
  const row = screen.getByTestId('refund-line-a');
  if (layout === 'table') expect(row.nextElementSibling).toBe(error);
  else expect(row.lastElementChild).toBe(error);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('Q7: a typed zero takes the line off the refund', () => {
  setup(3, 2);
  enter('a', '0');
  shows('a', 0);
  expect(lineError('a')).toBeUndefined();
});

it('Q8: minus steps down to zero', () => {
  setup(3, 1);
  open('a');
  click('step-down');
  shows('a', 0);
  expect(keypadError()).toBeUndefined();
  expect(lineError('a')).toBeUndefined();
});

it('Q9: a line with nothing left has a disabled box that opens nothing', () => {
  setup(0);
  expect(quantityBox('a').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(quantityBox('a'));
  expect(isOpen()).toBe(false);
  shows('a', 0);
  expect(lineError('a')).toBeUndefined();
});

it("Q10: another till's refund leaves the chosen quantity in the box and refuses it", () => {
  const { setLeft } = setup(3, 3);
  setLeft(1);
  refuses('a', 3, 'Only 1 left to refund.');
});

it.each([
  ['a typed quantity', () => enter('a', '2'), 2],
  ['a step', () => { open('a'); click('step-down'); click('step-down'); }, 3],
  ['zero', () => enter('a', '0'), 0],
] as const)('Q11: %s that is accepted clears the refusal', (_, change, quantity) => {
  setup(3, 1);
  enter('a', '5');
  expect(lineError('a')).toBe('Only 3 left to refund.');
  change();
  shows('a', quantity);
  expect(lineError('a')).toBeUndefined();
});

it('Q12: the limit is the one at the commit, not at the opening', () => {
  const { setLeft } = setup(3, 1);
  open('a');
  type('2');
  setLeft(1);
  done();
  refuses('a', 2, 'Only 1 left to refund.');
});

it('Q13: a quantity on one line leaves the other line alone', async () => {
  const { onConfirm } = setup(3, 1);
  enter('b', '2');
  shows('a', 1);
  shows('b', 2);
  expect(lineError('a')).toBeUndefined();
  expect(lineError('b')).toBeUndefined();
  expect(await sent(onConfirm)).toStrictEqual(payload({ a: 1, b: 2 }, 1600));
});

it('Q14: typing the refused quantity again keeps the refusal', () => {
  setup(3, 1);
  enter('a', '5');
  enter('a', '5');
  refuses('a', 5, 'Only 3 left to refund.');
  expect(lineError('b')).toBeUndefined();
});

it("Q15: a quantity accepted on one line keeps the other line's refusal", () => {
  setup(3, 1);
  enter('a', '5');
  enter('b', '2');
  refuses('a', 5, 'Only 3 left to refund.');
  shows('b', 2);
  expect(lineError('b')).toBeUndefined();
});

it('T1: Escape in the refund modal closes the keypad and leaves the modal open', () => {
  const onOpenChange = vi.fn();
  render(<RefundModal {...fixture} {...leaving(3)} open onOpenChange={onOpenChange} onConfirm={vi.fn()} />);
  open('a');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(isOpen()).toBe(false);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('refund-modal')).toBeTruthy();
  // The same key reaches the modal once the keypad is gone.
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('T2: each box is named after its line', () => {
  setup();
  expect(screen.getByRole('button', { name: 'Edit quantity of Shirt' })).toBe(quantityBox('a'));
  expect(screen.getByRole('button', { name: 'Edit quantity of Mug' })).toBe(quantityBox('b'));
});

it('T3: digits typed on the keyboard go to the open line only', () => {
  setup(3, 1);
  open('b');
  fireEvent.keyDown(document, { key: '2' });
  done();
  shows('a', 1);
  shows('b', 2);
});

it('T4: a number typed on the keyboard counts when the focus moves on to the refund button, and that number is confirmed', async () => {
  const { onConfirm } = setup(3, 1);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  open('a');
  fireEvent.keyDown(document.activeElement!, { key: '2' });
  act(() => screen.getByTestId('refund-submit').focus());
  expect(isOpen()).toBe(false);
  shows('a', 2);
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByTestId('refund-confirm-text').textContent).toContain('8.00');
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toEqual(payload({ a: 2 }, 800));
});

it.each([['2', 2, undefined], ['5', 5, 'Only 3 left to refund.']])('T5: %s and Enter on the keyboard gives %s', (digit, quantity, message) => {
  setup(3, 1);
  open('a');
  fireEvent.keyDown(document.activeElement!, { key: digit });
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  expect(isOpen()).toBe(false);
  if (message) refuses('a', quantity, message);
  else shows('a', quantity);
  expect(lineError('a')).toBe(message);
});
