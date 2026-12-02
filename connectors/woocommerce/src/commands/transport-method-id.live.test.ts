// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

type Case = { name: string; method: 'cash' | 'external'; methodId: string; tenderedMinor?: number; ledgerMethodId: string; tendered?: number; orderStatus: string };

// Order status is the store's per-gateway POS default: 2.0.7 puts bacs and cheque on hold (Payment_Gateways_Section::read, $on_hold_gateways; descriptor defaults.order_status).
const cases: Case[] = [
  { name: 'M1', method: 'cash', methodId: 'cod', tenderedMinor: 2000, ledgerMethodId: 'cod', tendered: 20, orderStatus: 'completed' }, { name: 'M2', method: 'external', methodId: 'bacs', ledgerMethodId: 'bacs', orderStatus: 'on-hold' },
  // `cheque` is a webview method on the proof store (a capture-mode filter), so the record falls back to pos_card.
  { name: 'M3', method: 'external', methodId: 'cheque', ledgerMethodId: 'pos_card', orderStatus: 'completed' },
  { name: 'M4', method: 'cash', methodId: 'pos_cash', tenderedMinor: 1000, ledgerMethodId: 'pos_cash', tendered: 10, orderStatus: 'completed' },
];

describe.skipIf(!process.env.WOO_METHOD_BASE_URL || !process.env.WOO_METHOD_TOKEN_FILE || !process.env.WOO_METHOD_PRODUCT_ID)('live stock WooCommerce POS 2.0.7 payment method id', () => {
  it.for(cases)('records $name ($methodId) on the ledger as $ledgerMethodId', { timeout: 120000 }, async (c) => {
    const base = process.env.WOO_METHOD_BASE_URL!;
    const token = (await readFile(process.env.WOO_METHOD_TOKEN_FILE!, 'utf8')).trim();
    const headers = () => woocommerceConnector.auth.getHeaders({ token });
    let methodReads = 0;
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers,
      fetch: async (input, init) => {
        if (String(input).endsWith('/payment-methods') && (init?.method ?? 'GET') === 'GET') methodReads += 1;
        return fetch(input, init);
      } });
    const uuid = () => {
      const id = randomUUID();
      return `${id.slice(0, 14)}7${id.slice(15)}`;
    };
    const createdAt = new Date().toISOString(), clientPaymentId = uuid();
    const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version: 10, createdAt, deviceId: 'till', attempt: 1,
      payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor: 0, totalMinor: 1000,
        lines: [{ clientLineId: 'product', variantId: process.env.WOO_METHOD_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
        payments: [{ clientPaymentId, method: c.method, methodId: c.methodId, amountMinor: 1000,
          ...(c.tenderedMinor !== undefined ? { tenderedMinor: c.tenderedMinor } : {}) }],
      } };
    const result = await transport.send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied', serverRefs: { totalMinor: 1000 } }] });
    if (result.kind !== 'results') return;
    expect(result.results[0]).not.toHaveProperty('warnings');
    expect(methodReads).toBe(c.name === 'M4' ? 0 : 1);

    // v2.0.7 has no list route for an order's payments (API/V2/Payments_Controller.php registers only
    // POST .../payments and GET .../payments/<uuid>/status), so the ledger is read from the order's `_wcpos_payments` meta.
    const orderId = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    const read = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wc/v3')}/orders/${orderId}`, { headers: await headers() });
    expect(read.status).toBe(200);
    const order = await read.json();
    const meta = (order.meta_data as { key: string; value: unknown }[]).find(({ key }) => key === '_wcpos_payments');
    expect(meta).toBeDefined();
    const ledger = typeof meta!.value === 'string' ? JSON.parse(meta!.value) : meta!.value;
    const rows = ledger.payments as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.method_id).toBe(c.ledgerMethodId);
    expect(Number(row.amount)).toBe(10);
    expect(row.status).toBe('captured');
    if (c.tendered !== undefined) expect(Number(row.tendered)).toBe(c.tendered);
    else expect(row.tendered ?? null).toBeNull();
    expect(order.status).toBe(c.orderStatus);
  });
});
