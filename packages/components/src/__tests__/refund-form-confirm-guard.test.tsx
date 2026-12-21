import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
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

it('CG3 a press at 499 ms is ignored and a press at 500 ms sends the same refund', async () => {
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  now = 499;
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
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

it('CG6 a phone ignores a double press and keeps the title, text and Confirm then Cancel row', async () => {
  Object.assign(dimensions, { width: 390, height: 844 });
  setInnerHeight(844);
  const onConfirm = vi.fn();
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  fillForm();
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(0);
  const form = screen.getByTestId('refund-form');
  expect(screen.getByText('Confirm Refund').parentElement).toBe(form);
  expect(screen.getByTestId('refund-confirm-text').parentElement).toBe(form);
  const row = screen.getByTestId('refund-confirm').parentElement!;
  expect(row.getAttribute('data-class')).toBe('flex-row gap-2');
  expect(Array.from(row.children, (child) => child.getAttribute('data-testid'))).toEqual(['refund-confirm', 'refund-confirm-cancel']);
});

it('CG7 on a wide window the card is the first child of the original footer in both layouts', () => {
  for (const dialog of [true, false]) {
    const onConfirm = vi.fn();
    const props = { ...fixture, onConfirm, onCancel: vi.fn() };
    const { unmount } = render(dialog ? <RefundForm {...props} layout="dialog" /> : <RefundForm {...props} />);
    fillForm();
    const footerClass = screen.getByTestId('refund-submit').parentElement!.getAttribute('data-class');
    fireEvent.click(screen.getByTestId('refund-submit'));
    const card = screen.getByTestId('refund-confirm-text').parentElement!;
    expect(screen.getByText('Confirm Refund').parentElement).toBe(card);
    expect(card.getAttribute('data-class')).toBe(dialog
      ? 'absolute bottom-full left-6 right-6 mb-2 gap-1 rounded-lg border border-border bg-popover p-4'
      : 'absolute bottom-full left-0 right-0 mb-2 gap-1 rounded-lg border border-border bg-popover p-4');
    const row = screen.getByTestId('refund-confirm').parentElement!;
    expect(row.firstElementChild).toBe(card);
    expect(row.getAttribute('data-class')).toBe(footerClass);
    if (dialog) expect(footerClass).toBe('-mx-6 flex-row justify-end gap-2 border-t border-border px-6 pt-4');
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

it("CG8 on a wide window the card shows the ready quote's total, the amount Confirm sends, in both layouts", async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog);
    fillForm();
    quote({ status: 'ready', totalMinor: 575, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 480, taxMinor: 95, stockOnly: false }] });
    expect(screen.getByTestId('refund-total').textContent).toBe(eur(575));
    fireEvent.click(screen.getByTestId('refund-submit'));
    const card = screen.getByTestId('refund-confirm-text').parentElement!;
    expect(card.getAttribute('data-class')).toMatch(/^absolute bottom-full/);
    const shown = screen.getByTestId('refund-confirm-text').textContent;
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

it("CG9 on a wide window a stock-only refund's card says no money goes back, in both layouts", async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog);
    fillForm();
    quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 0, taxMinor: 0, stockOnly: true }] });
    fireEvent.click(screen.getByTestId('refund-submit'));
    const card = screen.getByTestId('refund-confirm-text').parentElement!;
    expect(card.getAttribute('data-class')).toMatch(/^absolute bottom-full/);
    const shown = screen.getByTestId('refund-confirm-text').textContent;
    expect(shown).toBe('Return the items on Order #1042 to stock? No money goes back.');
    expect(shown).not.toContain('€');
    now = 500;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0]![0].totalMinor).toBe(0);
    now = 0;
    unmount();
  }
});

it('CG10 on a wide window with cash picked and a cash step showing, the card shows the amount Confirm sends, in both layouts', async () => {
  for (const dialog of [true, false]) {
    const { onConfirm, quote, unmount } = renderWide(dialog, { originalMethod: { title: 'Card', available: true }, cashIncrementMinor: 10 });
    fillForm();
    fireEvent.click(screen.getByTestId('refund-destination-cash'));
    quote({ status: 'ready', totalMinor: 575, lines: [{ orderLineId: 'line-b', quantity: 1, netMinor: 480, taxMinor: 95, stockOnly: false }] });
    expect(screen.getByTestId('refund-cash-step')).toBeTruthy();
    fireEvent.click(screen.getByTestId('refund-submit'));
    const card = screen.getByTestId('refund-confirm-text').parentElement!;
    expect(card.getAttribute('data-class')).toMatch(/^absolute bottom-full/);
    const shown = screen.getByTestId('refund-confirm-text').textContent;
    now = 500;
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls[0]![0].destination).toBe('cash');
    expect(onConfirm.mock.calls[0]![0].totalMinor).toBe(575);
    expect(shown).toBe(`Refund ${eur(575)} for Order #1042?`);
    now = 0;
    unmount();
  }
});
