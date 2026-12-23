import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { priceRefund } from '@tallyui/core/server';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { Text } from '../ui/text';
import { findFiber } from './fiber';
import { plus } from './refund-quantity';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

const soap = {
  lines: [{ id: 'l', name: 'Soap', quantity: 10, totalMinor: 990, taxMinor: 188, taxLines: [{ code: 'VAT', ratePpm: 190000, amountMinor: 188 }] }],
  refunds: [{ lines: [{ orderLineId: 'l', quantity: 4 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1178, refundedMinor: 472,
};
const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const storeTax = { taxMinor: 18, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 99, taxMinor: 18 }] };
const ready = {
  status: 'ready' as const, totalMinor: 117,
  lines: [{ orderLineId: 'l', quantity: 1, netMinor: 99, taxMinor: 18, stockOnly: false }],
  tax: storeTax,
};
const classOf = (testID: string) => String(findFiber(screen.getByTestId(testID), (fiber) => fiber.type === Text)?.memoizedProps?.className ?? '');
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });

afterEach(() => cleanup());

function setup(overrides: Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const onRetry = vi.fn();
  const props = { ...soap, onConfirm, onCancel, onSelectionChange, onRetry, ...overrides };
  render(<PortalHost />);
  const { rerender } = render(<RefundForm {...props} />);
  const key = () => onSelectionChange.mock.lastCall![0].selectionKey;
  const quote = (q: Omit<RefundQuote, 'selectionKey'>) => rerender(<RefundForm {...props} quote={{ selectionKey: key(), ...q }} />);
  return { props, rerender, key, quote, onConfirm, onRetry };
}

it('Row 9 loading or offline disables Confirm but allows Cancel', () => {
  const { props, quote, rerender, key, onConfirm } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  for (const change of ['loading', 'offline']) {
    quote(ready);
    fireEvent.click(screen.getByTestId('refund-submit'));
    expect((screen.getByTestId('refund-confirm') as HTMLButtonElement).disabled).toBe(false);
    if (change === 'loading') quote({ status: 'loading' });
    else rerender(<RefundForm {...props} online={false} quote={{ selectionKey: key(), ...ready }} />);
    const button = screen.getByTestId('refund-confirm') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    fireEvent.click(within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  }
});

it('pin 1: a loading quote shows the estimate, marked and muted, with Confirm off', () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'loading' });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
  expect(classOf('refund-estimate-label')).toContain('text-muted-foreground');
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(118));
  expect(classOf('refund-total')).toContain('text-muted-foreground');
  expect(classOf('refund-total')).not.toContain('font-semibold');
  expect(classOf('refund-line-amount-l')).toContain('text-muted-foreground');

  quote(ready);
  expect(screen.queryByTestId('refund-estimate-label')).toBeNull();
  expect(classOf('refund-total')).toContain('font-semibold');
});

it('pin 2: Confirm never sends an estimate after the selection changes', async () => {
  const { quote, onConfirm } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote(ready);
  fireEvent.click(screen.getByTestId('refund-submit'));
  plus('l');
  expect((screen.getByTestId('refund-confirm') as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([]);
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');

  quote({
    status: 'ready', totalMinor: 234,
    lines: [{ orderLineId: 'l', quantity: 2, netMinor: 198, taxMinor: 36, stockOnly: false }],
    tax: { taxMinor: 36 },
  });
  // The step asked about 1.17, so it closes and the new amount is asked about afresh.
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByTestId('refund-moved').textContent).toContain(`It is now ${eur(234)}.`);
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect((screen.getByTestId('refund-confirm') as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'l', quantity: 2, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 234, destination: 'cash', reason: 'Damaged',
  }, { tax: { taxMinor: 36 } }]]);
});

