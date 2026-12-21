import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SALE_SAVING, type SaleRemoval } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

const NAME_LABEL = { Fee: 'Fee Name', Shipping: 'Shipping Method Title', 'Custom item': 'Name' } as const;
const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => { cleanup(); dimensions = tablet; });

it('OR1: inline Remove reports the line as it was, ready for Undo', () => {
  const onRemoved = vi.fn<(removal: SaleRemoval) => void>();
  render(<SaleHarness>{(sale) => <Cart sale={sale} onRemoved={onRemoved} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  const [line] = sale.order.lineItems;
  click(`Remove ${line.name}`);
  expect(sale.order.lineItems).toEqual([]);
  expect(onRemoved).toHaveBeenCalledTimes(1);
  const [removal] = onRemoved.mock.calls[0];
  expect(removal).toMatchObject({ kind: 'line', id: line.id, index: 0, item: { name: line.name } });
  act(() => { expect(sale.restore(removal)).toBeNull(); });
  expect(sale.order.lineItems).toEqual([line]);
});

it('OR2: inline minus reports only the decrement that removes the line', () => {
  const onRemoved = vi.fn();
  render(<SaleHarness>{(sale) => <Cart sale={sale} onRemoved={onRemoved} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  click('Increase Shirt');
  expect(sale.order.lineItems[0].quantity).toBe(2);
  click('Decrease Shirt');
  expect(sale.order.lineItems[0].quantity).toBe(1);
  expect(onRemoved).not.toHaveBeenCalled();
  click('Decrease Shirt');
  expect(sale.order.lineItems).toEqual([]);
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(onRemoved.mock.calls[0][0]).toMatchObject({ kind: 'line', item: { quantity: 1 } });
});

it.each([undefined, 'close'] as const)('OR3: the quantity popover reports removal (lineCommit: %s)', (lineCommit) => {
  const onRemoved = vi.fn();
  render(<><SaleHarness>{(sale) => <Cart sale={sale} lineEditor="popover" lineCommit={lineCommit} onRemoved={onRemoved} />}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  click('Edit quantity of Shirt');
  const popover = within(screen.getByRole('dialog'));
  fireEvent.click(lineCommit === 'close' ? popover.getByTestId('quantity-popover-remove') : popover.getByRole('button', { name: 'Remove Shirt' }));
  expect(sale.order.lineItems).toEqual([]);
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(onRemoved.mock.calls[0][0]).toMatchObject({ kind: 'line', item: { name: 'Shirt' } });
});

it('OR4: the charge strip reports the fee and shipping snapshots', { timeout: 20_000 }, () => {
  const onRemoved = vi.fn();
  render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} onRemoved={onRemoved} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  for (const [kind, name, amount] of [['Fee', 'Bag', '1.20'], ['Shipping', 'Delivery', '2.40']] as const) {
    click('Add charge');
    click(kind);
    fireEvent.change(screen.getByRole('textbox', { name: NAME_LABEL[kind] }), { target: { value: name } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
    click('Add to Cart');
  }
  fireEvent.click(screen.getByRole('button', { name: /^Bag, .+, actions$/ }));
  click('Remove Bag');
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(onRemoved.mock.calls[0][0]).toMatchObject({ kind: 'fee', item: { name: 'Bag' } });
  fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
  click('Remove Delivery');
  expect(onRemoved).toHaveBeenCalledTimes(2);
  expect(onRemoved.mock.calls[1][0]).toMatchObject({ kind: 'shipping', item: { name: 'Delivery' } });
});

it('OR5: refused line and fee removals do not notify', () => {
  const onRemoved = vi.fn();
  render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) =>
    <Cart sale={{ ...sale, remove: () => {}, removeFee: () => SALE_SAVING }} onRemoved={onRemoved} />}</SaleHarness>);
  act(() => { sale.add(blue, traits); sale.addFee({ name: 'Bag', amountMinor: 120 }); });
  click('Remove Shirt');
  expect(sale.order.lineItems[0].name).toBe('Shirt');
  fireEvent.click(screen.getByRole('button', { name: /^Bag, .+, actions$/ }));
  click('Remove Bag');
  expect(sale.order.fees?.[0].name).toBe('Bag');
  expect(onRemoved).not.toHaveBeenCalled();
});

it('OR6: inline Remove works without onRemoved', () => {
  render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  click('Remove Shirt');
  expect(sale.order.lineItems).toEqual([]);
});

it('OR7: the product line strip reports the removed line once', () => {
  const onRemoved = vi.fn();
  render(<SaleHarness>{(sale) => <Cart sale={sale} onRemoved={onRemoved} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  fireEvent.click(screen.getByRole('button', { name: /^Shirt, .+, actions$/ }));
  const strip = within(screen.getByTestId('cart-line-strip-actions'));
  fireEvent.click(strip.getByRole('button', { name: 'Remove Shirt' }));
  expect(sale.order.lineItems).toEqual([]);
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(onRemoved.mock.calls[0][0]).toMatchObject({ kind: 'line', item: { name: 'Shirt' } });
});
