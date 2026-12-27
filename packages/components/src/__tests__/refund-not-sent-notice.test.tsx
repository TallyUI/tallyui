import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RefundNotSentNotice } from '../order/refund-not-sent-notice';

afterEach(cleanup);

it.each([
  ['refunded_since', 'This refund was not sent, because the order has had another refund in the meantime. Look at the order, and make the refund again if it is still owed.'],
  ['order_unread', 'Nothing was sent, because the order could not be read from the store. Try again.'],
] as const)('shows the line for %s in a polite live region, and no button without a handler', (reason, text) => {
  render(<RefundNotSentNotice reason={reason} />);
  const line = screen.getByTestId('refund-not-sent-line');
  expect(line.textContent).toBe(text);
  expect(line.getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('button')).toBeNull();
});

it('has no button for refunded_since, even with a handler', () => {
  render(<RefundNotSentNotice reason="refunded_since" onTryAgain={vi.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('calls the handler once per press for order_unread', () => {
  const onTryAgain = vi.fn();
  render(<RefundNotSentNotice reason="order_unread" onTryAgain={onTryAgain} />);
  const button = screen.getByTestId('refund-not-sent-try-again');
  expect(button.textContent).toBe('Try again');
  fireEvent.click(button);
  expect(onTryAgain).toHaveBeenCalledTimes(1);
});