it("pin 3: sends the ready quote's total and tax, not priceRefund's", async () => {
  expect(priceRefund(soap.lines, soap.refunds, [{ orderLineId: 'l', quantity: 1, restock: true }]).totalMinor).toBe(118);
  const { quote, onConfirm } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote(ready);
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(117));
  expect(screen.getByTestId('refund-line-amount-l').textContent).toBe('1.17');
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(117)} in cash`);
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'l', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 117, destination: 'cash', reason: 'Damaged',
  }, { tax: storeTax }]]);
});

it('L4 keeps the stock-only label offline for a ready quote', () => {
  const { quote } = setup({ online: false });
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'l', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] });
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(submit.textContent).toBe('Return to stock');
});

it('L6 keeps the generic label offline while the quote is loading', () => {
  const { quote } = setup({ online: false });
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'loading' });
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(submit.textContent).toBe('Process Refund');
});

it('pin 4: a stock-only ready quote at 0 confirms and says no money goes back', async () => {
  const { quote, onConfirm } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'l', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] });
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  expect(screen.getByTestId('refund-stock-only').textContent).toBe('No money goes back. The items return to stock only.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByTestId('refund-submit').textContent).toBe('Return to stock');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe('Return the items on Order #1042 to stock? No money goes back.');
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'l', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 0, destination: 'cash', reason: 'Damaged',
  }, {}]]);
});

it('a ready quote with only stock-only lines but a shipping total refunds that total', async () => {
  const { quote, onConfirm } = setup({ ...fixture, refundableShippingMinor: 500 });
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '5,00' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({
    status: 'ready', totalMinor: 500,
    lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }],
  });
  expect(screen.queryByTestId('refund-stock-only')).toBeNull();
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(500));
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(false);
  expect(submit.textContent).not.toBe('Return to stock');
  expect(submit.textContent).toContain(eur(500));
  fireEvent.click(submit);
  const confirmText = screen.getByTestId('refund-confirm-text').textContent;
  expect(confirmText).toContain(eur(500));
  expect(confirmText).not.toContain('No money goes back');
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'line-b', quantity: 1, restock: true }],
    shippingMinor: 500, adjustmentMinor: 0, totalMinor: 500, destination: 'cash', reason: 'Damaged',
  }, {}]]);
});

it("a loading quote's estimate includes shipping and adjustment", () => {
  const { quote } = setup({ ...fixture, refundableShippingMinor: 500 });
  plus('line-a');
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1.00' } });
  quote({ status: 'loading' });
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(550));
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
});

it("sends the ready quote's total with shipping, adjustment and v2 cash rounding as entered", async () => {
  const { quote, onConfirm } = setup({ ...fixture, refundableShippingMinor: 500, cashRoundingMinor: 2, refundVersion: 2 });
  plus('line-a');
  plus('line-a');
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '5,00' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1.00' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: 1999, lines: [], tax: { taxMinor: 300 } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'line-a', quantity: 2, restock: true }, { orderLineId: 'line-b', quantity: 1, restock: true }],
    shippingMinor: 500, adjustmentMinor: -100, cashRoundingMinor: 2, totalMinor: 1999, destination: 'cash', reason: 'Damaged',
  }, { tax: { taxMinor: 300 } }]]);
});

it('a ready quote goes stale when the adjustment changes', () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote(ready);
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-0.10' } });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
});

it('refuses a ready quote at 0 that is not all stock-only', () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'l', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: false }] });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  quote({ status: 'ready', totalMinor: 0 });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  quote({ status: 'ready', totalMinor: 0, lines: [] });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByTestId('refund-stock-only')).toBeNull();
});

it('refuses a ready quote at 0 when only some lines are stock-only', () => {
  const { quote } = setup(fixture);
  plus('line-a');
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({
    status: 'ready',
    totalMinor: 0,
    lines: [
      { orderLineId: 'line-a', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true },
      { orderLineId: 'line-b', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: false },
    ],
  });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByTestId('refund-stock-only')).toBeNull();
});

it('refuses a negative ready quote even when every line is stock-only', () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: -5, lines: [{ orderLineId: 'l', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] });
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByTestId('refund-stock-only')).toBeNull();
});

it('skips the local cap with a quote and keeps it without', async () => {
  const { quote, onConfirm } = setup({ refundedMinor: 1100 });
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${eur(78)}.`);
  quote({ status: 'loading' });
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  quote(ready);
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'l', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 117, destination: 'cash', reason: 'Damaged',
  }, { tax: storeTax }]]);
});

it('sends no tax when a ready quote has none', async () => {
  const { quote, onConfirm } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready', totalMinor: 117, lines: ready.lines });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toStrictEqual([[{
    lines: [{ orderLineId: 'l', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 117, destination: 'cash', reason: 'Damaged',
  }, {}]]);
});

it('treats a ready quote without a whole total as not ready', () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'ready' });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
  quote({ status: 'ready', totalMinor: 1.5 });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
});

it('keeps Confirm off with a ready quote while offline', () => {
  const { quote } = setup({ online: false });
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote(ready);
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
});

it("shows a refused quote's message with Confirm off, and not once it is stale", () => {
  const { quote } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'refused', message: 'The store has already refunded this.' });
  expect(screen.getByTestId('refund-quote-refused').textContent).toBe('The store has already refunded this.');
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  quote({ status: 'refused' });
  expect(screen.getByTestId('refund-quote-refused').textContent).toBe('The store refused this refund.');
  plus('l');
  expect(screen.queryByTestId('refund-quote-refused')).toBeNull();
});

it('offers Retry on a failed quote', () => {
  const { quote, onRetry, props, rerender, key } = setup();
  plus('l');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  quote({ status: 'failed' });
  expect(screen.getByTestId('refund-quote-failed').textContent).toBe("Couldn't get the store's figure");
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByTestId('refund-quote-retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
  rerender(<RefundForm {...props} onRetry={undefined} quote={{ selectionKey: key(), status: 'failed' }} />);
  expect(screen.queryByTestId('refund-quote-retry')).toBeNull();
});
