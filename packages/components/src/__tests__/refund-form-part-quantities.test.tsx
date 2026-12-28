import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider, type MoneyFormat } from '@tallyui/core';
import { refundSelectionKey, type RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { quantityBox } from './refund-quantity';

// The Confirm press guard reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

const wide = { width: 1280, height: 800, scale: 1, fontScale: 1 };
let dimensions = wide;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => { cleanup(); dimensions = wide; });

const rope = { id: 'a', name: 'Rope', quantity: 2.5, totalMinor: 2500, taxMinor: 500, taxLines: [{ code: 'VAT', ratePpm: 200000, amountMinor: 500 }] };
const cheese = { id: 'b', name: 'Cheese', quantity: 0.75, totalMinor: 1000, taxMinor: 0 };
const mug = { id: 'c', name: 'Mug', quantity: 2, totalMinor: 1000, taxMinor: 200 };
const comma: MoneyFormat = { position: 'right_space', thousandSeparator: '.', decimalSeparator: ',', symbol: '€' };
const ROPE_REFUSED = 'Rope has a part quantity. Refund this order in your store.';
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const text = (id: string) => screen.getByTestId(id).textContent;
const submitOff = () => (screen.getByTestId('refund-submit') as HTMLButtonElement).disabled;

function setup(overrides: Partial<RefundFormProps> = {}, format?: MoneyFormat) {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const ui = (more: Partial<RefundFormProps> = {}) => <MoneyFormatProvider locale="en" format={format}>
    <RefundForm lines={[rope, cheese, mug]} refunds={[]} currency="EUR" orderReference="1042" orderTotalMinor={5200}
      onConfirm={onConfirm} onCancel={vi.fn()} onSelectionChange={onSelectionChange} partQuantities {...overrides} {...more} />
    <PortalHost />
  </MoneyFormatProvider>;
  const { rerender } = render(ui());
  return { onConfirm, onSelectionChange, update: (more: Partial<RefundFormProps>) => rerender(ui(more)) };
}

/** Types a quantity on a line's keypad and closes it with Done. */
function type(id: string, keys: string) {
  fireEvent.click(quantityBox(id));
  for (const key of keys) fireEvent.click(screen.getByTestId(`count-popover-keypad-key-${key === '.' ? 'decimal' : key}`));
  fireEvent.click(screen.getByTestId('count-popover-done'));
}

async function confirm() {
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
}

