import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, formatMoney, MoneyFormatProvider, type TallyConnector } from '@tallyui/core';
import { priceRefund, refundPayloadErrors } from '@tallyui/core/server';
import { refundTaxOf } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps, type RefundFormValue } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { renderedClasses } from './fiber';
import { minus, plus } from './refund-quantity';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });

beforeEach(() => { render(<PortalHost />); });
afterEach(() => cleanup());

function renderForm(overrides: Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const props = { ...fixture, onConfirm, onCancel, ...overrides };
  return { ...render(<RefundForm {...props} />), props, onConfirm, onCancel };
}

it('NK2: refund fields and totals have muted labels and the unavailable method uses help text', () => {
  renderForm({ refundableShippingMinor: 500, originalMethod: { title: 'Card', available: false } });
  for (const id of ['refund-shipping-label', 'refund-adjustment-label', 'refund-reason-label']) {
    const classes = renderedClasses(document.getElementById(id)!);
    expect(classes).toContain('text-muted-foreground');
    expect(classes).not.toContain('text-foreground');
  }
  const help = renderedClasses(screen.getByTestId('refund-method-unavailable'));
  expect(help).toContain('text-xs');
  expect(help).not.toContain('text-base');
  for (const label of [screen.getByText('Total'), screen.getByText('Previously Refunded')]) {
    const classes = renderedClasses(label);
    expect(classes).toContain('text-muted-foreground');
    expect(classes).not.toContain('text-foreground');
  }
});

it('BC1 keeps the failed quote Retry label at text-sm', () => {
  const onSelectionChange = vi.fn<NonNullable<RefundFormProps['onSelectionChange']>>();
  const { props, rerender } = renderForm({ onSelectionChange, onRetry: vi.fn() });
  plus('line-a');
  const { selectionKey } = onSelectionChange.mock.lastCall![0];
  rerender(<RefundForm {...props} quote={{ selectionKey, status: 'failed' }} />);
  const classes = renderedClasses(within(screen.getByTestId('refund-quote-retry')).getByText('Retry'));
  expect(classes).toContain('text-sm');
  expect(classes).not.toContain('text-base');
});

describe('refunds when live line totals shrink on return', () => {
  const connector = { lineTotalsShrinkOnReturn: true } as unknown as TallyConnector;
  const shirt = fixture.lines[0]!;
  function select(quantity: number, active: TallyConnector | null, overrides: Partial<RefundFormProps> = {}) {
    const onConfirm = vi.fn<(value: RefundFormValue) => void>();
    const form = <RefundForm {...fixture} lines={[shirt]} refunds={[]} refundedMinor={0} onConfirm={onConfirm} onCancel={vi.fn()} {...overrides} />;
    const { unmount } = render(active ? <ConnectorProvider connector={active}>{form}</ConnectorProvider> : form);
    for (let count = 0; count < quantity; count++) plus(shirt.id);
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    return { onConfirm, unmount };
  }

  async function confirm() {
    expect(screen.queryByTestId('refund-invalid')).toBeNull();
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  }

  it.each([
    { selection: 'the first unit', quantity: 1, refunds: [] },
    { selection: 'the remaining two units', quantity: 2, refunds: fixture.refunds },
  ])('refuses $selection without sold figures', ({ quantity, refunds }) => {
    select(quantity, connector, { refunds });
    expect(screen.getByTestId('refund-invalid').textContent).toBe("Update the store's plugin to refund part of Shirt.");
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('confirms a whole line with no earlier refunds at its live price', async () => {
    const { onConfirm } = select(3, connector);
    await confirm();
    const priced = priceRefund([shirt], [], [{ orderLineId: shirt.id, quantity: 3, restock: true }]);
    expect(onConfirm.mock.calls).toStrictEqual([[{
      lines: priced.lines, totalMinor: priced.totalMinor, adjustmentMinor: 0, shippingMinor: 0, reason: 'Damaged', destination: 'cash',
    }, { tax: { taxMinor: priced.taxMinor } }]]);
  });

  it('confirms the second unit at its sold price', async () => {
    const { onConfirm } = select(1, connector, {
      lines: [{ ...shirt, quantity: 2, totalMinor: 200, taxMinor: 50, soldTotalMinor: 400, soldTaxMinor: 100 }], refunds: fixture.refunds,
    });
    await confirm();
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ totalMinor: 250 }), expect.anything());
  });

  it('confirms the identical partial refund without the flag or without a provider', async () => {
    const without = select(1, null);
    await confirm();
    expect(without.onConfirm).toHaveBeenCalledOnce();
    without.unmount();
    const unflagged = select(1, {} as unknown as TallyConnector);
    await confirm();
    expect(unflagged.onConfirm.mock.calls).toStrictEqual(without.onConfirm.mock.calls);
  });
});

// D2: the line amount starts at zero and follows the selected quantity.
it("shows each line's refundable quantity and clamps the stepper at it", () => {
  const { rerender, props } = renderForm();
  expect(screen.getByTestId('refund-remaining-line-a').textContent).toBe('2');
  expect(screen.getByTestId('refund-remaining-line-b').textContent).toBe('1');
  expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('0.00');
  plus('line-a');
  expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('4.00');
  plus('line-a');
  plus('line-a');
  const stepped = () => within(screen.getByTestId('refund-qty-line-a')).queryByText(/^\d+$/)?.textContent;
  expect(stepped()).toBe('2');
  expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('8.00');
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(800));
  rerender(<RefundForm {...props} refunds={[{ lines: [{ orderLineId: 'line-a', quantity: 2 }] }]} />);
  expect(stepped()).toBe('2');
  expect(screen.getByTestId('refund-remaining-line-a').textContent).toBe('1');
  expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('0.00');
});

it('D3: shows the ready quote line amount as a plain decimal', () => {
  const onSelectionChange = vi.fn<NonNullable<RefundFormProps['onSelectionChange']>>();
  const { props, rerender } = renderForm({ onSelectionChange });
  plus('line-a');
  const { selectionKey } = onSelectionChange.mock.lastCall![0];
  rerender(<RefundForm {...props} quote={{
    selectionKey, status: 'ready', totalMinor: 117,
    lines: [{ orderLineId: 'line-a', quantity: 1, netMinor: 99, taxMinor: 18, stockOnly: false }],
  }} />);
  expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('1.17');
});

it('TOGGLE-ARIA-PRESSED: refund destination switches from the original method to cash', () => {
  renderForm({ originalMethod: { title: 'Card', available: true } });
  const original = screen.getByTestId('refund-destination-original_method');
  const cash = screen.getByTestId('refund-destination-cash');
  expect(original.getAttribute('aria-pressed')).toBe('true');
  expect(cash.getAttribute('aria-pressed')).toBe('false');
  expect(original.getAttribute('aria-selected')).toBeNull();
  expect(cash.getAttribute('aria-selected')).toBeNull();
  fireEvent.click(cash);
  expect(original.getAttribute('aria-pressed')).toBe('false');
  expect(cash.getAttribute('aria-pressed')).toBe('true');
  expect(original.getAttribute('aria-selected')).toBeNull();
  expect(cash.getAttribute('aria-selected')).toBeNull();
});

