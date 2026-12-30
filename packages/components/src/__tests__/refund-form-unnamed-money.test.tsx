import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { quantityBox } from './refund-quantity';

// #3587: the merchant gave back a plain amount that names no item. The cashier reads that first and then chooses; nothing is refused.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
// The Confirm press guard reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

beforeEach(() => { render(<PortalHost />); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const mug = { id: 'a', name: 'Mug', quantity: 2, totalMinor: 2000, taxMinor: 0 };
const text = (testID: string) => screen.queryByTestId(testID)?.textContent;
const money = (minor: number, currency = 'EUR') => formatMoney({ amount: minor, currency });
const asks = (minor: number, currency?: string) => `Refund ${money(minor, currency)} for Order #1042?`;
const told = (minor: number, currency?: string) =>
  `${money(minor, currency)} of this order was already refunded without saying for what. Check what it was for before you refund more.`;
const CHANGED = 'This refund changed while you were confirming it. Check it, then refund again.';
const press = () => fireEvent.click(screen.getByTestId('refund-submit'));
const pressConfirm = () => act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });

type Quote = Omit<RefundQuote, 'selectionKey'>;
const ready = (more: Partial<Quote> = {}): Quote => ({ status: 'ready', totalMinor: 1000,
  lines: [{ orderLineId: 'a', quantity: 1, netMinor: 1000, taxMinor: 0, stockOnly: false }], ...more });

