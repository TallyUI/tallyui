import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import type { RefundQuote, RefundQuoteLine, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { Text } from '../ui/text';
import { findFiber, renderedClasses } from './fiber';
import { plus, quantityBox } from './refund-quantity';

// Let each Confirm press follow the dialog's 500 ms guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

const mug = { id: 'mug', name: 'Mug', quantity: 2, totalMinor: 2000, taxMinor: 400 };
const base = { orderLineId: 'mug', quantity: 1, netMinor: 700, taxMinor: 140, stockOnly: false };
const lowered: RefundQuoteLine = { ...base, loweredBy: 'line', refundedMinor: 360 };
const known = 'Lowered: $3.60 was already refunded for this item.';
const unknown = 'Lowered: part of the money for this item was already refunded.';
const order = 'Lowered to the amount left on the order.';

afterEach(() => cleanup());

function setup(overrides: Partial<RefundFormProps> = {}) {
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const onConfirm = vi.fn();
  const form = (quote?: RefundQuote) => (
    <MoneyFormatProvider locale="en-US">
      <RefundForm lines={[mug]} refunds={[]} currency="USD" orderReference="11" orderTotalMinor={2400}
        lineLayout="table" onSelectionChange={onSelectionChange} onConfirm={onConfirm} onCancel={vi.fn()} {...overrides} quote={quote} />
    </MoneyFormatProvider>
  );
  render(<PortalHost />);
  const { rerender } = render(form());
  plus('mug');
  const show = (line: RefundQuoteLine, changes: Partial<RefundQuote> = {}) => rerender(form({
    selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, status: 'ready', totalMinor: 840, lines: [line], ...changes,
  }));
  return { show, onConfirm };
}

function expectQuote(message: string) {
  expect(screen.getByTestId('refund-lowered-mug').textContent).toBe(message);
  expect(screen.getByTestId('refund-line-amount-mug').textContent).toBe('8.40');
  expect(screen.getByTestId('refund-total').textContent).toBe('$8.40');
}

it('L1 shows the earlier refund as information and submits the same payload without the reason fields', async () => {
  const { show, onConfirm } = setup();
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  for (const line of [lowered, base]) {
    show(line);
    if (line === lowered) {
      expectQuote(known);
      const message = screen.getByTestId('refund-lowered-mug');
      expect(message.getAttribute('role')).not.toBe('alert');
      expect(findFiber(message, fiber => fiber.type === Text)?.memoizedProps?.className).toBe('text-muted-foreground');
    }
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  }
  expect(onConfirm).toHaveBeenCalledTimes(2);
  expect(onConfirm.mock.calls[0]).toStrictEqual(onConfirm.mock.calls[1]);
});

it('L2 explains a prior refund without displaying a missing or invalid amount', () => {
  const { show } = setup();
  show({ ...base, loweredBy: 'line' });
  expectQuote(unknown);
  for (const refundedMinor of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    show({ ...lowered, refundedMinor });
    expectQuote(unknown);
  }
});

it('L3 explains the amount left on the order with or without a previous item refund', () => {
  const { show } = setup();
  for (const line of [base, lowered]) {
    show({ ...line, loweredBy: 'order' });
    expectQuote(order);
  }
});

it('L4 shows nothing on a ready line without loweredBy', () => {
  const { show } = setup();
  show({ ...base, refundedMinor: 360 });
  expect(screen.queryByTestId('refund-lowered-mug')).toBeNull();
});

it('L5 puts the explanation under the second item only, even when the quote lists it first', () => {
  const cup = { id: 'cup', name: 'Cup', quantity: 1, totalMinor: 500, taxMinor: 100 };
  const { show } = setup({ lines: [cup, mug], orderTotalMinor: 3000 });
  plus('cup');
  show(lowered, { totalMinor: 1440, lines: [lowered, { ...base, orderLineId: 'cup', netMinor: 500, taxMinor: 100 }] });
  expect(screen.queryByTestId('refund-lowered-cup')).toBeNull();
  expect(screen.getByTestId('refund-line-mug').nextElementSibling).toBe(screen.getByTestId('refund-lowered-mug'));
  expect(screen.getByTestId('refund-lowered-mug').textContent).toBe(known);
});

it('L6 hides the explanation for loading, refused, failed and mismatched quotes', () => {
  const { show } = setup();
  for (const status of ['loading', 'refused', 'failed'] as const) {
    show(lowered, { status });
    expect(screen.queryByTestId('refund-lowered-mug')).toBeNull();
  }
  show(lowered, { selectionKey: 'another selection' });
  expect(screen.queryByTestId('refund-lowered-mug')).toBeNull();
});

it('L7 keeps the local figures and adds no explanation without a quote', () => {
  setup();
  expect(screen.queryByTestId(/^refund-lowered-/)).toBeNull();
  expect(screen.queryByText(/^Lowered/)).toBeNull();
  expect(screen.getByTestId('refund-line-amount-mug').textContent).toBe('12.00');
  expect(screen.getByTestId('refund-total').textContent).toBe('$12.00');
});

it('L8 shows all three explanations in the stacked row', () => {
  const { show } = setup({ lineLayout: 'stacked' });
  show(lowered);
  expectQuote(known);
  expect(within(screen.getByTestId('refund-line-mug')).getByTestId('refund-lowered-mug').textContent).toBe(known);
  show({ ...base, loweredBy: 'line' });
  expectQuote(unknown);
  show({ ...lowered, loweredBy: 'order' });
  expectQuote(order);
});

it('L9 writes the earlier JPY refund without decimals', () => {
  const { show } = setup({ currency: 'JPY' });
  show(lowered);
  expect(screen.getByTestId('refund-lowered-mug').textContent).toBe('Lowered: ¥360 was already refunded for this item.');
});

it('L10 hides the reason after a quantity edit until the next matching quote', () => {
  const { show } = setup();
  show(lowered);
  expectQuote(known);
  plus('mug');
  expect(screen.queryByTestId('refund-lowered-mug')).toBeNull();
  show({ ...lowered, quantity: 2, netMinor: 1700, taxMinor: 340 }, { totalMinor: 2040 });
  expect(screen.getByTestId('refund-lowered-mug').textContent).toBe(known);
});

it('L11 hides both reasons on a stock-only line', () => {
  const { show } = setup();
  for (const loweredBy of ['line', 'order'] as const) {
    show({ ...lowered, loweredBy, stockOnly: true, netMinor: 0, taxMinor: 0 }, { totalMinor: 0 });
    expect(screen.queryByTestId('refund-lowered-mug')).toBeNull();
  }
});

it('D1 keeps the border on the table row without a quote', () => {
  setup();
  expect(screen.queryByTestId('refund-line-divider-mug')).toBeNull();
  expect(renderedClasses(screen.getByTestId('refund-line-mug'))).toContain('border-b');
});

it('D2 puts the table divider after the lowered message', () => {
  const { show } = setup();
  show(lowered);
  const divider = screen.getByTestId('refund-line-divider-mug');
  expect(screen.getByTestId('refund-lowered-mug').nextElementSibling).toBe(divider);
  expect(renderedClasses(screen.getByTestId('refund-line-mug'))).not.toContain('border-b');
  expect(renderedClasses(divider)).toContain('border-b');
});

it('D3 puts the table divider after a refused quantity', () => {
  setup();
  fireEvent.click(quantityBox('mug'));
  fireEvent.click(screen.getByTestId('count-popover-keypad-key-5'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  expect(screen.getByTestId('refund-qty-error-mug').nextElementSibling).toBe(screen.getByTestId('refund-line-divider-mug'));
  expect(renderedClasses(screen.getByTestId('refund-line-mug'))).not.toContain('border-b');
});

it('D4 puts one table divider after the keypad refusal and the lowered message', () => {
  const { show } = setup();
  show(lowered);
  fireEvent.click(quantityBox('mug'));
  for (const digit of '9780201379624') fireEvent.click(screen.getByTestId(`count-popover-keypad-key-${digit}`));
  fireEvent.click(screen.getByTestId('count-popover-overlay'));
  const row = screen.getByTestId('refund-line-mug');
  const error = screen.getByTestId('refund-qty-error-mug');
  const message = screen.getByTestId('refund-lowered-mug');
  expect(renderedClasses(row)).not.toContain('border-b');
  expect(row.nextElementSibling).toBe(error);
  expect(error.nextElementSibling).toBe(message);
  expect(message.nextElementSibling).toBe(screen.getByTestId('refund-line-divider-mug'));
});

it('D5 adds no divider to a stacked line with a lowered message', () => {
  const { show } = setup({ lineLayout: 'stacked' });
  show(lowered);
  expect(screen.queryByTestId('refund-line-divider-mug')).toBeNull();
});