it('Row 2 Cancel keeps every edited field', () => {
  const { onConfirm, onCancel } = renderForm({
    refundableShippingMinor: 500, originalMethod: { title: 'Card', available: true },
  });
  plus('line-a');
  plus('line-a');
  plus('line-b');
  fireEvent.click(screen.getByTestId('refund-restock-line-a'));
  fireEvent.click(screen.getByTestId('refund-restock-line-b'));
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '1.50' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-2.00' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-destination-cash'));
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(within(screen.getByTestId('refund-qty-line-a')).getByText('2')).toBeTruthy();
  expect(within(screen.getByTestId('refund-qty-line-b')).getByText('1')).toBeTruthy();
  expect(screen.getByTestId('refund-restock-line-a').getAttribute('aria-checked')).toBe('false');
  expect(screen.getByTestId('refund-restock-line-b').getAttribute('aria-checked')).toBe('false');
  expect((screen.getByTestId('refund-shipping') as HTMLInputElement).value).toBe('1.50');
  expect((screen.getByTestId('refund-adjustment') as HTMLInputElement).value).toBe('-2.00');
  expect((screen.getByTestId('refund-reason') as HTMLInputElement).value).toBe('Damaged');
  expect(screen.getByTestId('refund-destination-cash').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('refund-destination-original_method').getAttribute('aria-pressed')).toBe('false');
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();
});

it('Row 3 Escape closes only the confirmation in RefundModal', () => {
  const onOpenChange = vi.fn();
  const onConfirm = vi.fn();
  render(<RefundModal {...fixture} open onOpenChange={onOpenChange} onConfirm={onConfirm} />);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.keyDown(screen.getByTestId('refund-confirm-dialog'), { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(within(screen.getByTestId('refund-modal')).getByTestId('refund-submit')).toBeTruthy();
  expect(within(screen.getByTestId('refund-qty-line-b')).getByText('1')).toBeTruthy();
  expect((screen.getByTestId('refund-reason') as HTMLInputElement).value).toBe('Damaged');
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
});

it('Row 4 Confirm sends the displayed local total with shipping and adjustment', async () => {
  const { onConfirm } = renderForm({
    refundableShippingMinor: 500, originalMethod: { title: 'Card', available: true },
  });
  plus('line-a');
  plus('line-b');
  fireEvent.click(screen.getByTestId('refund-restock-line-b'));
  expect(screen.getByTestId('refund-restock-line-b').getAttribute('aria-checked')).toBe('false');
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1.00' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: ' Damaged ' } });
  expect(screen.getByTestId('refund-destination-original_method').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('refund-destination-original_method').getAttribute('aria-selected')).toBeNull();
  fireEvent.click(screen.getByTestId('refund-destination-cash'));
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(1150));
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(1150)} in cash`);
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe(`Refund ${eur(1150)} for Order #1042?`);
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  const value = onConfirm.mock.calls[0][0];
  expect(value).toStrictEqual({
    lines: [
      { orderLineId: 'line-a', quantity: 1, restock: true },
      { orderLineId: 'line-b', quantity: 1, restock: false },
    ],
    shippingMinor: 250, adjustmentMinor: -100, totalMinor: 1150, destination: 'cash', reason: 'Damaged',
  });
  expect(refundPayloadErrors({
    clientRefundId: 'refund-1', orderId: 'order-1', registerId: 'register-1', sessionId: 'session-1',
    createdAt: '2026-11-10T10:00:00.000Z', ...value,
  })).toStrictEqual([]);
});

describe('emptying a refund with rounded line figures', () => {
  function selectBoth() {
    const { onConfirm } = renderForm({ currency: 'JPY', orderTotalMinor: 399, refundedMinor: 0, refunds: [],
      lines: fixture.lines.map(line => ({ ...line, quantity: 1, totalMinor: 200, taxMinor: 0 })) });
    plus('line-a');
    plus('line-b');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Return' } });
    return onConfirm;
  }
  const remaining = formatMoney({ amount: 399, currency: 'JPY' });

  it('F-cap1: shows and submits the remaining total instead of the rounded line sum', async () => {
    const onConfirm = selectBoth();
    expect(screen.getByTestId('refund-total').textContent).toBe(remaining);
    const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    fireEvent.click(screen.getByTestId('refund-confirm'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0].totalMinor).toBe(399);
  });

  it('F-cap3: refuses an emptying refund three minor units over the remaining total for two lines', () => {
    const { onConfirm } = renderForm({ currency: 'JPY', orderTotalMinor: 397, refundedMinor: 0, refunds: [],
      lines: fixture.lines.map(line => ({ ...line, quantity: 1, totalMinor: 200, taxMinor: 0 })) });
    plus('line-a');
    plus('line-b');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Return' } });
    expect(screen.getByTestId('refund-total').textContent).toBe(formatMoney({ amount: 400, currency: 'JPY' }));
    expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${formatMoney({ amount: 397, currency: 'JPY' })}.`);
    const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('F-cap2: does not cap an adjustment over the remaining amount', () => {
    selectBoth();
    fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '1' } });
    expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${remaining}.`);
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  });
});

it('disables confirm without a reason or with nothing to refund', () => {
  renderForm();
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(submit.textContent).toBe('Process Refund');
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Choose something to refund.');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(submit.disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Choose something to refund.');
  plus('line-b');
  expect(submit.disabled).toBe(false);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: '   ' } });
  expect(submit.disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Enter a reason.');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-7.00' } });
  expect(submit.disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe('The refund total must be more than 0.');
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '9.00' } });
  expect(submit.disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${eur(1400)}.`);
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: 'abc' } });
  expect(submit.disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Enter a number.');
});

it('refunds a cash sale in cash and falls back when the original method is unavailable', () => {
  const { rerender, props } = renderForm();
  expect(screen.queryByTestId('refund-destination-cash')).toBeNull();
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(600)} in cash`);
  rerender(<RefundForm {...props} originalMethod={{ title: 'Card', available: false }} />);
  expect(screen.getByTestId('refund-destination-cash').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('refund-destination-cash').getAttribute('aria-selected')).toBeNull();
  expect(screen.getByText('Original payment method refunds are unavailable for this order.')).toBeTruthy();
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(600)} in cash`);
  rerender(<RefundForm {...props} originalMethod={{ title: 'Card', available: true }} />);
  expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(600)} to the original method`);
});

it('caps shipping at what is refundable and hides it when there is none', () => {
  const { rerender, props } = renderForm();
  expect(screen.queryByTestId('refund-shipping')).toBeNull();
  rerender(<RefundForm {...props} refundableShippingMinor={500} />);
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '6' } });
  expect(screen.getByTestId('refund-invalid').textContent).toBe(`Shipping can be at most ${eur(500)}.`);
});

it('D6: adjustment and shipping placeholders use the currency places and store separator', () => {
  const { props, rerender } = renderForm({ refundableShippingMinor: 500 });
  for (const [currency, format, placeholder] of [
    ['EUR', undefined, '0.00'],
    ['EUR', { decimalSeparator: ',', thousandSeparator: '.' }, '0,00'],
    ['JPY', undefined, '0'],
  ] as const) {
    rerender(<MoneyFormatProvider format={format}>
      <RefundForm {...props} currency={currency} />
    </MoneyFormatProvider>);
    for (const id of ['refund-adjustment', 'refund-shipping']) {
      expect(screen.getByTestId(id).getAttribute('placeholder')).toBe(placeholder);
    }
  }
});

it('D7: adjustment and shipping inputs align their text to the right', () => {
  renderForm({ refundableShippingMinor: 500 });
  for (const id of ['refund-adjustment', 'refund-shipping']) {
    expect(renderedClasses(screen.getByTestId(id))).toContain('text-right');
  }
});

// D8: totals, submit and confirmation retain the currency symbol.
it('L1 enables a valid online cash refund and names the amount', () => {
  render(<MoneyFormatProvider locale="en-US">
    <RefundForm {...fixture} online onConfirm={vi.fn()} onCancel={vi.fn()} />
  </MoneyFormatProvider>);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(false);
  expect(screen.getByTestId('refund-order-total').textContent).toBe('€18.00');
  expect(screen.getByTestId('refund-previously-refunded').textContent).toBe('-€4.00');
  expect(screen.getByTestId('refund-total').textContent).toBe('€6.00');
  expect(submit.textContent).toBe('Refund €6.00 in cash');
  fireEvent.click(submit);
  expect(screen.getByTestId('refund-confirm-text').textContent).toBe('Refund €6.00 for Order #1042?');
});