/** One mug of two chosen, 10.00, with a reason; `first` is the store's answer (undefined: the app asks no store). */
function setup(first?: Quote, more: Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  let props: RefundFormProps = { lines: [mug], refunds: [], refundedMinor: 0, refundableShippingMinor: 0, currency: 'EUR', orderReference: '1042',
    orderTotalMinor: 4000, lineLayout: 'table', onConfirm, onCancel: vi.fn(), onSelectionChange, ...more };
  const { rerender } = render(<RefundForm {...props} />);
  const set = (next: Partial<RefundFormProps>) => { props = { ...props, ...next }; rerender(<RefundForm {...props} />); };
  const quote = (next: Quote) => set({ quote: { selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, ...next } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(quantityBox('a'));
  fireEvent.click(screen.getByTestId('count-popover-keypad-key-1'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  if (first) quote(first);
  return { onConfirm, set, quote };
}

/** The step is open and tells the cashier about `minor`. */
function tells(minor: number, total = 1000, currency?: string) {
  expect(text('refund-confirm-unnamed')).toBe(told(minor, currency));
  expect(text('refund-confirm-text')).toBe(asks(total, currency));
  expect(text('refund-confirm')).toBe('Refund anyway');
  expect(text('refund-confirm-cancel')).toBe('Cancel');
}
/** The step is open as it is without the figure. */
function silent(sentence = asks(1000)) {
  expect(text('refund-confirm-text')).toBe(sentence);
  expect(screen.queryByTestId('refund-confirm-unnamed')).toBeNull();
  expect(text('refund-confirm')).toBe('Process Refund');
}

it('UF1: the step says what was already refunded, and Refund anyway sends the same refund', async () => {
  const { onConfirm } = setup(ready({ unnamedRefundedMinor: 700 }));
  expect(screen.queryByTestId('refund-confirm-unnamed')).toBeNull();
  press();
  tells(700);
  const step = screen.getByTestId('refund-confirm-dialog').textContent!;
  expect(step.indexOf(told(700))).toBeLessThan(step.indexOf(asks(1000)));
  await pressConfirm();
  expect(onConfirm).toHaveBeenCalledTimes(1);
  const [sent] = onConfirm.mock.calls[0]!;
  expect(sent).toMatchObject({ totalMinor: 1000, lines: [{ orderLineId: 'a', quantity: 1 }] });
  expect(JSON.stringify(sent)).not.toContain('nnamed');
});

it('UF2: Cancel sends nothing, and the next press tells it again', () => {
  const { onConfirm } = setup(ready({ unnamedRefundedMinor: 700 }));
  press();
  fireEvent.click(screen.getByTestId('refund-confirm-cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(onConfirm).not.toHaveBeenCalled();
  press();
  tells(700);
});

it.each([undefined, 0, -700, 7.5, NaN, Infinity, 2 ** 53])('UF3: a figure of %s says nothing', async (unnamedRefundedMinor) => {
  const { onConfirm } = setup(ready({ unnamedRefundedMinor }));
  press();
  silent();
  await pressConfirm();
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('UF4: an app that asks no store sees no change', () => {
  setup();
  press();
  silent();
});

it('UF5: a refund that only puts stock back gives no money, so it says nothing', () => {
  setup(ready({ totalMinor: 0, unnamedRefundedMinor: 700, lines: [{ orderLineId: 'a', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] }));
  press();
  expect(screen.queryByRole('alertdialog')).not.toBeNull();
  expect(screen.queryByTestId('refund-confirm-unnamed')).toBeNull();
  expect(text('refund-confirm')).toBe('Process Refund');
});

it.each([['more', 700, 800], ['the first', undefined, 700], ['none any more', 700, undefined]] as const)(
  'UF6: the store finds %s while the step is open: it closes, nothing is sent, and the next step has the new figure', (_, before, after) => {
    const { onConfirm, quote } = setup(ready({ unnamedRefundedMinor: before }));
    press();
    quote(ready({ unnamedRefundedMinor: after }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(text('refund-moved')).toBe(CHANGED);
    expect(onConfirm).not.toHaveBeenCalled();
    press();
    if (after) tells(after); else silent();
  });

it('UF7: the same answer again, also after a wait, keeps the step open', async () => {
  const { onConfirm, quote } = setup(ready({ unnamedRefundedMinor: 700 }));
  press();
  quote(ready({ unnamedRefundedMinor: 700 }));
  tells(700);
  quote({ status: 'loading' });
  expect(text('refund-confirm-unnamed')).toBe(told(700));
  quote(ready({ unnamedRefundedMinor: 700 }));
  tells(700);
  await pressConfirm();
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('UF8: a figure that says nothing does not close the step when it changes', () => {
  const { quote } = setup(ready());
  press();
  for (const unnamedRefundedMinor of [0, -1, 7.5]) quote(ready({ unnamedRefundedMinor }));
  silent();
});

it('UF9: a screen reader reads both sentences when the step opens', () => {
  setup(ready({ unnamedRefundedMinor: 700 }));
  press();
  const description = document.getElementById(screen.getByRole('alertdialog').getAttribute('aria-describedby')!)!;
  expect(description.textContent).toContain(told(700));
  expect(description.textContent).toContain(asks(1000));
});

it('UF10: the amount is written in the currency of the order', () => {
  setup(ready({ unnamedRefundedMinor: 700 }), { currency: 'JPY' });
  press();
  tells(700, 1000, 'JPY');
});

it('UF11: while the refund is sent the button says so, as it does without the figure', async () => {
  let done = () => {};
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
  setup(ready({ unnamedRefundedMinor: 700 }), { onConfirm });
  press();
  await pressConfirm();
  expect(text('refund-confirm')).toBe('Refunding…');
  await act(async () => { done(); });
});

// #3589: all the items come back, and an amount taken off the order (a deposit) is left as it is. Told the same way.
const left = (minor: number) => `${money(minor)} taken off this order is not settled by this refund. Check what it was for before you refund.`;

it('UF12: an amount taken off the order and not settled is told first, and Refund anyway sends the same refund', async () => {
  const { onConfirm } = setup(ready({ unsettledDeductionMinor: 300 }));
  press();
  expect(text('refund-confirm-unsettled')).toBe(left(300));
  expect(screen.queryByTestId('refund-confirm-unnamed')).toBeNull();
  expect(text('refund-confirm-text')).toBe(asks(1000));
  expect(text('refund-confirm')).toBe('Refund anyway');
  await pressConfirm();
  expect(onConfirm).toHaveBeenCalledTimes(1);
  const [sent] = onConfirm.mock.calls[0]!;
  expect(sent).toMatchObject({ totalMinor: 1000 });
  expect(JSON.stringify(sent)).not.toContain('nsettled');
});

it('UF13: both amounts are told, and a screen reader reads them', () => {
  setup(ready({ unnamedRefundedMinor: 700, unsettledDeductionMinor: 300 }));
  press();
  tells(700);
  expect(text('refund-confirm-unsettled')).toBe(left(300));
  const read = document.getElementById(screen.getByRole('alertdialog').getAttribute('aria-describedby')!)!.textContent!;
  const places = [told(700), left(300), asks(1000)].map((sentence) => read.indexOf(sentence));
  expect(places).not.toContain(-1);
  expect(places).toStrictEqual([...places].sort((a, b) => a - b));
});

it.each([undefined, 0, -300, 7.5, NaN, Infinity, 2 ** 53])('UF14: an unsettled amount of %s says nothing', (unsettledDeductionMinor) => {
  setup(ready({ unsettledDeductionMinor }));
  press();
  silent();
  expect(screen.queryByTestId('refund-confirm-unsettled')).toBeNull();
});

it.each([[300, 400], [undefined, 300], [300, undefined]])('UF15: the unsettled amount goes from %s to %s while the step is open: it closes and nothing is sent', (before, after) => {
  const { onConfirm, quote } = setup(ready({ unsettledDeductionMinor: before }));
  press();
  quote(ready({ unsettledDeductionMinor: after }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(text('refund-moved')).toBe(CHANGED);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('UF16: the two amounts trading places is a change', () => {
  const { quote } = setup(ready({ unnamedRefundedMinor: 300 }));
  press();
  quote(ready({ unsettledDeductionMinor: 300 }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(text('refund-moved')).toBe(CHANGED);
});

it('UF17: a refund that only puts stock back does not name it', () => {
  setup(ready({ totalMinor: 0, unsettledDeductionMinor: 300, lines: [{ orderLineId: 'a', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] }));
  press();
  expect(screen.queryByRole('alertdialog')).not.toBeNull();
  expect(screen.queryByTestId('refund-confirm-unsettled')).toBeNull();
});
