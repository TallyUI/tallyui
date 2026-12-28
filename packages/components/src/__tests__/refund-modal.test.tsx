import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundModal } from '../order/refund-modal';
import { renderedClasses } from './fiber';
import { quantityBox } from './refund-quantity';

// The Confirm press guard reads this clock; here it moves 1 s per read so the Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

afterEach(() => cleanup());

function renderModal() {
  const onOpenChange = vi.fn();
  render(<>
    <RefundModal
      lines={[{ id: 'line-a', name: 'Shirt', quantity: 1, totalMinor: 1000, taxMinor: 200 }]}
      refunds={[]}
      currency="EUR"
      orderReference="1042"
      orderTotalMinor={1200}
      refundedMinor={0}
      lineLayout="table"
      open
      onOpenChange={onOpenChange}
      onConfirm={vi.fn()}
    />
    <PortalHost />
  </>);
  return onOpenChange;
}

it('CC1: the 44 px close button sits in the refund panel corner directly after the title', async () => {
  renderModal();
  const close = await screen.findByTestId('refund-modal-dismiss');
  const classes = renderedClasses(close);
  expect(classes).toEqual(expect.arrayContaining(['absolute', 'right-1', 'top-3', 'h-11', 'w-11']));
  expect(classes).not.toContain('h-8');
  expect(classes).not.toContain('w-8');
  expect(close.parentElement).toBe(screen.getByTestId('refund-modal'));
  expect(screen.getByRole('heading', { name: 'Refund Order #1042' }).nextElementSibling).toBe(close);
});

it('CC2: pressing the close button dismisses the refund modal once', async () => {
  const onOpenChange = renderModal();
  fireEvent.click(await screen.findByTestId('refund-modal-dismiss'));
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('passes partQuantities to the form', async () => {
  const onConfirm = vi.fn();
  render(<>
    <RefundModal lines={[{ id: 'a', name: 'Rope', quantity: 2.5, totalMinor: 2500, taxMinor: 500 }]} refunds={[]} currency="EUR"
      orderReference="1042" orderTotalMinor={3000} partQuantities open onOpenChange={vi.fn()} onConfirm={onConfirm} />
    <PortalHost />
  </>);
  await screen.findByTestId('refund-modal');
  fireEvent.click(quantityBox('a'));
  for (const key of ['0', 'decimal', '5']) fireEvent.click(screen.getByTestId(`count-popover-keypad-key-${key}`));
  fireEvent.click(screen.getByTestId('count-popover-done'));
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-submit'));
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.lastCall![0]).toMatchObject({ lines: [{ orderLineId: 'a', quantity: 0.5 }], totalMinor: 600 });
});
