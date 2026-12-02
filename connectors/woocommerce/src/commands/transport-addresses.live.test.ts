// @vitest-environment node
// Proof store: stock WCPOS 2.0.7, base US:CA with no CA rate, one US/NY 10% rate, woocommerce_tax_based_on = billing.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

const cases = [
  { name: 'A1: informational addresses', version: 11, taxMinor: 0, totalMinor: 1000, totalTax: '0.00' },
  { name: 'A2: taxed on billing', version: 8, taxMinor: 100, totalMinor: 1100, totalTax: '1.00' },
] as const;

describe.skipIf(!process.env.WOO_ADDR_BASE_URL || !process.env.WOO_ADDR_TOKEN_FILE || !process.env.WOO_ADDR_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 customer addresses', () => {
  it.for(cases)('$name', { timeout: 120000 }, async ({ version, taxMinor, totalMinor, totalTax }) => {
    const base = process.env.WOO_ADDR_BASE_URL!;
    const token = (await readFile(process.env.WOO_ADDR_TOKEN_FILE!, 'utf8')).trim();
    const headers = () => woocommerceConnector.auth.getHeaders({ token });
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });
    const uuid = () => {
      const id = randomUUID();
      return `${id.slice(0, 14)}7${id.slice(15)}`;
    };
    const createdAt = new Date().toISOString(), clientPaymentId = uuid();
    const billing = { firstName: 'Ann', address1: '1 State St', city: 'Albany', state: 'NY', postcode: '12207', country: 'US' };
    const shipping = { ...billing, address1: '2 Pine St' };
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor, totalMinor,
        customer: { billing, shipping }, ...(version === 8 ? { taxAddress: 'billing' } : {}),
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_ADDR_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId, method: 'cash', ...(version === 11 ? { methodId: 'pos_cash' } : {}), amountMinor: totalMinor, tenderedMinor: totalMinor }],
      } };
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied', serverRefs: { totalMinor } }] });
    if (result.kind !== 'results') return;
    const orderId = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    const read = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wc/v3')}/orders/${orderId}`, { headers: await headers() });
    expect(read.status).toBe(200);
    const order = await read.json();
    expect(order.total_tax).toBe(totalTax);
    if (version === 11) {
      expect(order.billing).toMatchObject({ state: 'NY', address_1: billing.address1 });
      expect(order.shipping.address_1).toBe(shipping.address1);
      expect(order.meta_data).not.toContainEqual(expect.objectContaining({ key: '_woocommerce_pos_tax_based_on' }));
    }
  });
});
