// @vitest-environment node
// Proof store: stock WCPOS 2.0.7, exclusive prices, taxes on the billing address, one US/NY 10% rate.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { payloadShapeErrors } from '@tallyui/core/server';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

const cases = [
  { name: 'T1: exempt with a staff-only reason', key: 'T1', version: 13, exempt: true, reason: true },
  { name: 'T2: exempt without a reason', key: 'T2', version: 12, exempt: true, reason: false },
  { name: 'C1: taxed control', key: 'C1', version: 12, exempt: false, reason: false },
] as const;
const read: Record<string, { total: string; total_tax: string }> = {};
type Meta = { key: string; value: unknown };

describe.skipIf(!process.env.WOO_X13_BASE_URL || !process.env.WOO_X13_TOKEN_FILE || !process.env.WOO_X13_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 order.create 13 tax exemption', () => {
  it.for(cases)('$name', { timeout: 120000 }, async ({ key, version, exempt, reason }) => {
    const base = process.env.WOO_X13_BASE_URL!;
    const token = (await readFile(process.env.WOO_X13_TOKEN_FILE!, 'utf8')).trim();
    const headers = () => woocommerceConnector.auth.getHeaders({ token });
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });
    const uuid = () => {
      const id = randomUUID();
      return `${id.slice(0, 14)}7${id.slice(15)}`;
    };
    const createdAt = new Date().toISOString(), taxMinor = exempt ? 0 : 100, totalMinor = 1000 + taxMinor;
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor, totalMinor,
        ...(exempt ? { taxExempt: true } : {}),
        ...(reason ? { taxExemptReason: { text: 'LIVE-REASON-13', certificateId: 'LIVE-CERT-13' } } : {}),
        taxAddress: 'billing',
        customer: { billing: { firstName: 'Live', lastName: 'Exempt', address1: '1 Test St', city: 'New York', state: 'NY', postcode: '10001', country: 'US' } },
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_X13_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: totalMinor, tenderedMinor: totalMinor }],
      } };
    expect(payloadShapeErrors(envelope.payload)).toStrictEqual([]);
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    if (result.kind !== 'results') return;
    const orderId = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    const response = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/orders/${orderId}`, { headers: await headers() });
    expect(response.status).toBe(200);
    const order = await response.json();
    read[key] = { total: order.total, total_tax: order.total_tax };
    const vatExempt = (order.meta_data as Meta[]).filter(({ key }) => key.toLowerCase() === 'is_vat_exempt');
    if (exempt) {
      expect(parseFloat(order.total_tax)).toBe(0);
      expect(vatExempt).toHaveLength(1);
      expect(vatExempt[0].value).toBe('yes');
    } else {
      expect(parseFloat(order.total_tax)).toBe(1);
      expect(vatExempt).toStrictEqual([]);
    }
    if (reason) expect(JSON.stringify(order)).not.toMatch(/LIVE-REASON-13|LIVE-CERT-13|taxExemptReason/);
  });

  it('T1 and T2 have the same total and total tax', () => {
    expect(read.T1).toBeDefined();
    expect(read.T1).toStrictEqual(read.T2);
  });

  it('the control is taxed', () => {
    expect(read.C1.total_tax).not.toEqual(read.T1.total_tax);
  });
});
