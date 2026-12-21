import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

const shippingMethods = [{ id: 'flat_rate', label: 'Flat rate' }, { id: 'local_pickup', label: 'Local pickup' }];
const change = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

function addShipping(methods?: typeof shippingMethods, pick?: string) {
  render(<><SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} shippingMethods={methods} />}</SaleHarness>
    <PortalHost /></>);
  act(() => sale.add(blue, traits));
  click('Add charge');
  click('Shipping');
  change('Shipping Method Title', 'Delivery');
  if (pick) {
    fireEvent.click(screen.getByTestId('charge-form-method'));
    fireEvent.click(screen.getByTestId(`charge-form-method-${pick}`));
  }
  change('Amount', '2.40');
  click('Add to Cart');
}

// Each test opens the charge form, a multi-form jsdom render that can pass 5 s on a CI runner (as #913).
describe('Cart shipping method (D7)', { timeout: 20_000 }, () => {
  it('(g) Add charge › Shipping puts the picked method on the line', () => {
    addShipping(shippingMethods, 'flat_rate');
    expect(sale.order.shipping).toHaveLength(1);
    expect(sale.order.shipping![0].methodId).toBe('flat_rate');
  });

  it('(h) editing the line changes its method and keeps its amount', () => {
    addShipping(shippingMethods, 'flat_rate');
    const { amountMinor } = sale.order.shipping![0];
    fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
    click('Edit Delivery');
    const form = within(screen.getByRole('group', { name: 'Edit Delivery' }));
    expect(form.getByTestId('charge-form-method').textContent).toBe('Flat rate');
    fireEvent.click(form.getByTestId('charge-form-method'));
    fireEvent.click(screen.getByTestId('charge-form-method-local_pickup'));
    click('Save');
    expect(sale.order.shipping![0]).toMatchObject({ methodId: 'local_pickup', amountMinor });
    expect(amountMinor).toBe(240);
  });

  it('(i) without shippingMethods the line has no method', () => {
    addShipping();
    expect(screen.queryByTestId('charge-form-method')).toBeNull();
    expect(sale.order.shipping).toHaveLength(1);
    expect(sale.order.shipping![0].methodId).toBeUndefined();
  });

  it('M8: saving an untouched shipping line without a method keeps the same row', () => {
    addShipping(shippingMethods);
    const row = sale.order.shipping![0];
    fireEvent.click(screen.getByRole('button', { name: /^Delivery, .+, actions$/ }));
    click('Edit Delivery');
    click('Save');
    expect(sale.order.shipping![0]).toBe(row);
  });
});