/** F7: the order is shown, and nothing about it can be chosen, reported or sent. */
function expectRefused(message: string, ids: string[], onSelectionChange: unknown) {
  for (const id of ids) {
    expect(quantityBox(id).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(quantityBox(id));
    expect(screen.queryByTestId('count-popover-overlay')).toBeNull();
  }
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(text('refund-invalid')).toBe(message);
  expect(text('refund-total')).toBe(eur(0));
  expect(submitOff()).toBe(true);
  expect(onSelectionChange).not.toHaveBeenCalled();
}

it('F1: shows unit prices and what is left', () => {
  setup();
  expect(['a', 'b', 'c'].map((id) => text(`refund-line-price-${id}`))).toEqual(['12.00', '13.33', '6.00']);
  expect(['a', 'b', 'c'].map((id) => text(`refund-remaining-${id}`))).toEqual(['2.5', '0.75', '2']);
});

it.each([['wide', 1280, 800, 'table'], ['phone', 390, 844, 'stacked']] as const)(
  'F2: half a unit is priced, taxed and confirmed on a %s window', async (_, width, height, lineLayout) => {
    dimensions = { ...wide, width, height };
    const { onConfirm } = setup({ lineLayout });
    type('a', '0.5');
    expect(quantityBox('a').textContent).toBe('0.5');
    expect(text('refund-line-amount-a')).toBe('6.00');
    expect(text('refund-total')).toBe(eur(600));
    await confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [value, extra] = onConfirm.mock.lastCall!;
    expect(value.lines).toEqual([expect.objectContaining({ orderLineId: 'a', quantity: 0.5, restock: true })]);
    expect(value.totalMinor).toBe(600);
    expect(extra.tax).toEqual({ taxMinor: 100, rates: [{ code: 'VAT', ratePpm: 200000, netMinor: 500, taxMinor: 100 }] });
  });

it('F3: more than is left after an earlier half stays in the box and is refused', () => {
  setup({ refunds: [{ lines: [{ orderLineId: 'a', quantity: 0.5 }] }], refundedMinor: 600 });
  expect(text('refund-remaining-a')).toBe('2');
  type('a', '2.5');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(quantityBox('a').textContent).toBe('2.5');
  expect(text('refund-qty-error-a')).toBe('Only 2 left to refund.');
  expect(text('refund-total')).toBe(eur(0));
  expect(submitOff()).toBe(true);
});

it('F4: two part refunds of a line add up to what it cost', async () => {
  const first = setup();
  type('b', '0.25');
  expect(text('refund-total')).toBe(eur(333));
  await confirm();
  expect(first.onConfirm.mock.lastCall![0].totalMinor).toBe(333);
  cleanup();
  const second = setup({ refunds: [{ lines: [{ orderLineId: 'b', quantity: 0.25 }] }], refundedMinor: 333 });
  type('b', '0.5');
  expect(text('refund-total')).toBe(eur(667));
  await confirm();
  expect(second.onConfirm.mock.lastCall![0].totalMinor).toBe(667);
});

it('F5: only the refund that takes every line in full returns the cash rounding', () => {
  setup();
  type('a', '2.5');
  type('b', '0.75');
  type('c', '2');
  expect(text('refund-total')).toBe(eur(5200));
  cleanup();
  setup({ cashRoundingMinor: 2, orderTotalMinor: 5202 });
  type('a', '2.5');
  type('b', '0.75');
  type('c', '2');
  expect(text('refund-rounding')).toBe(eur(2));
  expect(text('refund-total')).toBe(eur(5202));
  type('a', '2.4');
  expect(screen.queryByTestId('refund-rounding')).toBeNull();
  expect(text('refund-total')).toBe(eur(5080));
});

it('F6: a comma store reads and shows quantities with a comma', () => {
  setup({}, comma);
  expect(text('refund-remaining-a')).toBe('2,5');
  type('a', '0.5');
  expect(quantityBox('a').textContent).toBe('0,5');
  fireEvent.click(quantityBox('a'));
  expect(text('count-popover-keypad-key-decimal')).toBe(',');
  fireEvent.click(screen.getByTestId('count-popover-done'));
  type('a', '3');
  expect(text('refund-qty-error-a')).toBe('Only 2,5 left to refund.');
  expect(text('refund-invalid')).toBe('You can refund at most 2,5 of Rope.');
});

it.each([undefined, false])('F7: with partQuantities %s a part-quantity order is refused, not crashed', (partQuantities) => {
  const { onSelectionChange } = setup({ partQuantities });
  expectRefused(ROPE_REFUSED, ['a', 'b', 'c'], onSelectionChange);
  expect(text('refund-line-price-a')).toBe('12.00');
  expect(text('refund-remaining-a')).toBe('2.5');
});

it('F8: a whole line with a part-quantity refund behind it is refused by name', () => {
  const { onSelectionChange } = setup({ partQuantities: undefined, lines: [mug], orderTotalMinor: 1200, refundedMinor: 300,
    refunds: [{ lines: [{ orderLineId: 'c', quantity: 0.5 }] }] });
  expectRefused('Mug has a part quantity. Refund this order in your store.', ['c'], onSelectionChange);
  expect(text('refund-remaining-c')).toBe('1.5');
});

it('F9: an unrounded basis takes whole quantities only', () => {
  const { onSelectionChange } = setup({ unroundedBasis: { currency: 'EUR', lines: [] } });
  expectRefused(ROPE_REFUSED, ['a', 'b', 'c'], onSelectionChange);
});

it('F10: a matching ready quote does not lift the refusal', () => {
  const selectionKey = refundSelectionKey({ lines: [], shippingMinor: 0, adjustmentMinor: 0, cashRoundingMinor: 0, destination: 'cash' });
  const { onSelectionChange } = setup({ partQuantities: undefined, quote: { selectionKey, status: 'ready', totalMinor: 600,
    lines: [{ orderLineId: 'a', quantity: 0.5, netMinor: 500, taxMinor: 100, stockOnly: false }] } });
  expectRefused(ROPE_REFUSED, ['a', 'b', 'c'], onSelectionChange);
});

it('F11: a part quantity chosen before the prop went away blocks until it is whole', () => {
  const { onSelectionChange, update } = setup({ lines: [mug], orderTotalMinor: 1200 });
  type('c', '0.5');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(submitOff()).toBe(false);
  onSelectionChange.mockClear();
  update({ partQuantities: false });
  expect(quantityBox('c').textContent).toBe('0.5');
  expect(text('refund-qty-error-c')).toBe('Refund a whole quantity of Mug.');
  expect(text('refund-invalid')).toBe('Refund a whole quantity of Mug.');
  expect(text('refund-total')).toBe(eur(0));
  expect(submitOff()).toBe(true);
  expect(onSelectionChange).not.toHaveBeenCalled();
  type('c', '1');
  expect(screen.queryByTestId('refund-qty-error-c')).toBeNull();
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  expect(text('refund-total')).toBe(eur(600));
  expect(submitOff()).toBe(false);
});

it('F11: − on a left-over half gives 0, not less', () => {
  const { update } = setup({ lines: [mug], orderTotalMinor: 1200 });
  type('c', '0.5');
  update({ partQuantities: false });
  fireEvent.click(quantityBox('c'));
  fireEvent.click(screen.getByTestId('count-popover-step-down'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  expect(quantityBox('c').textContent).toBe('0');
});

it('F13: a quote host is told the half and its figures show', () => {
  const { onSelectionChange, update } = setup();
  type('a', '0.5');
  const selection = onSelectionChange.mock.lastCall![0];
  expect(selection.lines).toEqual([{ orderLineId: 'a', quantity: 0.5, restock: true }]);
  update({ quote: { selectionKey: selection.selectionKey, status: 'ready', totalMinor: 601,
    lines: [{ orderLineId: 'a', quantity: 0.5, netMinor: 501, taxMinor: 100, stockOnly: false }] } });
  expect(text('refund-line-amount-a')).toBe('6.01');
  expect(text('refund-total')).toBe(eur(601));
});
