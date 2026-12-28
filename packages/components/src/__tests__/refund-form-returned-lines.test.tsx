import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider } from '@tallyui/core';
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

it.each([-500, 0])('N9: says a basis cannot be used with a returned item of %i', (totalMinor) => {
  setup({ lines: [mug, { ...cap, totalMinor }], unroundedBasis: { currency: 'EUR', lines: [] } });
  plus('mug');
  expect(text('refund-invalid')).toBe("The store's refund figures for this order do not match its totals.");
  expect(submitOff()).toBe(true);
});
