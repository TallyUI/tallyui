import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Animated } from 'react-native';
import { formatMoney } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
let now = 0;
vi.mock('../lib/clock', () => ({ monotonicNow: () => now }));

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

beforeEach(() => {
  render(<PortalHost />);
  now = 0;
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

const payload = {
  lines: [{ orderLineId: 'line-b', quantity: 1, restock: true }],
  shippingMinor: 0, adjustmentMinor: 0, totalMinor: 600, destination: 'cash', reason: 'Damaged',
};

it('CG1 a press at 500 ms sends the refund once', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  now = 500;
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toEqual(payload);
});

it('CG2 a double press on a wide window leaves the confirm step open', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} layout="dialog" onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
  expect(document.body.contains(screen.getByTestId('refund-confirm'))).toBe(true);
});

it('Row 8 CG3 Confirm at 499 ms leaves the dialog open until 500 ms', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  now = 499;
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
  expect(screen.getByTestId('refund-confirm-dialog')).toBeTruthy();
  now = 500;
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toEqual(payload);
});

it('CG4 Enter on Confirm, a native button the browser clicks, is ignored at 499 ms and accepted at 500 ms', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  const confirm = screen.getByTestId('refund-confirm');
  // react-native-web draws role="button" as a native <button>; the browser turns Enter on it into a click (PressResponder.js leaves native buttons to the browser), so Enter reaches the same onPress and guard as a pointer. E3 presses the real key in Chromium.
  expect(confirm.tagName).toBe('BUTTON');
  function enter(el: HTMLElement) {
    fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.click(el);
    fireEvent.keyUp(el, { key: 'Enter' });
  }
  now = 499;
  await act(async () => enter(confirm));
  expect(onConfirm).toHaveBeenCalledTimes(0);
  now = 500;
  await act(async () => enter(confirm));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toEqual(payload);
});

it('CG5 returning to the confirm step restarts the guard and keeps the form values', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  now = 1000;
  fireEvent.click(screen.getByTestId('refund-confirm-cancel'));
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
  now += 500;
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toEqual(payload);
});

it('CG6 a phone ignores a double press and keeps the dialog over the footer', async () => {
  Object.assign(dimensions, { width: 390, height: 844 });
  setInnerHeight(844);
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
  const dialog = within(screen.getByTestId('refund-confirm-dialog'));
  expect(dialog.getByText('Confirm Refund')).toBeTruthy();
  expect(dialog.getByTestId('refund-confirm-text')).toBeTruthy();
  const row = dialog.getByTestId('refund-confirm').parentElement!;
  expect(Array.from(row.children, (child) => child.getAttribute('data-testid'))).toEqual(['refund-confirm-cancel', 'refund-confirm']);
  expect(screen.getByTestId('refund-submit').parentElement).toBe(screen.getByTestId('refund-cancel').parentElement);
});

it('Row 1 CG7 Process Refund opens an alert dialog over either footer', () => {
  for (const dialog of [true, false]) {
    const onConfirm = vi.fn();
    const props = { ...fixture, onConfirm, onCancel: vi.fn() };
    const { unmount } = render(dialog ? <RefundForm {...props} layout="dialog" /> : <RefundForm {...props} />);
    fillForm();
    const submit = screen.getByTestId('refund-submit');
    const footer = submit.parentElement!;
    fireEvent.click(submit);
    const alert = screen.getByRole('alertdialog', { name: 'Confirm Refund' });
    expect(alert).toBe(screen.getByTestId('refund-confirm-dialog'));
    expect(alert.getAttribute('aria-modal')).toBe('true');
    expect(within(alert).getByTestId('refund-confirm-text').textContent).toBe(`Refund ${eur(600)} for Order #1042?`);
    expect(within(alert).getByTestId('refund-confirm-cancel').textContent).toBe('Cancel');
    expect(within(alert).getByTestId('refund-confirm').textContent).toBe('Process Refund');
    expect(screen.getByTestId('refund-form').contains(alert)).toBe(false);
    expect(screen.getByTestId('refund-cancel').parentElement).toBe(footer);
    expect(screen.getByTestId('refund-submit')).toBe(submit);
    fireEvent.click(submit);
    expect(screen.getByTestId('refund-confirm-dialog')).toBe(alert);
    expect(onConfirm).toHaveBeenCalledTimes(0);
    unmount();
  }
});

