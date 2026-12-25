import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundModal } from '../order/refund-modal';
import { renderedClasses } from './fiber';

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
