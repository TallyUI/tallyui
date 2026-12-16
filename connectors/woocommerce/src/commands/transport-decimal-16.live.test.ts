// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { payloadShapeErrors } from '@tallyui/core/server';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

const env = process.env;
const uuid = () => {
  const id = randomUUID();
  return `${id.slice(0, 14)}7${id.slice(15)}`;
};
const rows: Array<[mode: 'excl' | 'incl' | 'off', row: string, quantity: number, subtotalMinor: number, taxMinor: number, discountMinor?: number,
  coupon?: { env: 'WOO_D16_COUPON_C10' | 'WOO_D16_COUPON_NOSALE'; discountMinor: number; discountTaxMinor: number; totalMinor: number; regular?: true }]> = [
  ['excl', 'R1', 1.5, 500, 50],
  ['excl', 'R1f', 2.5, 833, 83],
  ['excl', 'R3', 1.5, 450, 45, 50],
  ['excl', 'R4', 1.5, 400, 40, 100],
  ['excl', 'R9', 1.5, 500, 0],
  ['excl', 'R10', 0.000001, 0, 0],
  ['excl', 'R14', 2, 666, 67],
  ['incl', 'R2', 1.5, 455, 45],
  ['off', 'R1', 1.5, 500, 50],
  ['excl', 'R5s', 1.5, 500, 45, undefined, { env: 'WOO_D16_COUPON_C10', discountMinor: 50, discountTaxMinor: 5, totalMinor: 495 }],
  ['incl', 'R6s', 1.5, 455, 41, undefined, { env: 'WOO_D16_COUPON_C10', discountMinor: 45, discountTaxMinor: 5, totalMinor: 450 }],
  ['excl', 'L07', 0.7, 233, 13, undefined, { env: 'WOO_D16_COUPON_NOSALE', discountMinor: 100, discountTaxMinor: 10, totalMinor: 146, regular: true }],
];

describe.skipIf(!env.WOO_D16_BASE_URL || !env.WOO_D16_TOKEN_FILE || !env.WOO_D16_PRODUCT_ID || !env.WOO_D16_MODE)('live stock WooCommerce POS decimal quantities', () => {
  for (const [mode, row, quantity, subtotalMinor, taxMinor, discountMinor, coupon] of rows) {
    it.skipIf(env.WOO_D16_MODE !== mode || (row === 'R9' && !env.WOO_D16_ZERO_PRODUCT_ID) || (coupon !== undefined && !env[coupon.env]))(`${mode} ${row}`, { timeout: 120000 }, async () => {
      const baseUrl = env.WOO_D16_BASE_URL!;
      const token = (await readFile(env.WOO_D16_TOKEN_FILE!, 'utf8')).trim();
      const getHeaders = () => woocommerceConnector.auth.getHeaders({ token });
      const transport = createWooCommandTransport({ baseUrl, getHeaders });
      const read = async (path: string) => {
        const response = await fetch(`${baseUrl.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/${path}`, { headers: await getHeaders() });
        expect(response.status).toBe(200);
        return response.json();
      };
      const productId = row === 'R9' ? env.WOO_D16_ZERO_PRODUCT_ID! : env.WOO_D16_PRODUCT_ID!;
      const createdAt = new Date().toISOString(), totalMinor = coupon?.totalMinor ?? subtotalMinor + taxMinor;
      const clientLineId = uuid(), discount = discountMinor === undefined ? {} : { discountMinor };
      const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version: row === 'R14' ? 15 : 16, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: mode === 'incl', subtotalMinor, taxMinor, totalMinor, ...discount,
          ...(row === 'R14' ? { cashierCheckId: 'chk_live_r14' } : {}),
          ...(coupon ? { coupons: [{ code: env[coupon.env]!, couponId: env[coupon.env]!, discountMinor: coupon.discountMinor, discountTaxMinor: coupon.discountTaxMinor }] } : {}),
          lines: [{ clientLineId, variantId: productId, unitPriceMinor: 333, quantity, ...discount, ...(coupon?.regular ? { regularUnitPriceMinor: 333 } : {}) }],
          payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: totalMinor, tenderedMinor: totalMinor }],
        } };
      const context = mode === 'incl' ? { local: { orders: new Map([[envelope.id, { lines: [{ id: clientLineId, netMicros: '454545500',
        ...(coupon ? { discountMinor: 0, taxLines: [{ rateId: 1, compound: false, ratePpm: 100000 }] } : {}) }] }]]) } } : undefined;
      const send = async () => {
        expect(payloadShapeErrors(envelope.payload)).toEqual([]);
        return transport.send([envelope], context);
      };
      if (mode === 'off') {
        expect(await send()).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: { code: 'invalid_payload' } }] });
        return;
      }
      const applied = async (label: string) => {
        const outcome = await send();
        expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'applied', serverRefs: { totalMinor: envelope.payload.totalMinor } }] });
        if (outcome.kind !== 'results') throw new Error('Expected results');
        const result = outcome.results[0], orderId = result.serverRefs!.orderId;
        expect(result.warnings ?? []).not.toContainEqual(expect.objectContaining({ code: 'total_mismatch' }));
        const order = await read(`orders/${orderId}`);
        if (coupon) expect(order.coupon_lines).toMatchObject([{ code: env[coupon.env] }]);
        const line = order.line_items[0];
        console.log(`${label} order ${orderId} quantity ${line.quantity} subtotal ${line.subtotal} total ${line.total} total_tax ${line.total_tax} order total ${order.total}`);
        if (row === 'R14') {
          expect(result.warnings).toEqual([{ code: 'cashier_check_refused', cashierCheckId: 'chk_live_r14', reason: 'unsupported' }]);
          expect(JSON.stringify(order)).not.toContain('chk_live_r14');
        }
        return orderId;
      };
      if (row === 'R1') {
        const before = (await read(`products/${productId}`)).stock_quantity;
        const orderId = await applied(row);
        const after = (await read(`products/${productId}`)).stock_quantity;
        expect(before - after).toBe(1.5);
        expect(await applied('R1b')).toBe(orderId);
      } else await applied(row);
    });
  }
});