const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });

function renderWide(dialog: boolean, extra: Partial<React.ComponentProps<typeof RefundForm>> = {}) {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const props = { ...fixture, onConfirm, onCancel: vi.fn(), onSelectionChange, ...extra };
  const view = render(dialog ? <RefundForm {...props} layout="dialog" /> : <RefundForm {...props} />);
  const quote = (q: Omit<RefundQuote, 'selectionKey'>) => view.rerender(dialog
    ? <RefundForm {...props} layout="dialog" quote={{ selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, ...q }} />
    : <RefundForm {...props} quote={{ selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, ...q }} />);
  return { onConfirm, quote, unmount: view.unmount };
}

it("Row 5 CG8 Confirm sends the displayed ready quote total in both layouts", async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog);
    fillForm();
    quote({ status: 'ready', totalMinor: 575, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 480, taxMinor: 95, stockOnly: false }] });
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(575));
    fireEvent.click(screen.getByTestId('refund-submit'));
    const shown = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-text').textContent;
    now = 500;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![0].totalMinor).toBe(575);
    expect(shown).toBe(`Refund ${eur(onConfirm.mock.calls[0]![0].totalMinor)} for Order #1042?`);
    expect(shown).not.toContain(eur(600));
    now = 0;
    unmount();
  }
});

it("Row 6 CG9 stock-only confirmation sends zero in both layouts", async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog);
    fillForm();
    quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] });
    fireEvent.click(screen.getByTestId('refund-submit'));
    const shown = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-text').textContent;
    expect(shown).toBe('Return the items on Order #1042 to stock? No money goes back.');
    expect(shown).not.toContain('€');
    now = 500;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0]![0].totalMinor).toBe(0);
    now = 0;
    unmount();
  }
});

it('Row 7 CG10 cash confirmation matches the amount sent with a cash step in both layouts', async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog, { originalMethod: { title: 'Card', available: true }, cashIncrementMinor: 10 });
    fillForm();
    fireEvent.click(screen.getByTestId('refund-destination-cash'));
    quote({ status: 'ready', totalMinor: 575, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 480, taxMinor: 95, stockOnly: false }] });
    expect(screen.getByTestId('refund-cash-step')).toBeTruthy();
    fireEvent.click(screen.getByTestId('refund-submit'));
    const shown = within(screen.getByTestId('refund-confirm-dialog')).getByTestId('refund-confirm-text').textContent;
    now = 500;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0]![0].destination).toBe('cash');
    expect(onConfirm.mock.calls[0]![0].totalMinor).toBe(575);
    expect(shown).toBe(`Refund ${eur(575)} for Order #1042?`);
    now = 0;
    unmount();
  }
});

it('Row 12 Confirm during exit after Cancel or success sends nothing more', async () => {
  const motion = vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const timing = vi.spyOn(Animated, 'timing');
  // Holds every animation, so the dialog stays mounted in its exit.
  const parallel = vi.spyOn(Animated, 'parallel').mockImplementation(() => ({ start: () => {}, stop: () => {}, reset: () => {} }) as unknown as Animated.CompositeAnimation);
  try {
    const onConfirm = vi.fn();
    await act(async () => { render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />); });
    fillForm();
    for (const cancel of [true, false]) {
      timing.mockClear();
      fireEvent.click(screen.getByTestId('refund-submit'));
      await waitFor(() => expect(timing.mock.calls.some(([, config]) => config.toValue === 1)).toBe(true));
      now += 500;
      if (cancel) fireEvent.click(screen.getByTestId('refund-confirm-cancel'));
      else await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
      expect(getComputedStyle(screen.getByRole('alertdialog')).pointerEvents).toBe('none');
      const confirm = screen.getByTestId('refund-confirm') as HTMLButtonElement;
      expect(confirm.disabled).toBe(false);
      fireEvent.click(confirm);
      expect(onConfirm).toHaveBeenCalledTimes(cancel ? 0 : 1);
    }
  } finally {
    motion.mockRestore();
    timing.mockRestore();
    parallel.mockRestore();
  }
});
