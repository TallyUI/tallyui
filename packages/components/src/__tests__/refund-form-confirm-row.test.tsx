import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';
import { renderedClasses } from './fiber';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

beforeEach(() => {
  render(<PortalHost />);
  Object.assign(dimensions, { width: 1280, height: 800 });
  setInnerHeight(800);
});
afterEach(cleanup);
afterEach(() => setInnerHeight(innerHeight));

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200, taxLines: [{ code: 'VAT', ratePpm: 200000, amountMinor: 200 }] },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const plus = (id: string) => fireEvent.click(within(screen.getByTestId(`refund-qty-${id}`)).getByText('+'));

function fillForm() {
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
}

function buttonOrder(row: Element) {
  return Array.from(row.children).map((c) => c.getAttribute('data-testid'))
    .filter((id) => id === 'refund-confirm' || id === 'refund-confirm-cancel');
}

it("RC1 wide dialog layout keeps the footer beneath Cancel and Confirm", () => {
  render(<RefundForm {...fixture} layout="dialog" onConfirm={vi.fn()} onCancel={vi.fn()} />);
  fillForm();
  const footer = screen.getByTestId('refund-cancel').parentElement!;
  fireEvent.click(screen.getByTestId('refund-submit'));
  const dialog = within(screen.getByTestId('refund-confirm-dialog'));
  const row = dialog.getByTestId('refund-confirm').parentElement!;
  expect(screen.getByTestId('refund-submit').parentElement).toBe(footer);
  expect(footer.getAttribute('data-class')).toBe('-mx-6 flex-row justify-end gap-2 border-t border-border px-6 pt-4');
  expect(renderedClasses(dialog.getByTestId('refund-confirm-cancel'))).toContain('min-h-11');
  expect(renderedClasses(dialog.getByTestId('refund-confirm'))).toEqual(expect.arrayContaining(['min-h-11', 'bg-destructive']));
  expect(buttonOrder(row)).toEqual(['refund-confirm-cancel', 'refund-confirm']);
});

it('RC2 wide inline layout keeps the footer beneath Cancel and Confirm', () => {
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  fillForm();
  const footer = screen.getByTestId('refund-cancel').parentElement!;
  fireEvent.click(screen.getByTestId('refund-submit'));
  const dialog = within(screen.getByTestId('refund-confirm-dialog'));
  const row = dialog.getByTestId('refund-confirm').parentElement!;
  expect(screen.getByTestId('refund-submit').parentElement).toBe(footer);
  expect(footer.getAttribute('data-class')).toBe('flex-row justify-end gap-2 border-t border-border pt-4');
  expect(buttonOrder(row)).toEqual(['refund-confirm-cancel', 'refund-confirm']);
});

it('RC3 on a wide window Confirm still sends the payload once', async () => {
  const wideConfirm = vi.fn();
  const phoneConfirm = vi.fn();
  for (const onConfirm of [wideConfirm, phoneConfirm]) {
    if (onConfirm === phoneConfirm) {
      Object.assign(dimensions, { width: 390, height: 844 });
      setInnerHeight(844);
    }
    const { unmount } = render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
    fillForm();
    fireEvent.click(screen.getByTestId('refund-submit'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('refund-confirm'));
      fireEvent.click(screen.getByTestId('refund-confirm'));
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    unmount();
  }
  expect(wideConfirm.mock.calls[0]![0]).toEqual(phoneConfirm.mock.calls[0]![0]);
});

it('RC4 phone shows Confirm above Cancel with an 8 px gap', () => {
  Object.assign(dimensions, { width: 390, height: 844 });
  setInnerHeight(844);
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  const row = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm').parentElement!;
  expect(renderedClasses(row)).toEqual(expect.arrayContaining(['flex-col-reverse', 'sm:flex-row', 'gap-2']));
  expect(buttonOrder(row)).toEqual(['refund-confirm-cancel', 'refund-confirm']);
  expect(screen.getByTestId('refund-submit').parentElement).toBe(screen.getByTestId('refund-cancel').parentElement);
});

it('RC5 short wide window uses the same responsive dialog footer', () => {
  setInnerHeight(400);
  render(<RefundForm {...fixture} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  const row = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm').parentElement!;
  expect(renderedClasses(row)).toEqual(expect.arrayContaining(['flex-col-reverse', 'sm:flex-row', 'gap-2']));
  expect(buttonOrder(row)).toEqual(['refund-confirm-cancel', 'refund-confirm']);
  expect(screen.getByTestId('refund-submit').parentElement).toBe(screen.getByTestId('refund-cancel').parentElement);
});

it('RC6 the focused Cancel stays Cancel when the window crosses the phone breakpoint', () => {
  const props = { ...fixture, onConfirm: vi.fn(), onCancel: vi.fn() };
  const { rerender } = render(<RefundForm {...props} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  const cancel = screen.getByTestId('refund-confirm-cancel');
  act(() => cancel.focus());
  expect(document.activeElement).toBe(cancel);

  for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
    Object.assign(dimensions, size);
    setInnerHeight(size.height);
    act(() => rerender(<RefundForm {...props} />));
    expect(screen.getByTestId('refund-confirm')).not.toBe(cancel);
    expect(cancel.getAttribute('data-testid')).toBe('refund-confirm-cancel');
  }
});
