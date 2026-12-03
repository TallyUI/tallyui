// @vitest-environment node
// Proof store: stock WCPOS 2.0.7, exclusive prices, a product with no tax on the store base.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

const cases = [
  { name: 'L1: tax ids, order meta and an edited SKU', version: 12 },
  { name: 'L2: control without them', version: 11 },
] as const;
const read: Record<number, { total: string; total_tax: string }> = {};
type Meta = { key: string; value: unknown };

describe.skipIf(!process.env.WOO_X12_BASE_URL || !process.env.WOO_X12_TOKEN_FILE || !process.env.WOO_X12_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 order.create 12 extras', () => {
  it.for(cases)('$name', { timeout: 120000 }, async ({ version }) => {
    const base = process.env.WOO_X12_BASE_URL!;
    const token = (await readFile(process.env.WOO_X12_TOKEN_FILE!, 'utf8')).trim();
    const headers = () => woocommerceConnector.auth.getHeaders({ token });
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });
    const uuid = () => {
      const id = randomUUID();
      return `${id.slice(0, 14)}7${id.slice(15)}`;
    };
    const createdAt = new Date().toISOString(), extras = version === 12;
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor: 0, totalMinor: 1000,
        customer: extras ? { taxIds: [{ type: 'eu_vat', value: 'DE123456789', country: 'DE' }, { type: 'xx_new', value: 'X1' }] } : null,
        ...(extras ? { meta: [{ key: 'gift', value: 'yes' }, { key: 'is_vat_exempt', value: 'no' }] } : {}),
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_X12_PRODUCT_ID!, ...(extras ? { sku: 'LIVE-SKU' } : {}), quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: 1000, tenderedMinor: 1000 }],
      } };
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    if (result.kind !== 'results') return;
    const orderId = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    const response = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/orders/${orderId}`, { headers: await headers() });
    expect(response.status).toBe(200);
    const order = await response.json();
    read[version] = { total: order.total, total_tax: order.total_tax };
    if (extras) {
      expect(order.tax_ids).toContainEqual(expect.objectContaining({ type: 'eu_vat', value: 'DE123456789' }));
      expect(order.tax_ids).toContainEqual(expect.objectContaining({ type: 'other', value: 'X1' }));
      expect(order.meta_data).toContainEqual(expect.objectContaining({ key: 'gift', value: 'yes' }));
      expect((order.meta_data as Meta[]).filter(({ key }) => key.toLowerCase() === 'is_vat_exempt')).toStrictEqual([]);
      expect(order.line_items[0].meta_data).toContainEqual(expect.objectContaining({ key: '_sku', value: 'LIVE-SKU' }));
    }
  });

  it('L1 and L2 have the same total and total tax', () => {
    expect(read[12]).toBeDefined();
    expect(read[12]).toStrictEqual(read[11]);
  });
});
