import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { renderedClasses, renderedProp } from './fiber';
import { plus as plusLine, quantityBox } from './refund-quantity';

const innerHeight = window.innerHeight;
const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
function resize(width: number, height: number) {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
}

// Advance past the Confirm press guard on each read.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

beforeEach(() => {
  resize(1280, 800);
  render(<PortalHost />);
});
afterEach(() => {
  cleanup();
  resize(1280, 800);
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerHeight });
});

const name = 'Long-sleeved cotton shirt in navy blue with white stripes';
const fixture = {
  lines: [{ id: 'a', name, quantity: 3, totalMinor: 1000, taxMinor: 200 }],
  refunds: [{ lines: [{ orderLineId: 'a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1200, refundedMinor: 400,
};
const props = { ...fixture, onConfirm: vi.fn(), onCancel: vi.fn() };
const reason = 'Damaged\nTorn sleeve';
const plus = () => plusLine('a');
function fillForm() {
  plus();
  fireEvent.click(screen.getByTestId('refund-restock-a'));
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: reason } });
}

it('aligns all six columns without wrapping on a wide window', () => {
  render(<RefundForm {...props} />);
  const head = screen.getByText('Product').parentElement!;
  const line = screen.getByTestId('refund-line-a');
  const columns = ['min-w-0 flex-[3]', 'min-w-24 flex-1', 'min-w-10 flex-1', 'min-w-28 flex-1', 'min-w-24 flex-1', 'min-w-16 flex-1'];
  for (const row of [head, line]) {
    expect(row.children).toHaveLength(6);
    expect(renderedClasses(row)).toContain('flex-row');
    expect(renderedClasses(row)).not.toContain('flex-wrap');
    columns.forEach((column, i) => {
      expect(renderedClasses(row.children[i]!)).toEqual(expect.arrayContaining(column.split(' ')));
    });
  }
  expect(renderedProp(screen.getByText(name), 'numberOfLines')).toBe(2);
});

it('stacks phone lines with the full name, local labels and the same figures', () => {
  resize(390, 844);
  render(<RefundForm {...props} />);
  expect(screen.queryByText('Product')).toBeNull();
  const line = within(screen.getByTestId('refund-line-a'));
  const row = line.getByTestId('refund-qty-a').parentElement!;
  expect(renderedClasses(row)).toEqual(expect.arrayContaining(['flex-row', 'flex-wrap']));
  expect(renderedClasses(line.getByTestId('refund-line-price-a').parentElement!)).not.toContain('min-w-0');
  expect(renderedProp(line.getByText(name), 'numberOfLines')).toBeUndefined();
  for (const label of ['Restock', 'Refund Qty', 'Refund Amount', '×']) expect(line.getByText(label)).toBeTruthy();
  expect(line.getByTestId('refund-line-price-a').textContent).toBe('4.00');
  expect(line.getByTestId('refund-remaining-a').textContent).toBe('2');
  plus();
  expect(line.getByTestId('refund-line-amount-a').textContent).toBe('4.00');
});

it('allows a wide host to stack lines and a phone host to show the table', () => {
  const { rerender } = render(<RefundForm {...props} lineLayout="stacked" />);
  expect(screen.queryByText('Product')).toBeNull();
  expect(within(screen.getByTestId('refund-line-a')).getByText('Restock')).toBeTruthy();
  resize(390, 844);
  rerender(<RefundForm {...props} lineLayout="table" />);
  expect(screen.getByText('Product').parentElement!.children).toHaveLength(6);
});

it('confirms the same refund from either layout', async () => {
  const expected = {
    lines: [{ orderLineId: 'a', quantity: 1, restock: false }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 400, destination: 'cash', reason,
  };
  for (const lineLayout of ['table', 'stacked'] as const) {
    const onConfirm = vi.fn();
    const { unmount } = render(<RefundForm {...props} lineLayout={lineLayout} onConfirm={onConfirm} />);
    fillForm();
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![0]).toStrictEqual(expected);
    unmount();
  }
});

it.each(['table', 'stacked'] as const)('caps + at the remaining quantity in %s', (lineLayout) => {
  render(<RefundForm {...props} lineLayout={lineLayout} />);
  plus();
  plus();
  plus();
  expect(within(screen.getByTestId('refund-qty-a')).getByText('2')).toBeTruthy();
  // The keypad knows no maximum: the form refuses the step, and the open keypad says why.
  fireEvent.click(quantityBox('a'));
  fireEvent.click(screen.getByTestId('count-popover-step-up'));
  expect(within(screen.getByTestId('count-popover-panel')).getByRole('alert').textContent).toBe('Only 2 left to refund.');
  expect(within(screen.getByTestId('refund-qty-a')).getByText('2')).toBeTruthy();
});

it('keeps the selection and reason when the window shrinks to phone size', () => {
  const { rerender } = render(<RefundForm {...props} />);
  fillForm();
  resize(390, 844);
  rerender(<RefundForm {...props} />);
  expect(screen.queryByText('Product')).toBeNull();
  expect(within(screen.getByTestId('refund-qty-a')).getByText('1')).toBeTruthy();
  expect(screen.getByTestId('refund-restock-a').getAttribute('aria-checked')).toBe('false');
  expect((screen.getByTestId('refund-reason') as HTMLTextAreaElement).value).toBe(reason);
});

it('names the 500-character textarea with the reason label', () => {
  render(<RefundForm {...props} />);
  const field = screen.getByTestId('refund-reason') as HTMLTextAreaElement;
  expect(field.tagName).toBe('TEXTAREA');
  expect(field.maxLength).toBe(500);
  expect(field.getAttribute('aria-labelledby')).toBe('refund-reason-label');
});

it('widens the modal panel for the table', () => {
  render(<RefundModal {...fixture} open onOpenChange={vi.fn()} onConfirm={vi.fn()} />);
  const classes = renderedClasses(screen.getByTestId('refund-modal'));
  expect(classes).toContain('max-w-2xl');
  expect(classes).not.toContain('max-w-lg');
});
