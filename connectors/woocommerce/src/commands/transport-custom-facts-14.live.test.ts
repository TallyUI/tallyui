// @vitest-environment node
// Proof store: stock WCPOS 2.0.7, exclusive prices, taxes on the billing address, one US/NY 10% rate (ADR-099 condition 1).
// WOO_X14_CUSTOMER_ID is a registered customer, so My Account shows the L1 order to them.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { payloadShapeErrors, precheckCommand, SUPPORTED_ORDER_CREATE_VERSIONS } from '@tallyui/core/server';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

type Facts = { virtual?: true; downloadable?: true };
const cases: ReadonlyArray<{ name: string; key: string; version: OrderCreateEnvelope['version']; line: string; facts: Facts }> = [
  { name: 'L1: both facts at 14', key: 'L1', version: 14, line: 'LIVE-D62-VD', facts: { virtual: true, downloadable: true } },
  { name: 'L2: virtual only at 14', key: 'L2', version: 14, line: 'LIVE-D62-V', facts: { virtual: true } },
  { name: 'L3: the same sale at 13, no facts', key: 'L3', version: 13, line: 'LIVE-D62-VD', facts: {} },
];
const read: Record<string, { total: string; total_tax: string }> = {};
type Meta = { key: string; value: unknown };
type Line = Record<string, unknown> & { meta_data: Meta[] };
const env = process.env;
const uuid = () => {
  const id = randomUUID();
  return `${id.slice(0, 14)}7${id.slice(15)}`;
};
// One taxable custom line of 10.00 for the proof customer, billed to New York (10%), paid in cash.
function sale(version: OrderCreateEnvelope['version'], name: string, facts: Facts): OrderCreateEnvelope {
  const createdAt = new Date().toISOString();
  return { id: uuid(), type: 'order.create', version, createdAt, deviceId: 'till', attempt: 1,
    payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor: 100, totalMinor: 1100,
      taxAddress: 'billing',
      customer: { customerId: env.WOO_X14_CUSTOMER_ID!,
        billing: { firstName: 'Live', lastName: 'D62', address1: '1 Test St', city: 'New York', state: 'NY', postcode: '10001', country: 'US' } },
      lines: [{ clientLineId: 'custom', quantity: 1, unitPriceMinor: 1000, custom: { name, taxStatus: 'taxable', ...facts } }],
      payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: 1100, tenderedMinor: 1100 }],
    } };
}

describe.skipIf(!env.WOO_X14_BASE_URL || !env.WOO_X14_TOKEN_FILE || !env.WOO_X14_CUSTOMER_ID)('live stock WooCommerce POS 2.0.7 order.create 14 custom-line facts', () => {
  it.for(cases)('$name', { timeout: 120000 }, async ({ key, version, line, facts }) => {
    const base = env.WOO_X14_BASE_URL!;
    const token = (await readFile(env.WOO_X14_TOKEN_FILE!, 'utf8')).trim();
    const headers = () => woocommerceConnector.auth.getHeaders({ token });
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });
    const envelope = sale(version, line, facts);
    expect(payloadShapeErrors(envelope.payload)).toStrictEqual([]);
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    if (result.kind !== 'results') return;
    const orderId = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    const response = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/orders/${orderId}`, { headers: await headers() });
    expect(response.status).toBe(200);
    const order = await response.json();
    read[key] = { total: order.total, total_tax: order.total_tax };
    const items = order.line_items as Line[];
    const posData = items[0].meta_data.filter(meta => meta.key === '_woocommerce_pos_data');
    // The status is recorded, not asserted: how Woo's status meets a virtual and downloadable line is the control's to show.
    console.log(`${key} order ${orderId} status ${order.status} total ${order.total} total_tax ${order.total_tax} _woocommerce_pos_data ${JSON.stringify(posData[0]?.value)}`);
    expect(posData).toHaveLength(1);
    const value = posData[0].value;
    expect(typeof value === 'string' ? JSON.parse(value) : value)
      .toStrictEqual({ price: '10.00', regular_price: '10.00', tax_status: 'taxable', ...facts });
    // M15 live: neither key anywhere on the order but inside _woocommerce_pos_data.
    const stripped = { ...order, line_items: items.map(item => ({ ...item, meta_data: item.meta_data.filter(meta => meta.key !== '_woocommerce_pos_data') })) };
    expect(JSON.stringify(stripped)).not.toMatch(/virtual|downloadable/);
  });

  it('L4: a fact at 12 passes the shape check and core precheck refuses it, so nothing is sent', () => {
    const envelope = sale(12, 'LIVE-D62-L4', { virtual: true });
    expect(payloadShapeErrors(envelope.payload)).toStrictEqual([]);
    expect(precheckCommand(envelope, { orderCreate: [...SUPPORTED_ORDER_CREATE_VERSIONS], register: [1] }))
      .toEqual({ id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', message: 'lines[0].custom.virtual requires version 14' } });
  });

  it('L1 and L3 have the same total and total tax (the facts are informational)', () => {
    expect(read.L1).toBeDefined();
    expect(read.L1.total).toBe(read.L3.total);
    expect(read.L1.total_tax).toBe(read.L3.total_tax);
  });
});
