// The cart's Add charge form offers a custom line's virtual and downloadable rows only at order.create 14 with the trait (ADR-099 d4).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServerCapabilities } from '@tallyui/core';
import { Cart } from './cart';
import { click, SaleHarness, sale } from '../__tests__/sale-harness';

afterEach(cleanup);

const change = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

function openCustom(capabilities: ServerCapabilities) {
  render(<SaleHarness capabilities={capabilities}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
  click('Add charge');
  click('Custom item');
  change('Name', 'Gift card');
  change('Amount', '5.00');
}
const row = (label: string) => screen.queryByRole('button', { name: `+ ${label}` });

it('K1: shows "+ Virtual" but not "+ Downloadable" when the store lists virtual only at 14', { timeout: 20_000 }, () => {
  openCustom({ orderCreate: 14, customLineFacts: { virtual: true } });
  expect(row('Virtual')).not.toBeNull();
  expect(row('Downloadable')).toBeNull();
});

it('K2: shows neither row at order.create 13, even with the trait', { timeout: 20_000 }, () => {
  openCustom({ orderCreate: 13, customLineFacts: { virtual: true, downloadable: true } });
  expect(row('Virtual')).toBeNull();
  expect(row('Downloadable')).toBeNull();
});

it('K3: choosing Virtual and applying passes virtual: true to addCustomLine', { timeout: 20_000 }, () => {
  openCustom({ orderCreate: 14, customLineFacts: { virtual: true, downloadable: true } });
  click('+ Virtual');
  const addCustomLine = vi.spyOn(sale, 'addCustomLine');
  click('Add to Cart');
  expect(addCustomLine).toHaveBeenCalledTimes(1);
  expect(addCustomLine.mock.calls[0][0]).toStrictEqual({ name: 'Gift card', priceMinor: 500, taxStatus: undefined, taxClass: undefined, virtual: true });
  expect(sale.order.lineItems[0]).toMatchObject({ name: 'Gift card', custom: true, virtual: true });
  expect(sale.order.lineItems[0]).not.toHaveProperty('downloadable');
});

it('K4: without the trait shows no row, and addCustomLine gets no fact keys', { timeout: 20_000 }, () => {
  openCustom({ orderCreate: 14 });
  expect(row('Virtual')).toBeNull();
  expect(row('Downloadable')).toBeNull();
  const addCustomLine = vi.spyOn(sale, 'addCustomLine');
  click('Add to Cart');
  expect(addCustomLine).toHaveBeenCalledTimes(1);
  expect(addCustomLine.mock.calls[0][0]).not.toHaveProperty('virtual');
  expect(addCustomLine.mock.calls[0][0]).not.toHaveProperty('downloadable');
  expect(sale.order.lineItems[0]).toMatchObject({ name: 'Gift card', custom: true });
  expect(sale.order.lineItems[0]).not.toHaveProperty('virtual');
});