it.each([
  { row: 'L2', originalMethod: undefined, label: 'Refund €6.00 in cash' },
  { row: 'L3', originalMethod: { title: 'Card', available: true }, label: 'Refund €6.00 to the original method' },
])('$row offline disables confirming, says why and keeps "$label"', ({ originalMethod, label }) => {
  render(<MoneyFormatProvider locale="en-US">
    <RefundForm {...fixture} online={false} originalMethod={originalMethod} onConfirm={vi.fn()} onCancel={vi.fn()} />
  </MoneyFormatProvider>);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-submit').textContent).toBe(label);
  expect(screen.getByTestId('refund-offline-reason').textContent).toBe('Refunds need a connection');
});

it('L5 keeps the generic label offline without a selection or reason', () => {
  renderForm({ online: false });
  const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(submit.textContent).toBe('Process Refund');
  plus('line-b');
  expect(submit.disabled).toBe(true);
  expect(submit.textContent).toBe('Process Refund');
});

it('L8 / Row 10 pending confirmation keeps the submit label, stays open and rejects a second press', async () => {
  const onConfirm = vi.fn(() => new Promise<void>(() => {}));
  render(<MoneyFormatProvider locale="en-US">
    <RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />
  </MoneyFormatProvider>);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-submit').textContent).toBe('Refund €6.00 in cash');
  const button = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm') as HTMLButtonElement;
  expect(button.textContent).toBe('Refunding…');
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('Rows 10a and 10c Cancel is disabled and the confirmation stays open until the refund resolves', async () => {
  let resolve!: () => void;
  const onConfirm = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
  renderForm({ onConfirm });
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  const cancel = screen.getByTestId('refund-confirm-cancel') as HTMLButtonElement;
  expect(cancel.disabled).toBe(true);
  fireEvent.click(cancel);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  await act(async () => { resolve(); });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('Rows 10b and 10c Escape keeps both dialogs open in RefundModal and rejection allows retry', async () => {
  let reject!: (error: Error) => void;
  const onConfirm = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
  const onOpenChange = vi.fn();
  render(<RefundModal {...fixture} open onOpenChange={onOpenChange} onConfirm={onConfirm} />);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  fireEvent.keyDown(screen.getByTestId('refund-confirm-dialog'), { key: 'Escape' });
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(screen.getByTestId('refund-modal')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalled();
  await act(async () => { reject(new Error('no_open_session')); });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByTestId('refund-error').textContent).toContain('no_open_session');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect((screen.getByTestId('refund-confirm-cancel') as HTMLButtonElement).disabled).toBe(false);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('Row 11 rejection closes the dialog and keeps the form for retry', async () => {
  const onConfirm = vi.fn(() => Promise.reject(new Error('no_open_session')));
  renderForm({ onConfirm });
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  act(() => {
    fireEvent.click(screen.getByTestId('refund-confirm'));
    fireEvent.click(screen.getByTestId('refund-confirm'));
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByTestId('refund-error').textContent).toContain('no_open_session'));
  // The portal takes the dialog away in an effect, one step after the error is drawn.
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(within(screen.getByTestId('refund-qty-line-b')).getByText('1')).toBeTruthy();
  expect((screen.getByTestId('refund-reason') as HTMLInputElement).value).toBe('Damaged');
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-text').textContent).toBe(`Refund ${eur(600)} for Order #1042?`);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('Row 13 opening the confirmation blurs the adjustment field without changing its value', () => {
  renderForm();
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  const adjustment = screen.getByTestId('refund-adjustment') as HTMLInputElement;
  act(() => { adjustment.focus(); });
  fireEvent.change(adjustment, { target: { value: '-1.00' } });
  expect(document.activeElement).toBe(adjustment);
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(document.activeElement).not.toBe(adjustment);
  expect(adjustment.value).toBe('-1.00');
});

it('shows a thrown error by its message alone, without its class name', async () => {
  class FooError extends Error {
    name = 'FooError';
  }
  renderForm({ onConfirm: vi.fn(() => Promise.reject(new FooError('Finish first'))) });
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(screen.getByTestId('refund-error').textContent).toBe('Finish first'));
});

it('RefundModal titles the order and closes from Cancel', () => {
  const onOpenChange = vi.fn();
  render(<RefundModal {...fixture} open onOpenChange={onOpenChange} onConfirm={vi.fn()} />);
  expect(screen.getByText('Refund Order #1042')).toBeTruthy();
  fireEvent.click(screen.getByTestId('refund-cancel'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('RF1: reads a typed amount in the provider format (#672)', async () => {
  const onConfirm = vi.fn();
  render(<MoneyFormatProvider format={{ decimalSeparator: ',', thousandSeparator: '.' }}>
    <RefundForm {...fixture} orderTotalMinor={200000} refundedMinor={0} onConfirm={onConfirm} onCancel={vi.fn()} />
  </MoneyFormatProvider>);
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '1.234,50' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Goodwill' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  expect(onConfirm.mock.calls[0][0]).toMatchObject({ adjustmentMinor: 123450, totalMinor: 123450 });
});

it.each([
  ['1..50', 'DOT'], ['9.99.', 'DOT'], ['12..5', 'DOT'], ['0.5.0', 'DOT'], ['1,234,56', 'DOT'], ['1.234.56', 'DOT'],
  ['1.234.56', 'COMMA'], ['1,23.45', 'DOT'],
] as const)('C1: refuses the ambiguous adjustment %j in %s like any non-number (#1073)', (text, name) => {
  const format = name === 'DOT' ? { decimalSeparator: '.', thousandSeparator: ',' } : { decimalSeparator: ',', thousandSeparator: '.' };
  render(<MoneyFormatProvider format={format}>
    <RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} />
  </MoneyFormatProvider>);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Goodwill' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: text } });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('refund-invalid').textContent).toBe('Enter a number.');
});

it.each([
  ['1.02 rounded to 1.00 shows and refunds 1.00', 102, 100, -2],
  ['1.03 rounded to 1.05 refunds 1.05, nothing stranded', 103, 105, 2],
] as const)('%s', async (_, lineMinor, orderTotalMinor, cashRoundingMinor) => {
  const { onConfirm, props } = renderForm({
    lines: [{ id: 'a', name: 'Mug', quantity: 1, totalMinor: lineMinor, taxMinor: 0 }],
    refunds: [], refundedMinor: 0, orderTotalMinor, cashRoundingMinor,
  });
  plus('a');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect.soft(screen.queryByTestId('refund-invalid')?.textContent ?? null).toBeNull();
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(orderTotalMinor));
  expect(screen.getByTestId('refund-rounding').textContent).toBe(eur(cashRoundingMinor));
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  const payload: RefundFormValue = onConfirm.mock.calls[0][0];
  expect.soft(payload).toMatchObject({ adjustmentMinor: cashRoundingMinor, totalMinor: orderTotalMinor });
  expect(payload.totalMinor).toBe(props.orderTotalMinor - props.refundedMinor);
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(payload.totalMinor));
  expect(payload.totalMinor).toBe(priceRefund(props.lines, props.refunds, payload.lines).priced.reduce((sum, line) => sum + line.totalMinor, 0) + payload.shippingMinor + payload.adjustmentMinor);
  expect(refundPayloadErrors({
    clientRefundId: 'refund-1', orderId: 'order-1', registerId: 'register-1', sessionId: 'session-1',
    createdAt: '2026-11-10T10:00:00.000Z', ...payload,
  })).toStrictEqual([]);
});

describe('versioned cash rounding', () => {
  const signedCases = [[102, 100, -2], [103, 105, 2]] as const;
  const mug = { id: 'a', name: 'Mug', quantity: 1, totalMinor: 100, taxMinor: 0 };
  const base = { lines: [mug], refunds: [], refundedMinor: 0, orderTotalMinor: 100 };
  const twoLines = { ...base, lines: ['a', 'b'].map(id => ({ ...mug, id, totalMinor: 51 })), cashRoundingMinor: -2, refundVersion: 2 } as const;
  const ids = { clientRefundId: 'refund-1', orderId: 'order-1', registerId: 'register-1', sessionId: 'session-1', createdAt: '2026-11-10T10:00:00Z' };

  async function confirmed({ props, onConfirm }: Pick<ReturnType<typeof renderForm>, 'props' | 'onConfirm'>) {
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    fireEvent.click(screen.getByTestId('refund-submit'));
    const previous = onConfirm.mock.calls.length;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledTimes(previous + 1);
    const payload: RefundFormValue = onConfirm.mock.calls[previous][0];
    if (props.refundVersion === 2) {
      expect(refundPayloadErrors({ ...ids, ...payload }, 2)).toEqual([]);
      const priced = priceRefund(props.lines, props.refunds, payload.lines);
      expect(payload.totalMinor).toBe(priced.totalMinor + payload.shippingMinor + payload.adjustmentMinor + (payload.cashRoundingMinor ?? 0));
    }
    return payload;
  }

  it.each(signedCases)('F1 returns explicit rounding for a cash refund of %i', async (lineMinor, orderTotalMinor, cashRoundingMinor) => {
    const form = renderForm({ ...base, lines: [{ ...mug, totalMinor: lineMinor }], orderTotalMinor, cashRoundingMinor, refundVersion: 2 });
    plus('a');
    expect(screen.getByTestId('refund-rounding').textContent).toBe(eur(cashRoundingMinor));
    const payload = await confirmed(form);
    expect(payload).toMatchObject({ destination: 'cash', cashRoundingMinor, adjustmentMinor: 0, totalMinor: orderTotalMinor });
    expect(refundPayloadErrors({ ...ids, ...payload })).toEqual(['cashRoundingMinor: unknown field for order.refund version 1']);
  });

  it('F2 returns the rounding on the final partial refund', async () => {
    const form = renderForm(twoLines);
    plus('a');
    const first = await confirmed(form);
    const props = { ...form.props, refunds: [{ lines: first.lines }], refundedMinor: first.totalMinor };
    form.rerender(<RefundForm {...props} />);
    // The form stays mounted: the refunded quantity is still in the box and none is left, so the cashier takes it off.
    minus('a');
    plus('b');
    expect(await confirmed({ props, onConfirm: form.onConfirm })).toMatchObject({ adjustmentMinor: 0, cashRoundingMinor: -2, totalMinor: 49 });
  });

  it('F3 omits rounding on a non-emptying partial refund', async () => {
    const form = renderForm(twoLines);
    plus('a');
    const payload = await confirmed(form);
    expect('cashRoundingMinor' in payload).toBe(false);
    expect(payload).toMatchObject({ adjustmentMinor: 0, totalMinor: 51 });
  });

  it('F4 keeps goodwill separate from cash rounding', async () => {
    const form = renderForm({ ...base, lines: [{ ...mug, totalMinor: 103 }], orderTotalMinor: 105, cashRoundingMinor: 2, refundVersion: 2 });
    plus('a');
    fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-0.10' } });
    expect(await confirmed(form)).toMatchObject({ adjustmentMinor: -10, cashRoundingMinor: 2, totalMinor: 95 });
  });

  it.each(signedCases)('F5 returns rounding to the original method on a split sale of %i', async (lineMinor, orderTotalMinor, cashRoundingMinor) => {
    const sale = { ...base, lines: [{ ...mug, totalMinor: lineMinor }], originalMethod: { title: 'Card', available: true }, orderTotalMinor, cashRoundingMinor };
    const form = renderForm({ ...sale, refundVersion: 2 });
    plus('a');
    const payload = await confirmed(form);
    expect(payload).toMatchObject({ destination: 'original_method', cashRoundingMinor, adjustmentMinor: 0, totalMinor: orderTotalMinor });
    expect(payload.totalMinor).toBeLessThanOrEqual(orderTotalMinor - sale.refundedMinor);
    form.unmount();
    const legacy = renderForm(sale);
    plus('a');
    const folded = await confirmed(legacy);
    expect(folded).toMatchObject({ destination: 'original_method', adjustmentMinor: cashRoundingMinor, totalMinor: orderTotalMinor });
    expect('cashRoundingMinor' in folded).toBe(false);
  });

  it.each([{}, { cashRoundingMinor: 0 }])('F6 omits rounding on an unrounded sale: %j', async rounding => {
    const form = renderForm({ ...base, ...rounding, refundVersion: 2 });
    plus('a');
    const payload = await confirmed(form);
    expect('cashRoundingMinor' in payload).toBe(false);
    expect(payload).toMatchObject({ adjustmentMinor: 0, totalMinor: 100 });
  });

  it.each(signedCases)('F7 keeps shipping and goodwill separate from rounding on a split sale of %i', async (lineMinor, orderTotalMinor, cashRoundingMinor) => {
    const sale = {
      ...base, lines: [{ ...mug, totalMinor: lineMinor }], originalMethod: { title: 'Card', available: true },
      refundableShippingMinor: 250, orderTotalMinor: orderTotalMinor + 250, cashRoundingMinor,
    };
    const form = renderForm({ ...sale, refundVersion: 2 });
    plus('a');
    fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
    fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-0.10' } });
    const payload = await confirmed(form);
    expect(payload).toMatchObject({
      destination: 'original_method', shippingMinor: 250, adjustmentMinor: -10, cashRoundingMinor, totalMinor: orderTotalMinor + 250 - 10,
    });
    expect(payload.totalMinor).toBeLessThanOrEqual(sale.orderTotalMinor - sale.refundedMinor);
    form.unmount();

    const legacy = renderForm(sale);
    plus('a');
    fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
    fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-0.10' } });
    const folded = await confirmed(legacy);
    expect(folded).toMatchObject({
      destination: 'original_method', shippingMinor: 250, adjustmentMinor: -10 + cashRoundingMinor, totalMinor: payload.totalMinor,
    });
    expect('cashRoundingMinor' in folded).toBe(false);
  });

  it('F8 confirms the same rounded cash refund for explicit version 1 and the absent version', async () => {
    const sale = { ...base, lines: [{ ...mug, totalMinor: 103 }], orderTotalMinor: 105, cashRoundingMinor: 2 };
    const form = renderForm({ ...sale, refundVersion: 1 });
    plus('a');
    const explicit = await confirmed(form);
    form.unmount();
    const legacy = renderForm(sale);
    plus('a');
    expect(explicit).toStrictEqual(await confirmed(legacy));
  });

  it.each([1, 2] as const)('own-payment-only refunds an unrounded emptying order in full (v%s)', async (v) => {
    const form = renderForm({
      ...base, lines: [{ ...mug, totalMinor: 102 }], orderTotalMinor: 102, cashRoundingMinor: 0, refundVersion: v,
      originalMethod: { title: 'Card', available: true, only: true },
    });
    plus('a');
    expect(screen.queryByTestId('refund-rounding')).toBeNull();
    const payload = await confirmed(form);
    expect(payload).toMatchObject({ destination: 'original_method', adjustmentMinor: 0, totalMinor: 102 });
    expect('cashRoundingMinor' in payload).toBe(false);
    if (v === 2) expect(refundPayloadErrors({ ...ids, ...payload }, 2)).toEqual([]);
  });

  const roundingRefusal = 'This order has cash rounding, so it cannot be refunded to its own payment only.';
  const onlyAvailable = { title: 'Card', available: true, only: true };

  describe('own-payment-only remainder share (#2026)', () => {
    const pair = { ...base, lines: [{ id: 'a', name: 'Mug', quantity: 2, totalMinor: 236, taxMinor: 0 }] };

    async function confirmShare({ onConfirm }: ReturnType<typeof renderForm>, expectedMinor: number) {
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-submit').textContent).toContain(eur(expectedMinor));
      fireEvent.click(screen.getByTestId('refund-submit'));
      expect(screen.getByTestId('refund-confirm-text').textContent).toContain(eur(expectedMinor));
      const previous = onConfirm.mock.calls.length;
      await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
      expect(onConfirm).toHaveBeenCalledTimes(previous + 1);
      const payload: RefundFormValue = onConfirm.mock.calls[previous][0];
      return payload;
    }

    for (const [label, lineMinor, share] of [['R1', 236, -1], ['R2', 234, 1]] as const) {
      it.each([1, 2] as const)(`${label} shows and submits the emptying total with share ${share} (v%s)`, async (version) => {
        const form = renderForm({ ...pair, lines: [{ ...pair.lines[0]!, totalMinor: lineMinor }], orderTotalMinor: 235,
          remainderShareMinor: share, refundVersion: version, originalMethod: onlyAvailable });
        plus('a');
        plus('a');
        expect(screen.getByTestId('refund-total').textContent).toBe(eur(235));
        expect(screen.getByTestId('refund-remainder').textContent).toBe(eur(share));
        const payload = await confirmShare(form, 235);
        expect(payload).toMatchObject({ totalMinor: 235, adjustmentMinor: 0, destination: 'original_method' });
        expect(screen.getByTestId('refund-total').textContent).toBe(eur(payload.totalMinor));
        expect('cashRoundingMinor' in payload).toBe(false);
        if (version === 2) expect(refundPayloadErrors({ ...ids, ...payload }, 2)).toEqual([]);
      });
    }

    it('R3 submits the same payload for a zero or absent share', async () => {
      const props = { ...pair, orderTotalMinor: 236, refundVersion: 2, originalMethod: onlyAvailable } as const;
      const zero = renderForm({ ...props, remainderShareMinor: 0 });
      plus('a');
      plus('a');
      expect(screen.queryByTestId('refund-remainder')).toBeNull();
      const payload = await confirmed(zero);
      zero.unmount();
      const absent = renderForm(props);
      plus('a');
      plus('a');
      expect(screen.queryByTestId('refund-remainder')).toBeNull();
      expect(await confirmed(absent)).toStrictEqual(payload);
    });

    it('R4 ignores the share on a non-emptying refund', async () => {
      const form = renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: -1, refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      expect(screen.getByTestId('refund-total').textContent).toBe(eur(118));
      expect(screen.queryByTestId('refund-remainder')).toBeNull();
      expect((await confirmShare(form, 118)).totalMinor).toBe(118);
    });

    it('R5 still refuses sale cash rounding when a share is supplied', () => {
      const { onConfirm } = renderForm({ ...pair, orderTotalMinor: 234, cashRoundingMinor: -2, remainderShareMinor: -1,
        refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe(roundingRefusal);
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByTestId('refund-submit'));
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('R6 ignores the share when the cashier can choose a destination', async () => {
      const form = renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: -1, refundVersion: 2,
        originalMethod: { title: 'Card', available: true } });
      plus('a');
      plus('a');
      expect(screen.getByTestId('refund-total').textContent).toBe(eur(236));
      expect(screen.queryByTestId('refund-remainder')).toBeNull();
      expect((await confirmShare(form, 236)).totalMinor).toBe(236);
    });

    it('R7 refuses a non-integer share without displaying it', () => {
      renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: 0.5, refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe('The remainder share must be a whole number of minor units.');
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByTestId('refund-remainder')).toBeNull();
    });

    it('R8 refuses a share that exceeds the remaining refund amount', () => {
      renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: 1, refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe(`You can refund at most ${eur(236)}.`);
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    });

    it('R9 a choice-mode form ignores a non-integer share', async () => {
      const form = renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: 0.5, refundVersion: 2,
        originalMethod: { title: 'Card', available: true } });
      plus('a');
      plus('a');
      const payload = await confirmShare(form, 236);
      expect(screen.queryByTestId('refund-invalid')).toBeNull();
      expect(payload.totalMinor).toBe(236);
    });

    it('R10 cash rounding is refused ahead of a non-integer share', () => {
      const { onConfirm } = renderForm({ ...pair, orderTotalMinor: 234, cashRoundingMinor: -2, remainderShareMinor: 0.5,
        refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe(roundingRefusal);
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByTestId('refund-submit'));
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('R11 an unsafe share is refused even on a partial refund', () => {
      renderForm({ ...pair, orderTotalMinor: 236, remainderShareMinor: Number.MAX_SAFE_INTEGER + 1,
        refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe('The remainder share must be a whole number of minor units.');
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    });

    const pairWithBasis = {
      ...pair, orderTotalMinor: 236, refundVersion: 2, originalMethod: onlyAvailable,
      unroundedBasis: { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '2.36' }] },
    } as const;

    it.each([-1, 1])('T1 refuses a basis with share %s on the emptying refund', (share) => {
      renderForm({ ...pairWithBasis, remainderShareMinor: share });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.getByTestId('refund-invalid').textContent).toBe("The store's refund figures for this order do not match its totals. Refund this order in your store.");
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    });

    it('T2 refunds the paid figure with a basis and zero share', () => {
      renderForm({ ...pairWithBasis, remainderShareMinor: 0 });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.queryByTestId('refund-invalid')).toBeNull();
      expect(screen.getByTestId('refund-total').textContent).toBe(eur(236));
    });

    it('T3 allows a basis with a non-zero share on a partial refund', () => {
      renderForm({ ...pairWithBasis, remainderShareMinor: -1 });
      plus('a');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      expect(screen.queryByTestId('refund-invalid')).toBeNull();
    });

    // #2029: priceRefund adds net and tax, so a 236 gross line is 200 net + 36 tax at 18%.
    const taxed = { ...pair, lines: [{ id: 'a', name: 'Mug', quantity: 2, totalMinor: 200, taxMinor: 36,
      taxLines: [{ code: 'VAT', ratePpm: 180_000, amountMinor: 36 }] }] };
    const extraOf = ({ onConfirm }: ReturnType<typeof renderForm>) => onConfirm.mock.calls.at(-1)![1];

    for (const [label, share, orderTotalMinor] of [['S1', -1, 235], ['S2', 1, 237]] as const) {
      it.each([1, 2] as const)(`${label} an emptying refund with share ${share} passes no tax (v%s)`, async (version) => {
        const form = renderForm({ ...taxed, orderTotalMinor, remainderShareMinor: share, refundVersion: version, originalMethod: onlyAvailable });
        plus('a');
        plus('a');
        const payload = await confirmShare(form, orderTotalMinor);
        expect(payload).toMatchObject({ totalMinor: orderTotalMinor, adjustmentMinor: 0, destination: 'original_method' });
        expect(payload).not.toHaveProperty('tax');
        expect(extraOf(form)).toStrictEqual({});
      });
    }

    it.each([0, undefined])('S3 an emptying refund with share %s keeps the tax record', async (share) => {
      const form = renderForm({ ...taxed, orderTotalMinor: 236, ...(share === undefined ? {} : { remainderShareMinor: share }),
        refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      plus('a');
      const payload = await confirmShare(form, 236);
      const extra = extraOf(form);
      expect(extra).toStrictEqual({ tax: refundTaxOf({ lines: taxed.lines, refunds: [], request: payload.lines }) });
      expect(extra.tax.taxMinor).toBe(36);
    });

    it('S4 a non-emptying refund keeps the tax record when a share is supplied', async () => {
      const form = renderForm({ ...taxed, orderTotalMinor: 236, remainderShareMinor: -1, refundVersion: 2, originalMethod: onlyAvailable });
      plus('a');
      const payload = await confirmShare(form, 118);
      const extra = extraOf(form);
      expect(extra).toStrictEqual({ tax: refundTaxOf({ lines: taxed.lines, refunds: [], request: payload.lines }) });
      expect(extra.tax.taxMinor).toBe(18);
    });

    it('S5 a choice-mode emptying refund keeps the tax record and ignores the share', async () => {
      const form = renderForm({ ...taxed, orderTotalMinor: 236, remainderShareMinor: -1, refundVersion: 2,
        originalMethod: { title: 'Card', available: true } });
      plus('a');
      plus('a');
      const payload = await confirmShare(form, 236);
      expect(payload.totalMinor).toBe(236);
      expect(extraOf(form)).toStrictEqual({ tax: refundTaxOf({ lines: taxed.lines, refunds: [], request: payload.lines }) });
    });

    // #2037 F1: 424 net + 76 tax = 500 gross shipping, refunded in full with both lines.
    const shipped = { ...taxed, refundVersion: 2 as const, originalMethod: onlyAvailable, refundableShippingMinor: 500,
      shippingLines: [{ totalMinor: 424, taxMinor: 76, taxLines: [{ code: 'VAT', ratePpm: 180_000, amountMinor: 76 }] }] };
    async function refundAllWithShipping(share: number, orderTotalMinor: number) {
      const form = renderForm({ ...shipped, remainderShareMinor: share, orderTotalMinor });
      plus('a');
      plus('a');
      fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '5,00' } });
      return { form, payload: await confirmShare(form, orderTotalMinor) };
    }

    it('S6 an emptying refund that also refunds shipping with share -1 passes no tax', async () => {
      const { form, payload } = await refundAllWithShipping(-1, 735);
      expect(payload).toMatchObject({ totalMinor: 735, shippingMinor: 500, adjustmentMinor: 0, destination: 'original_method' });
      expect(payload).not.toHaveProperty('tax');
      expect(extraOf(form)).toStrictEqual({});
    });

    it("S6c the same refund with share 0 records the lines' and shipping's tax", async () => {
      const { form } = await refundAllWithShipping(0, 736);
      expect(extraOf(form).tax.taxMinor).toBe(36 + 76);
    });
  });

  it.each([[102, 100, -2], [103, 105, 2]] as const)('own-payment-only refuses an order with cash rounding (%i)', (lineMinor, orderTotalMinor, cashRoundingMinor) => {
    const { onConfirm } = renderForm({
      ...base, lines: [{ ...mug, totalMinor: lineMinor }], orderTotalMinor, cashRoundingMinor, refundVersion: 2, originalMethod: onlyAvailable,
    });
    plus('a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect(screen.getByTestId('refund-invalid').textContent).toBe(roundingRefusal);
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('refund-submit'));
    expect(screen.queryByTestId('refund-confirm')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('own-payment-only refuses cash rounding on a partial refund too', () => {
    renderForm({ ...twoLines, originalMethod: onlyAvailable });
    plus('a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect(screen.getByTestId('refund-invalid').textContent).toBe(roundingRefusal);
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  });
});

it('a final partial refund that completes the order also carries the rounding', async () => {
  const { rerender, props, onConfirm } = renderForm({
    lines: ['a', 'b'].map((id) => ({ id, name: id, quantity: 1, totalMinor: 51, taxMinor: 0 })),
    refunds: [], refundedMinor: 0, orderTotalMinor: 100, cashRoundingMinor: -2,
  });
  plus('a');
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(51));
  expect(screen.queryByTestId('refund-rounding')).toBeNull();
  const refunds = [{ lines: [{ orderLineId: 'a', quantity: 1 }] }];
  rerender(<RefundForm {...props} refunds={refunds} refundedMinor={51} />);
  minus('a');
  plus('b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect.soft(screen.queryByTestId('refund-invalid')?.textContent ?? null).toBeNull();
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(49));
  expect(screen.getByTestId('refund-rounding').textContent).toBe(eur(-2));
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  const payload: RefundFormValue = onConfirm.mock.calls[0][0];
  expect(payload).toMatchObject({ adjustmentMinor: -2, totalMinor: 49 });
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(payload.totalMinor));
  expect(payload.totalMinor).toBe(priceRefund(props.lines, refunds, payload.lines).priced.reduce((sum, line) => sum + line.totalMinor, 0) + payload.shippingMinor + payload.adjustmentMinor);
  expect(refundPayloadErrors({
    clientRefundId: 'refund-1', orderId: 'order-1', registerId: 'register-1', sessionId: 'session-1',
    createdAt: '2026-11-10T10:00:00.000Z', ...payload,
  })).toStrictEqual([]);
});

it('a form whose lines are all refunded already shows no rounding', () => {
  renderForm({
    lines: ['a', 'b'].map((id) => ({ id, name: id, quantity: 1, totalMinor: 51, taxMinor: 0 })),
    refunds: [{ lines: [{ orderLineId: 'a', quantity: 1 }, { orderLineId: 'b', quantity: 1 }] }],
    refundedMinor: 0, orderTotalMinor: 100, cashRoundingMinor: -2,
  });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '0.10' } });
  expect(screen.queryByTestId('refund-rounding')).toBeNull();
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(10));
});

it('a cash refund off the increment says so', () => {
  const { rerender, props } = renderForm({
    lines: [{ id: 'a', name: 'Mug', quantity: 1, totalMinor: 51, taxMinor: 0 }],
    refunds: [], refundedMinor: 0, orderTotalMinor: 51, cashIncrementMinor: 5,
  });
  plus('a');
  expect(screen.getByTestId('refund-cash-step').textContent).toBe(`Cash cannot pay ${eur(51)} exactly. The smallest cash step is ${eur(5)}.`);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(false);
  rerender(<RefundForm {...props} cashIncrementMinor={undefined} />);
  expect(screen.queryByTestId('refund-cash-step')).toBeNull();
  rerender(<RefundForm {...props} lines={[{ ...props.lines[0], totalMinor: 50 }]} orderTotalMinor={50} />);
  expect(screen.queryByTestId('refund-cash-step')).toBeNull();
  rerender(<RefundForm {...props} originalMethod={{ title: 'Card', available: true }} />);
  expect(screen.queryByTestId('refund-cash-step')).toBeNull();
});

it('a final refund with a typed adjustment and shipping carries both with the rounding', async () => {
  const { onConfirm, props } = renderForm({
    lines: [{ id: 'a', name: 'Mug', quantity: 1, totalMinor: 102, taxMinor: 0 }],
    refunds: [], refundedMinor: 0, orderTotalMinor: 110, refundableShippingMinor: 10, cashRoundingMinor: -2,
  });
  plus('a');
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '0.10' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-0.05' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(105));
  expect(screen.getByTestId('refund-rounding').textContent).toBe(eur(-2));
  expect.soft(screen.queryByTestId('refund-invalid')?.textContent ?? null).toBeNull();
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  const payload: RefundFormValue = onConfirm.mock.calls[0][0];
  expect(payload).toMatchObject({ shippingMinor: 10, adjustmentMinor: -7, totalMinor: 105 });
  expect(screen.getByTestId('refund-total').textContent).toBe(eur(payload.totalMinor));
  expect(payload.totalMinor).toBe(priceRefund(props.lines, props.refunds, payload.lines).priced.reduce((sum, line) => sum + line.totalMinor, 0) + payload.shippingMinor + payload.adjustmentMinor);
  expect(refundPayloadErrors({
    clientRefundId: 'refund-1', orderId: 'order-1', registerId: 'register-1', sessionId: 'session-1',
    createdAt: '2026-11-10T10:00:00.000Z', ...payload,
  })).toStrictEqual([]);
});

describe('the refund tax (ADR-097)', () => {
  it("F1: confirm passes the refund's tax as onConfirm's second argument, and the payload has no tax key", async () => {
    const lines = fixture.lines.map((line) => line.id === 'line-a'
      ? { ...line, taxLines: [{ code: 'VAT', ratePpm: 200_000, amountMinor: 200 }] } : line);
    const { onConfirm } = renderForm({ lines });
    plus('line-a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    fireEvent.click(screen.getByTestId('refund-submit'));
    fireEvent.click(screen.getByTestId('refund-confirm'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const call = onConfirm.mock.calls[0];
    expect(call).toHaveLength(2);
    expect(call[0]).not.toHaveProperty('tax');
    expect(call[1]).toStrictEqual({ tax: refundTaxOf({ lines, refunds: fixture.refunds, request: call[0].lines }) });
    const { taxMinor } = priceRefund(lines, fixture.refunds, call[0].lines);
    expect(call[1].tax.rates).toMatchObject([{ code: 'VAT', ratePpm: 200_000, taxMinor }]);
    expect(call[1].tax.taxMinor).toBe(taxMinor);
  });

  it('F2: a shipping refund records its tax with shippingLines and no tax without', async () => {
    const shippingLines = [{ totalMinor: 1000, taxMinor: 100, taxLines: [{ code: 'VAT', ratePpm: 100_000, amountMinor: 100 }] }];
    for (const withRows of [true, false]) {
      const { onConfirm, unmount } = renderForm({ refundableShippingMinor: 1100, ...(withRows ? { shippingLines } : {}) });
      fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '11.00' } });
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      fireEvent.click(screen.getByTestId('refund-submit'));
      fireEvent.click(screen.getByTestId('refund-confirm'));
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
      expect(onConfirm.mock.calls[0][1]).toStrictEqual(withRows
        ? { tax: { taxMinor: 100, rates: [{ code: 'VAT', ratePpm: 100_000, netMinor: 1000, taxMinor: 100 }] } }
        : {});
      unmount();
    }
  });

  it('F3: with a single-rate orderTaxLines a line with no rows takes that rate; without it the tax is unassigned', async () => {
    for (const withRows of [true, false]) {
      const { onConfirm, unmount } = renderForm(withRows ? { orderTaxLines: [{ code: 'VAT', ratePpm: 200_000 }] } : {});
      plus('line-b');
      fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
      fireEvent.click(screen.getByTestId('refund-submit'));
      fireEvent.click(screen.getByTestId('refund-confirm'));
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
      const extra = onConfirm.mock.calls[0][1];
      if (withRows) {
        expect(extra.tax.rates).toMatchObject([{ code: 'VAT', ratePpm: 200_000, taxMinor: 100 }]);
        expect(extra.tax.taxMinor).toBe(100);
      } else expect(extra).toStrictEqual({ tax: { taxMinor: 100 } });
      unmount();
    }
  });
});

describe('own-payment-only destination', () => {
  const only = { title: 'Card', available: true, only: true };
  const reason = () => fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });

  it('own-payment-only refunds to the original method with no cash option', async () => {
    const { onConfirm } = renderForm({ originalMethod: only });
    plus('line-b');
    reason();
    expect(screen.getByTestId('refund-destination-only').textContent).toBe('Refund to Card');
    expect(screen.queryByTestId('refund-destination-cash')).toBeNull();
    expect(screen.queryByTestId('refund-destination-original_method')).toBeNull();
    expect(screen.getByTestId('refund-submit').textContent).toBe(`Refund ${eur(600)} to the original method`);
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0][0].destination).toBe('original_method');
  });

  it('own-payment-only shows no cash-step notice', () => {
    const { rerender, props } = renderForm({ originalMethod: only, cashIncrementMinor: 5 });
    plus('line-b');
    fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '0.01' } });
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(601));
    expect(screen.queryByTestId('refund-cash-step')).toBeNull();
    rerender(<RefundForm {...props} originalMethod={{ title: 'Card', available: true }} />);
    fireEvent.click(screen.getByTestId('refund-destination-cash'));
    expect(screen.getByTestId('refund-cash-step')).toBeTruthy();
  });

  it('L7 own-payment-only with the provider unable to refund offers nothing and cannot confirm', () => {
    const { onConfirm } = renderForm({ originalMethod: { ...only, available: false } });
    plus('line-b');
    reason();
    expect(screen.queryByTestId('refund-invalid')).toBeNull();
    expect(screen.getAllByText('Original payment method refunds are unavailable for this order.')).toHaveLength(1);
    expect(screen.queryByTestId('refund-destination-only')).toBeNull();
    expect(screen.queryByTestId('refund-destination-cash')).toBeNull();
    expect(screen.queryByTestId('refund-destination-original_method')).toBeNull();
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('refund-submit').textContent).toBe('Process Refund');
    fireEvent.click(screen.getByTestId('refund-submit'));
    expect(screen.queryByTestId('refund-confirm')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('two-destination mode still lets the cashier pick cash', async () => {
    const { onConfirm } = renderForm({ originalMethod: { title: 'Card', available: true } });
    plus('line-b');
    expect(screen.getByTestId('refund-destination-original_method')).toBeTruthy();
    fireEvent.click(screen.getByTestId('refund-destination-cash'));
    reason();
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0][0].destination).toBe('cash');
  });

  it('switching to own-payment-only after the cashier picked cash sends the original method', async () => {
    const { onConfirm, rerender, props } = renderForm({ originalMethod: { title: 'Card', available: true } });
    plus('line-b');
    fireEvent.click(screen.getByTestId('refund-destination-cash'));
    reason();
    rerender(<RefundForm {...props} originalMethod={only} />);
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0][0].destination).toBe('original_method');
  });

  it('RefundModal passes own-payment-only through', () => {
    render(<RefundModal {...fixture} originalMethod={only} open onOpenChange={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('refund-destination-only').textContent).toBe('Refund to Card');
    expect(screen.queryByTestId('refund-destination-cash')).toBeNull();
  });
});

