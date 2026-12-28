// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toWooStoreOrder } from '@tallyui/connector-woocommerce';
import { buildReceiptDataFromStoreOrder, wcposSourceFromStoreOrder, type ReceiptConfig } from '@tallyui/pos';

const config: ReceiptConfig = { storeName: 'Test Store', storeAddress: '1 Main St', cashier: 'Bob', register: 'POS-1' };
const raw = {
  id: 11, number: '11', status: 'completed', currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', customer_id: 0,
  total: '10.000000', total_tax: '0.000000', discount_total: '0', discount_tax: '0',
  line_items: [{ id: 41, name: 'Mug', quantity: 1, subtotal: '10.000000', subtotal_tax: '0', total: '10.000000', total_tax: '0' }],
};

describe('the addresses of a WooCommerce order on a reprint (WOO-ORDER-ADDRESSES-READ)', () => {
  it('A6 names the shipping person on the receipt when billing has only an email', () => {
    const order = toWooStoreOrder({
      ...raw, billing: { first_name: '', last_name: '', email: 'guest@example.com' }, shipping: { first_name: 'Sam', last_name: 'Lee' },
    });
    expect(buildReceiptDataFromStoreOrder(order, config).header.customer).toBe('Sam Lee');
  });

  it('A7 gives the WCPOS receipt template the first and last name apart', () => {
    const order = toWooStoreOrder({ ...raw, billing: { first_name: 'Ann', last_name: 'Bell' } });
    expect(wcposSourceFromStoreOrder(order, config).customer).toMatchObject({ firstName: 'Ann', lastName: 'Bell' });
  });
});
