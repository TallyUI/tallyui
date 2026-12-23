import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refundSelectionKey, type RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';
import { plus } from './refund-quantity';

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const empty: Omit<RefundSelection, 'selectionKey'> = {
  lines: [], shippingMinor: 0, adjustmentMinor: 0, cashRoundingMinor: 0, destination: 'cash',
};
const shirt = { orderLineId: 'line-a', quantity: 1, restock: true };

beforeEach(() => { render(<PortalHost />); });
afterEach(() => cleanup());

it('reports the empty selection once on mount', () => {
  const notify = vi.fn();
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} onSelectionChange={notify} />);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0][0]).toStrictEqual({ ...empty, selectionKey: refundSelectionKey(empty) });
});

it('reports each change of quantity, restock, shipping, adjustment and destination', () => {
  const notify = vi.fn();
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} onSelectionChange={notify}
    refundableShippingMinor={500} originalMethod={{ title: 'Card', available: true }} />);
  expect(notify).toHaveBeenCalledTimes(1);

  plus('line-a');
  const selected = { ...empty, lines: [shirt], destination: 'original_method' as const };
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1][0]).toStrictEqual({ ...selected, selectionKey: refundSelectionKey(selected) });

  fireEvent.click(screen.getByTestId('refund-restock-line-a'));
  const unrestocked = { ...selected, lines: [{ ...shirt, restock: false }] };
  expect(notify).toHaveBeenCalledTimes(3);
  expect(notify.mock.calls[2][0]).toStrictEqual({ ...unrestocked, selectionKey: refundSelectionKey(unrestocked) });

  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
  const shipped = { ...unrestocked, shippingMinor: 250 };
  expect(notify).toHaveBeenCalledTimes(4);
  expect(notify.mock.calls[3][0]).toStrictEqual({ ...shipped, selectionKey: refundSelectionKey(shipped) });

  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1.00' } });
  const adjusted = { ...shipped, adjustmentMinor: -100 };
  expect(notify).toHaveBeenCalledTimes(5);
  expect(notify.mock.calls[4][0]).toStrictEqual({ ...adjusted, selectionKey: refundSelectionKey(adjusted) });

  fireEvent.click(screen.getByTestId('refund-destination-cash'));
  const cash = { ...adjusted, destination: 'cash' as const };
  expect(notify).toHaveBeenCalledTimes(6);
  expect(notify.mock.calls[5][0]).toStrictEqual({ ...cash, selectionKey: refundSelectionKey(cash) });
});

it('does not report while shipping or adjustment does not parse, nor for the reason', () => {
  const notify = vi.fn();
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} onSelectionChange={notify}
    refundableShippingMinor={500} />);
  plus('line-a');
  const count = notify.mock.calls.length;
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: 'abc' } });
  expect(notify).toHaveBeenCalledTimes(count);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(notify).toHaveBeenCalledTimes(count);
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
  const selected = { ...empty, lines: [shirt], shippingMinor: 250 };
  expect(notify).toHaveBeenCalledTimes(count + 1);
  expect(notify.mock.calls[count][0]).toStrictEqual({ ...selected, selectionKey: refundSelectionKey(selected) });
});

it('does not report again when only the callback changes', () => {
  const first = vi.fn();
  const second = vi.fn();
  const props = { ...fixture, onConfirm: vi.fn(), onCancel: vi.fn() };
  const { rerender } = render(<RefundForm {...props} onSelectionChange={first} />);
  expect(first).toHaveBeenCalledTimes(1);
  rerender(<RefundForm {...props} onSelectionChange={second} />);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(0);
});

it("reports the emptying refund's cash rounding", () => {
  const notify = vi.fn();
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} onSelectionChange={notify} cashRoundingMinor={2} />);
  plus('line-a');
  plus('line-a');
  plus('line-b');
  const selected = {
    ...empty, cashRoundingMinor: 2,
    lines: [{ ...shirt, quantity: 2 }, { orderLineId: 'line-b', quantity: 1, restock: true }],
  };
  expect(notify).toHaveBeenCalledTimes(4);
  expect(notify.mock.calls[3][0]).toStrictEqual({ ...selected, selectionKey: refundSelectionKey(selected) });
});

it('reports no cash rounding for a refund that does not empty the order', () => {
  const notify = vi.fn();
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} onSelectionChange={notify} cashRoundingMinor={2} refundVersion={2} />);
  plus('line-a');
  const selected = { ...empty, lines: [shirt] };
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1][0]).toStrictEqual({ ...selected, selectionKey: refundSelectionKey(selected) });
});
