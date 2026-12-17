import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Cart } from '../sale/cart';
import { SaleHarness } from './sale-harness';

afterEach(cleanup);

it.each([
  [['other-register'], '1 sale from another register moved to Parked'],
  [['other-session'], '1 sale from another session moved to Parked'],
  [['card-payment'], '1 sale with a card payment to check moved to Parked'],
  [['not-restored'], '1 unfinished sale moved to Parked'],
  [['other-session', 'other-register'], '2 unfinished sales moved to Parked'],
  [['other-register', 'other-register'], '2 sales from another register moved to Parked'],
] as const)('explains %j as %s', (reasons, title) => {
  const demoted = reasons.map((reason, index) => ({ id: String(index), reason }));
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, demoted }} />}</SaleHarness>);
  expect(within(screen.getByTestId('cart-demoted')).getByText(title)).toBeTruthy();
});

const demoted = [{ id: 'draft', reason: 'not-restored' }] as const;

it('opens Parked without dismissing, and dismisses only on Dismiss', () => {
  const onOpenParked = vi.fn(), dismissDemoted = vi.fn();
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, demoted, dismissDemoted }} onOpenParked={onOpenParked} />}</SaleHarness>);
  const notice = within(screen.getByTestId('cart-demoted'));
  fireEvent.click(notice.getByRole('button', { name: 'Open Parked' }));
  expect(onOpenParked).toHaveBeenCalledTimes(1);
  expect(dismissDemoted).not.toHaveBeenCalled();
  fireEvent.click(notice.getByRole('button', { name: 'Dismiss' }));
  expect(dismissDemoted).toHaveBeenCalledTimes(1);
});

it('offers only Dismiss without onOpenParked', () => {
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, demoted }} />}</SaleHarness>);
  const notice = within(screen.getByTestId('cart-demoted'));
  expect(notice.queryByRole('button', { name: 'Open Parked' })).toBeNull();
  expect(notice.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
});

it('shows no notice without demoted drafts', () => {
  render(<SaleHarness>{(current) => <Cart sale={{ ...current, demoted: [] }} />}</SaleHarness>);
  expect(screen.queryByTestId('cart-demoted')).toBeNull();
});