describe('Price column', () => {
  const price = (id: string) => screen.getByTestId(`refund-line-price-${id}`).textContent;
  const one = (line: RefundFormProps['lines'][number]) => renderForm({ lines: [line], refunds: [], refundedMinor: 0 });

  // D1: plain EUR unit price.
  it('P1: line-a shows its unit price with tax, (1000 + 200) / 3', () => {
    renderForm();
    expect(price('line-a')).toBe('4.00');
  });

  it('D4: JPY unit prices have no grouping or decimal places', () => {
    renderForm({ currency: 'JPY', lines: [{ ...fixture.lines[0]!, quantity: 1 }], refunds: [], refundedMinor: 0 });
    expect(price('line-a')).toBe('1200');
  });

  it('D5: unit prices use the store decimal separator without grouping', () => {
    const { props, rerender } = one({ id: 'd5', name: 'Cap', quantity: 1, totalMinor: 123450, taxMinor: 0 });
    rerender(<MoneyFormatProvider format={{ decimalSeparator: ',', thousandSeparator: '.' }}>
      <RefundForm {...props} />
    </MoneyFormatProvider>);
    expect(price('d5')).toBe('1234,50');
  });

  it('P2: line-b shows its unit price with tax, (500 + 100) / 1', () => {
    renderForm();
    expect(price('line-b')).toBe('6.00');
  });

  it('P3: 1000 / 3 = 333.33 rounds down', () => {
    one({ id: 'p3', name: 'Cap', quantity: 3, totalMinor: 1000, taxMinor: 0 });
    expect(price('p3')).toBe('3.33');
  });

  it('P4: 1001 / 2 = 500.5 rounds half up', () => {
    one({ id: 'p4', name: 'Cap', quantity: 2, totalMinor: 1001, taxMinor: 0 });
    expect(price('p4')).toBe('5.01');
  });

  it('P5: sold figures win when the live total shrank, (1000 + 200) / 3', () => {
    one({ id: 'p5', name: 'Cap', quantity: 3, totalMinor: 400, taxMinor: 80, soldTotalMinor: 1000, soldTaxMinor: 200 });
    expect(price('p5')).toBe('4.00');
  });

  it('P6: a zero-quantity line shows 0 and does not throw', () => {
    one({ id: 'p6', name: 'Cap', quantity: 0, totalMinor: 0, taxMinor: 0 });
    expect(price('p6')).toBe('0.00');
  });

  it('P7: the column changes neither the payload nor the refund total', async () => {
    const { onConfirm } = renderForm();
    plus('line-a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(400));
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toStrictEqual({
      lines: [{ orderLineId: 'line-a', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 400, destination: 'cash', reason: 'Damaged',
    });
  });

  it('X1 and X2: the unit price includes tax by default and with incl', () => {
    const { props, rerender } = renderForm();
    expect(price('line-a')).toBe('4.00');
    rerender(<RefundForm {...props} priceTax="incl" />);
    expect(price('line-a')).toBe('4.00');
  });

  it('X3: excl leaves tax out of the unit price and keeps it in the refund amount', () => {
    const { props, rerender } = renderForm();
    plus('line-a');
    expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('4.00');
    rerender(<RefundForm {...props} priceTax="excl" />);
    expect(price('line-a')).toBe('3.33');
    expect(screen.getByTestId('refund-line-amount-line-a').textContent).toBe('4.00');
  });

  it('X4: excl uses the sold net when the live total shrank', () => {
    renderForm({ priceTax: 'excl', lines: [{
      ...fixture.lines[0]!, totalMinor: 400, taxMinor: 80, soldTotalMinor: 1000, soldTaxMinor: 200,
    }] });
    expect(price('line-a')).toBe('3.33');
  });

  it('X5: excl rounds half up for a net of 1001 divided by 2', () => {
    renderForm({ priceTax: 'excl', lines: [{ ...fixture.lines[0]!, quantity: 2, totalMinor: 1001 }] });
    expect(price('line-a')).toBe('5.01');
  });

  it('X6: excl shows zero for a zero-quantity line', () => {
    renderForm({ priceTax: 'excl', lines: [{ ...fixture.lines[0]!, quantity: 0 }], refunds: [], refundedMinor: 0 });
    expect(price('line-a')).toBe('0.00');
  });

  it('X7: excl keeps the P7 refund total and payload', async () => {
    const { onConfirm } = renderForm({ priceTax: 'excl' });
    plus('line-a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect(price('line-a')).toBe('3.33');
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(400));
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toStrictEqual({
      lines: [{ orderLineId: 'line-a', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 400, destination: 'cash', reason: 'Damaged',
    });
  });

  it('X8: RefundModal passes excl through to the Price column', () => {
    render(<RefundModal {...fixture} priceTax="excl" open onOpenChange={vi.fn()} onConfirm={vi.fn()} />);
    expect(price('line-a')).toBe('3.33');
  });

  it('P8: the header shows Refund and Amount and keeps the full labels for screen readers', () => {
    renderForm({ lineLayout: 'table' });
    const header = screen.getByText('Product').parentElement!;
    expect(Array.from(header.children, (cell) => (cell.querySelector('[aria-hidden="true"]') ?? cell).textContent))
      .toStrictEqual(['Product', 'Price', 'Qty', 'Refund', 'Amount', 'Restock']);
    for (const [id, short, long] of [
      ['refund-head-qty', 'Refund', 'Refund Qty'],
      ['refund-head-amount', 'Amount', 'Refund Amount'],
    ] as const) {
      const cell = within(header).getByTestId(id);
      expect(cell.querySelector('[aria-hidden="true"]')?.textContent).toBe(short);
      expect(within(cell).getByText(long).closest('[aria-hidden="true"]')).toBeNull();
    }
  });
});

describe('head, total and footer ink (REFUND-HEAD-CAPTION)', () => {
  it('RH1: draws the six column heads as captions above a hairline', () => {
    renderForm({ lineLayout: 'table' });
    const head = screen.getByText('Product').parentElement!;
    expect(renderedClasses(head)).toEqual(expect.arrayContaining(['border-b', 'border-border', 'pb-2']));
    for (const label of ['Product', 'Price', 'Qty', 'Refund', 'Amount', 'Restock']) {
      expect(renderedClasses(screen.getByText(label))).toEqual(expect.arrayContaining([
        'text-xs', 'uppercase', 'tracking-wide', 'font-medium', 'text-muted-foreground',
      ]));
    }
  });

  it('RH2: draws a hairline above Refund Total', () => {
    renderForm();
    const total = screen.getByTestId('refund-total').parentElement!;
    expect(renderedClasses(total)).toEqual(expect.arrayContaining(['border-t', 'border-border', 'pt-2']));
  });

  it('RH3: aligns Cancel before Process Refund on the right under a rule inside the form', () => {
    renderForm();
    const cancel = screen.getByTestId('refund-cancel');
    const row = cancel.parentElement!;
    expect(renderedClasses(row)).toEqual(expect.arrayContaining([
      'justify-end', 'border-t', 'border-border', 'pt-4',
    ]));
    expect(renderedClasses(row)).not.toContain('-mx-6');
    expect(renderedClasses(row)).not.toContain('px-6');
    const submit = within(row).getByTestId('refund-submit');
    expect(cancel.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('RH4: RefundModal runs the footer rule to the panel edges', () => {
    render(<RefundModal {...fixture} open onOpenChange={vi.fn()} onConfirm={vi.fn()} />);
    const row = screen.getByTestId('refund-cancel').parentElement!;
    expect(renderedClasses(row)).toEqual(expect.arrayContaining([
      '-mx-6', 'px-6', 'border-t', 'border-border', 'pt-4', 'justify-end',
    ]));
  });
});

describe('unrounded basis', () => {
  const order = {
    lines: [{
      id: 'a', name: 'Shirt', quantity: 10, totalMinor: 990, taxMinor: 188,
      taxLines: [{ code: 'VAT', ratePpm: 190000, amountMinor: 188 }],
    }],
    refunds: [], refundedMinor: 0, orderTotalMinor: 1178, currency: 'EUR',
  };
  const basis = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '11.781' }] };

  it("without the prop prices the first unit at today's figure", async () => {
    const { onConfirm } = renderForm(order);
    plus('a');
    expect(screen.getByTestId('refund-line-amount-a').textContent).toBe('1.18');
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(118));
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0][0].totalMinor).toBe(118);
    expect(onConfirm.mock.calls[0][1]).toStrictEqual({
      tax: { taxMinor: 19, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 99, taxMinor: 19 }] },
    });
  });

  it('with the prop prices the first unit under the unrounded floor', async () => {
    const { onConfirm } = renderForm({ ...order, unroundedBasis: basis });
    plus('a');
    expect(screen.getByTestId('refund-line-amount-a').textContent).toBe('1.17');
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(117));
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0][0].totalMinor).toBe(117);
    expect(onConfirm.mock.calls[0][1]).toStrictEqual({
      tax: { taxMinor: 19, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 98, taxMinor: 19 }] },
    });
  });

  it('refuses an implausible basis without throwing', () => {
    const unroundedBasis = { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '1178.1' }] };
    expect(() => renderForm({ ...order, unroundedBasis })).not.toThrow();
    expect(screen.getByTestId('refund-invalid').textContent).toBe("The store's refund figures for this order do not match its totals. Refund this order in your store.");
    plus('a');
    fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
    expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
  });
});
