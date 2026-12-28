import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { plus, quantityBox } from './refund-quantity';

// The Confirm press guard reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

// An exchange: the customer bought the mugs and handed the cap back in the same sale.
const mug = { id: 'mug', name: 'Mug', quantity: 3, totalMinor: 4500, taxMinor: 0 };
const cap = { id: 'cap', name: 'Cap', quantity: -1, totalMinor: -500, taxMinor: 0 };
const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const text = (id: string) => screen.getByTestId(id).textContent;
const returnedCap = 'Cap was returned in this sale. Refund this order in your store.';
const submitOff = () => (screen.getByTestId('refund-submit') as HTMLButtonElement).disabled;

function setup(overrides: Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  render(<MoneyFormatProvider locale="en">
    <RefundForm lines={[mug, cap]} refunds={[]} currency="EUR" orderReference="1042" orderTotalMinor={4000}
      onConfirm={onConfirm} onCancel={vi.fn()} {...overrides} />
    <PortalHost />
  </MoneyFormatProvider>);
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  return onConfirm;
}

it('N10: refunds the sold item; the returned one has nothing left and cannot be chosen', async () => {
  const onConfirm = setup();
  expect(['mug', 'cap'].map((id) => text(`refund-remaining-${id}`))).toEqual(['3', '0']);
  expect(quantityBox('cap').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(quantityBox('cap'));
  expect(screen.queryByTestId('count-popover-overlay')).toBeNull();
  plus('mug');
  expect(text('refund-total')).toBe(eur(1500));
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.lastCall![0]).toMatchObject({ lines: [{ orderLineId: 'mug', quantity: 1, restock: true }], totalMinor: 1500 });
});

it('N11: refuses more than the order holds after the exchange', () => {
  setup({ lines: [{ ...mug, quantity: 1, totalMinor: 1500 }, cap], orderTotalMinor: 1000 });
  plus('mug');
  expect(text('refund-invalid')).toBe(`You can refund at most ${eur(1000)}.`);
  expect(submitOff()).toBe(true);
});

// v2 refuses both of these; the form lowers a full refund by up to one minor unit per refunded line.
it('gives back what is left when the returned item took one cent off the order', () => {
  setup({ lines: [{ ...mug, quantity: 1, totalMinor: 1500 }, { ...cap, totalMinor: -1 }], orderTotalMinor: 1499 });
  plus('mug');
  expect(text('refund-total')).toBe(eur(1499));
  expect(submitOff()).toBe(false);
});

it('refuses when the returned item took two cents off the order', () => {
  setup({ lines: [{ ...mug, quantity: 1, totalMinor: 1500 }, { ...cap, totalMinor: -2 }], orderTotalMinor: 1498 });
  plus('mug');
  expect(text('refund-invalid')).toBe(`You can refund at most ${eur(1498)}.`);
  expect(submitOff()).toBe(true);
});

it.each([-500, 0])('N9: names the returned item of %i when a basis cannot be used', (totalMinor) => {
  setup({ lines: [mug, { ...cap, totalMinor }], unroundedBasis: { currency: 'EUR', lines: [] } });
  plus('mug');
  expect(text('refund-invalid')).toBe(returnedCap);
  expect(submitOff()).toBe(true);
});

// Fits the mug's paid figure, so the returned item is the only reason the basis is refused.
const mugBasis = { currency: 'EUR', lines: [{ orderLineId: 'mug', grossMajor: '45.00' }] };

it('names the first returned item in the order when there are two', () => {
  setup({ lines: [cap, mug, { ...cap, id: 'hat', name: 'Hat' }], orderTotalMinor: 3500, unroundedBasis: mugBasis });
  plus('mug');
  expect(text('refund-invalid')).toBe(returnedCap);
  expect(submitOff()).toBe(true);
});

it('says a returned part quantity is one, basis or not', () => {
  setup({ lines: [mug, { ...cap, quantity: -0.5 }], unroundedBasis: mugBasis });
  plus('mug');
  expect(text('refund-invalid')).toBe('Cap has a part quantity. Refund this order in your store.');
  expect(submitOff()).toBe(true);
});

function setupQuoted(quote: Omit<RefundQuote, 'selectionKey'>) {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const tree = (matching?: RefundQuote) => <MoneyFormatProvider locale="en">
    <RefundForm lines={[mug, cap]} refunds={[]} currency="EUR" orderReference="1042" orderTotalMinor={4000} unroundedBasis={mugBasis}
      onConfirm={onConfirm} onCancel={vi.fn()} onSelectionChange={onSelectionChange} quote={matching} />
    <PortalHost />
  </MoneyFormatProvider>;
  const { rerender } = render(tree());
  plus('mug');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  rerender(tree({ selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, ...quote }));
  return onConfirm;
}

it("refunds at the store's figure with a matching ready quote", async () => {
  const onConfirm = setupQuoted({
    status: 'ready', totalMinor: 1499, tax: { taxMinor: 0 },
    lines: [{ orderLineId: 'mug', quantity: 1, netMinor: 1499, taxMinor: 0, stockOnly: false }],
  });
  expect(screen.queryByTestId('refund-invalid')).toBeNull();
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls.map(([value]) => value.totalMinor)).toEqual([1499]);
});

it.each(['loading', 'failed'] as const)('names the returned item with a matching %s quote', (status) => {
  setupQuoted({ status });
  expect(text('refund-invalid')).toBe(returnedCap);
  expect(submitOff()).toBe(true);
});
