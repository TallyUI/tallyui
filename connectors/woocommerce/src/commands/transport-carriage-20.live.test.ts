// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

describe.skipIf(!process.env.WOO_CARRIAGE_BASE_URL || !process.env.WOO_CARRIAGE_TOKEN_FILE || !process.env.WOO_CARRIAGE_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 carriage', () => {
  it.for(['N1', 'T1', 'T2', 'C1'])('pushes %s through the ledger without warnings', { timeout: 120000 }, async (name, { skip }) => {
    const code = process.env.WOO_CARRIAGE_COUPON_CODE!, couponId = process.env.WOO_CARRIAGE_COUPON_ID!;
    skip(name === 'C1' && (!code || !couponId));
    const token = (await readFile(process.env.WOO_CARRIAGE_TOKEN_FILE!, 'utf8')).trim();
    const pushes: Response[] = [];
    const transport = createWooCommandTransport({ baseUrl: process.env.WOO_CARRIAGE_BASE_URL!,
      getHeaders: () => woocommerceConnector.auth.getHeaders({ token }),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (String(input).endsWith('/push/orders')) pushes.push(response.clone());
        return response;
      } });
    const uuid = () => {
      const id = randomUUID();
      return `${id.slice(0, 14)}7${id.slice(15)}`;
    };
    const createdAt = new Date().toISOString(), taxMinor = name === 'T1' || name === 'T2' ? 100 : 0;
    const subtotalMinor = name === 'C1' ? 900 : 1000, totalMinor = subtotalMinor + taxMinor;
    // At cap 9 the till keeps content version 6 for a Woo coupon without line shares (pos-order/command.ts).
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version: name === 'C1' ? 6 : name === 'N1' ? 7 : 8, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor, taxMinor, totalMinor,
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_CARRIAGE_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId: uuid(), method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor }],
        ...(name === 'C1' ? { coupons: [{ code, couponId, discountMinor: 100, discountTaxMinor: 0 }] }
          : name === 'T2' ? { taxAddress: 'shipping', customer: {
            billing: { firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', city: 'Los Angeles', state: 'CA', postcode: '90001', country: 'US' },
            shipping: { firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', city: 'New York', state: 'NY', postcode: '10001', country: 'US' },
          } }
          : name === 'N1' ? { note: 'Leave at the counter' } : { taxAddress: 'billing', customer: { billing: {
          firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', city: 'New York', state: 'NY', postcode: '10001', country: 'US',
        } } }),
      } };
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied', serverRefs: { totalMinor: envelope.payload.totalMinor } }] });
    if (result.kind === 'results') expect(result.results[0]).not.toHaveProperty('warnings');
    expect(pushes).toHaveLength(1);
    const { document } = await pushes[0].json();
    if (name === 'N1') expect(document.customer_note).toBe('Leave at the counter');
    else if (name === 'T1') {
      expect(document.meta_data).toContainEqual(expect.objectContaining({ key: '_woocommerce_pos_tax_based_on', value: 'billing' }));
      expect(document.billing.state).toBe('NY');
      expect(Number(document.total_tax)).toBe(1.00);
    } else if (name === 'T2') {
      expect(document.meta_data).toContainEqual(expect.objectContaining({ key: '_woocommerce_pos_tax_based_on', value: 'shipping' }));
      expect(document.shipping.state).toBe('NY');
      expect(document.billing.state).toBe('CA');
      expect(Number(document.total_tax)).toBe(1.00);
      expect(Number(document.total)).toBe(11.00);
    } else {
      expect(document.coupon_lines.map((line: { code: string }) => line.code.toLowerCase())).toContain(code.toLowerCase());
      expect(Number(document.total)).toBe(9.00);
      expect(Number(document.discount_total)).toBe(1.00);
    }
  });
});
