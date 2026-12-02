// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

describe.skipIf(!process.env.WOO_CARRIAGE_BASE_URL || !process.env.WOO_CARRIAGE_TOKEN_FILE || !process.env.WOO_CARRIAGE_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 carriage', () => {
  it.each(['N1', 'T1'])('pushes %s through the ledger without warnings', async (name) => {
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
    const createdAt = new Date().toISOString(), taxMinor = name === 'T1' ? 100 : 0, totalMinor = 1000 + taxMinor;
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version: name === 'N1' ? 7 : 8, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor, totalMinor,
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_CARRIAGE_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId: uuid(), method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor }],
        ...(name === 'N1' ? { note: 'Leave at the counter' } : { taxAddress: 'billing', customer: { billing: {
          firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', city: 'New York', state: 'NY', postcode: '10001', country: 'US',
        } } }),
      } };
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied', serverRefs: { totalMinor: envelope.payload.totalMinor } }] });
    if (result.kind === 'results') expect(result.results[0]).not.toHaveProperty('warnings');
    expect(pushes).toHaveLength(1);
    const { document } = await pushes[0].json();
    if (name === 'N1') expect(document.customer_note).toBe('Leave at the counter');
    else {
      expect(document.meta_data).toContainEqual(expect.objectContaining({ key: '_woocommerce_pos_tax_based_on', value: 'billing' }));
      expect(document.billing.state).toBe('NY');
      expect(Number(document.total_tax)).toBe(1.00);
    }
  }, 120000);
});
