// The virtual and downloadable not-sent notices (ADR-099): expected strings are written out, not imported.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { PosOrder } from '@tallyui/pos';
import { OrderSyncNotices } from './orders-list';

afterEach(() => cleanup());

function order(sentVersion: 13 | 14): PosOrder {
  const createdAt = '2026-12-03T10:00:00.000Z';
  return {
    id: 'g', commandId: 'command-g', createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: 'line-g', productId: 'custom:gift', name: 'E-gift design', sku: '', quantity: 1, unitPriceMinor: 500, discountMinor: 0,
      netMinor: 500, taxLines: [], custom: { name: 'E-gift design', taxStatus: 'taxable', virtual: true, downloadable: true } }],
    payments: [{ id: 'payment-g', method: 'cash', amountMinor: 500 }], customer: null,
    subtotalMinor: 500, discountMinor: 0, taxMinor: 0, totalMinor: 500, syncStatus: 'applied', sentVersion,
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
  };
}

it('names a custom line sent at 13 as neither virtual nor downloadable on the store', () => {
  render(<OrderSyncNotices order={order(13)} />);
  expect(screen.getByTestId('order-virtual-not-sent-g').textContent).toBe("E-gift design couldn't be sent to the store as virtual.");
  expect(screen.getByTestId('order-downloadable-not-sent-g').textContent).toBe("E-gift design couldn't be sent to the store as downloadable.");
});

it('shows neither notice for the same line sent at 14', () => {
  const { container } = render(<OrderSyncNotices order={order(14)} />);
  expect(screen.queryByTestId('order-virtual-not-sent-g')).toBeNull();
  expect(screen.queryByTestId('order-downloadable-not-sent-g')).toBeNull();
  expect(container.textContent).toBe('');
});
