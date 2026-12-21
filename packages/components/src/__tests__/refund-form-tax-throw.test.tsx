import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

vi.mock('@tallyui/pos', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tallyui/pos')>();
  let calls = 0;
  return { ...real, refundTaxOf: (...args: Parameters<typeof real.refundTaxOf>) => {
    calls += 1;
    if (calls === 1) throw new Error('tax broke');
    return real.refundTaxOf(...args);
  } };
});

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
const plus = (id: string) => fireEvent.click(within(screen.getByTestId(`refund-qty-${id}`)).getByText('+'));

afterEach(() => cleanup());

it('FT1: a throw while working out the refund tax shows the error and leaves the form usable', async () => {
  const onConfirm = vi.fn();
  render(<PortalHost />);
  render(<RefundForm {...fixture} onConfirm={onConfirm} onCancel={vi.fn()} />);
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  fireEvent.click(screen.getByTestId('refund-confirm'));
  await waitFor(() => expect(screen.getByTestId('refund-error').textContent).toBe('tax broke'));
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0][1]).toMatchObject({ tax: { taxMinor: 100 } });
});
