import { describe, expect, it, vi } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { createWooCommandTransport } from '../index';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const uuid = (suffix: number) => `019965af-0000-7000-8000-00000000000${suffix}`;
function order(quantity = 2, unitPriceMinor = 333, subtotalMinor = 666, taxMinor = 67, discountMinor?: number): OrderCreateEnvelope {
  const totalMinor = subtotalMinor + taxMinor;
  const createdAt = '2026-10-06T10:00:00.000Z';
  return { id: uuid(1), type: 'order.create', version: 16, createdAt, deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt, currency: 'EUR', pricesIncludeTax: false, subtotalMinor, taxMinor, totalMinor, discountMinor,
      payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: totalMinor }],
      lines: [{ clientLineId: uuid(4), variantId: '80', quantity, unitPriceMinor, discountMinor }] } };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
function store({ version = '2.0.7', ledgerPayments = undefined as boolean | undefined, total = '7.33',
  queue = {} as Record<string, Response[]> } = {}) {
  let revision = 1;
  const calls: Array<{ path: string; body?: ReturnType<typeof JSON.parse> }> = [];
  const recorded: Array<{ id: string; revision: string }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = String(url).slice(baseUrl.length + 1), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    const queued = queue[path]?.shift();
    if (queued) return queued;
    if (path === 'status') return json(200, { capabilities: ['products_id_fast_path', 'order_cashier_reassignment', 'order_sale_day_correction', 'tender_correction'] });
    if (path === 'site') return json(200, { wcpos_version: version });
    if (path === 'push/orders') return json(201, { document: { id: 115, number: '115', total }, currentRevision: `r${revision}` });
    if (typeof body?.revision !== 'string' || !body.revision) return json(428, { code: 'wcpos_revision_required' });
    const replayed = path.endsWith('/payments') ? recorded.find(({ id }) => id === body.payment?.id) : undefined;
    if (replayed) return json(200, { payment: { id: replayed.id, status: 'captured' }, revision: replayed.revision });
    if (body.revision !== `r${revision}`) return json(409, { code: 'wcpos_revision_stale', data: { status: 409, currentRevision: `r${revision}` } });
    revision += 1;
    if (path.endsWith('/payments')) recorded.push({ id: body.payment?.id, revision: `r${revision}` });
    return json(200, { payment: { id: body.payment?.id, status: 'captured' }, revision: `r${revision}` });
  });
  const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({ 'X-WCPOS': '1' }), acceptsPaymentsList: true,
    ...(ledgerPayments === undefined ? {} : { ledgerPayments }) });
  return { calls, transport };
}
const warning = { code: 'cashier_check_refused', cashierCheckId: 'chk_1', reason: 'unsupported' };

describe('Woo order.create 16', () => {
  it.each([
    ['T1 R1', 1.5, 333, 500, 50, undefined, '5.00', '5.50'],
    ['T1 R1f', 2.5, 333, 833, 83, undefined, '8.33', '9.16'],
    ['T1 R1f', 1.5, 3, 5, 1, undefined, '0.05', '0.06'],
    ['T2 R3', 1.5, 333, 450, 45, 50, '4.50', '4.95'],
    ['T2 R4', 1.5, 333, 400, 40, 100, '4.00', '4.40'],
    ['T4 R11', 2, 333, 666, 67, undefined, '6.66', '7.33'],
  ] as const)('%s: %s × %s sends an exact line', async (_row, quantity, price, subtotal, tax, discount, wire, total) => {
    const { transport, calls } = store({ total });
    const envelope = order(quantity, price, subtotal, tax, discount);
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0]).toEqual({ product_id: 80, quantity, subtotal: wire, total: wire });
  });

  it('T3: the inclusive line sends its stored six-place net', async () => {
    const { calls, transport } = store({ total: '5.00' });
    const envelope = order(1.5, 333, 455, 45);
    envelope.payload.pricesIncludeTax = true;
    const local = { lines: [{ id: uuid(4), netMicros: '454545500' }] };
    expect(await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } })).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0]).toEqual({ product_id: 80, quantity: 1.5, subtotal: '4.545455', total: '4.545455' });
  });

  it.each([
    [1.0000001, 333, 'has a quantity off the 0.000001 grid.'],
    [0.1 + 0.2, 333, 'has a quantity off the 0.000001 grid.'],
    [2, 3.5, 'has an amount out of range.'],
  ] as const)('T5: rejects %s × %s before the push', async (quantity, price, message) => {
    const { calls, transport } = store();
    expect(await transport.send([order(quantity, price)])).toMatchObject({ kind: 'results', results: [{ status: 'rejected',
      error: { code: 'invalid_payload', message: `Line ${uuid(4)} ${message}` } }] });
    expect(calls.some(call => call.path === 'push/orders')).toBe(false);
  });

  it.each([
    ['W1', 1.5, 500, 45, undefined, undefined, '5.45', '5.00', '{"price":"3.33","regular_price":"3.33"}'],
    ['W3', 0.7, 233, 23, undefined, 333, '2.56', '2.33', '{"price":"3.33","regular_price":"3.33"}'],
    ['W4', 2, 665, 67, 1, undefined, '7.32', '6.65', '{"price":"3.325000","regular_price":"3.325000"}'],
    ['W5', 1.5, 450, 45, 50, undefined, '4.95', '4.50', '{"price":"2.996667","regular_price":"2.996667"}'],
  ] as const)('%s: pushes the exact unit price with a coupon', async (_row, quantity, subtotal, tax, discount, regular, total, wire, meta) => {
    const { calls, transport } = store({ total });
    const envelope = order(quantity, 333, subtotal, tax, discount);
    if (regular !== undefined) envelope.payload.lines[0].regularUnitPriceMinor = regular;
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const payload = calls.find(call => call.path === 'push/orders')?.body.payload;
    expect(payload.line_items[0]).toEqual({ product_id: 80, quantity, subtotal: wire, total: wire,
      meta_data: [{ key: '_woocommerce_pos_data', value: meta }] });
    expect(payload.coupon_lines).toEqual([{ code: 'ten' }]);
  });

  it('W2: pushes the pre-coupon net of the rounded inclusive line gross', async () => {
    const { calls, transport } = store({ total: '5.00' });
    const envelope = order(1.5, 333, 455, 45);
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    const local = { lines: [{ id: uuid(4), netMicros: '454545500', discountMinor: 0, taxLines: [{ rateId: 1, compound: false, ratePpm: 100000 }] }] };
    expect(await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } })).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0]).toEqual({ product_id: 80, quantity: 1.5, subtotal: '4.545455', total: '4.545455',
      meta_data: [{ key: '_woocommerce_pos_data', value: '{"price":"3.33","regular_price":"3.33"}' }] });
  });

  it.each([
    ['W6', undefined, '{"price":"0.00","regular_price":"0.00"}'],
    ['W7', 333, '{"price":"0.00","regular_price":"3.33"}'],
  ] as const)('%s: a fully discounted part quantity posts a zero price with a coupon', async (_row, regular, meta) => {
    const { calls, transport } = store({ total: '0.00' });
    const envelope = order(1.5, 333, 0, 0, 500);
    if (regular !== undefined) envelope.payload.lines[0].regularUnitPriceMinor = regular;
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0]).toEqual({ product_id: 80, quantity: 1.5, subtotal: '0.00', total: '0.00',
      meta_data: [{ key: '_woocommerce_pos_data', value: meta }] });
  });

  it('W8: a fully discounted inclusive part quantity posts a zero price with a coupon', async () => {
    const { calls, transport } = store({ total: '0.00' });
    const envelope = order(1.5, 333, 0, 0, 500);
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    const local = { lines: [{ id: uuid(4), netMicros: '0', discountMinor: 500, taxLines: [{ rateId: 1, compound: false, ratePpm: 100000 }] }] };
    expect(await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } })).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const line = calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0];
    expect(line).toMatchObject({ subtotal: '0.000000', total: '0.000000' });
    const meta = line.meta_data[0];
    expect(meta.key).toBe('_woocommerce_pos_data');
    expect(meta.value).toBe('{"price":"0.00","regular_price":"0.00"}');
  });

  it('W9: an inclusive coupon line with a non-integer minor price is rejected before push', async () => {
    const { calls, transport } = store();
    const envelope = order(2, 3.5);
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    const local = { lines: [{ id: uuid(4), netMicros: '700000000', discountMinor: 0, taxLines: [{ rateId: 1, compound: false, ratePpm: 100000 }] }] };
    expect(await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } })).toMatchObject({ kind: 'results', results: [{ status: 'rejected',
      error: { code: 'invalid_payload', message: `Line ${uuid(4)} has an amount out of range.` } }] });
    expect(calls.some(call => call.path === 'push/orders')).toBe(false);
  });

  it.each([
    ['W10', 1, -300, 700, '7.00', '{"price":"-3.00","regular_price":"-3.00"}'],
    ['W11', 1.5, -333, 500, '5.00', '{"price":"-3.33","regular_price":"-3.33"}'],
  ] as const)('%s: preserves the price of an exclusive return in a mixed coupon sale', async (_row, quantity, unitPriceMinor, net, total, meta) => {
    const { calls, transport } = store({ total });
    const envelope = order(1, 1000, net, 0);
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    envelope.payload.lines.push({ clientLineId: uuid(6), variantId: '81', quantity, unitPriceMinor });
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const lines = calls.find(call => call.path === 'push/orders')?.body.payload.line_items;
    expect(lines[0].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: '{"price":"10.00","regular_price":"10.00"}' });
    expect(lines[1].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: meta });
  });

  it('W12: rejects an exclusive coupon line discounted past its gross before push', async () => {
    const { calls, transport } = store();
    const envelope = order(1, 100, 100, 0, 150);
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'rejected',
      error: { code: 'invalid_payload', message: `Line ${uuid(4)} has a discount above its price.` } }] });
    expect(calls.some(call => call.path === 'push/orders')).toBe(false);
  });

  it('W13: rounds an inclusive return price below one in magnitude with a leading minus sign', async () => {
    const { calls, transport } = store({ total: '10.00' });
    const envelope = order(1, 1000, 1000, 0);
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    envelope.payload.lines.push({ clientLineId: uuid(6), variantId: '81', quantity: 0.7, unitPriceMinor: -333, taxInclusive: true });
    const local = { lines: [{ id: uuid(6), netMicros: '0', discountMinor: -233, taxLines: [{ rateId: 1, compound: false, ratePpm: 100000 }] }] };
    expect(await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } })).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const lines = calls.find(call => call.path === 'push/orders')?.body.payload.line_items;
    expect(lines[0].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: '{"price":"10.00","regular_price":"10.00"}' });
    expect(lines[1]).toMatchObject({ subtotal: '0.000000', total: '0.000000' });
    expect(lines[1].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: '{"price":"-0.001429","regular_price":"-0.001429"}' });
  });

  it('W14: posts an exclusive discounted return price with a single leading minus sign', async () => {
    const { calls, transport } = store({ total: '10.00' });
    const envelope = order(1, 2000, 1000, 0);
    envelope.payload.coupons = [{ code: 'ten', couponId: '303', discountMinor: 50, discountTaxMinor: 5 }];
    envelope.payload.lines.push({ clientLineId: uuid(6), variantId: '81', quantity: 3, unitPriceMinor: -333, discountMinor: 1 });
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const lines = calls.find(call => call.path === 'push/orders')?.body.payload.line_items;
    expect(lines[0].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: '{"price":"20.00","regular_price":"20.00"}' });
    expect(lines[1].meta_data[0]).toEqual({ key: '_woocommerce_pos_data', value: '{"price":"-3.333333","regular_price":"-3.333333"}' });
  });

  it.each(['chk_1', undefined])('T7: a sale with check id %s is applied without sending it', async (cashierCheckId) => {
    const { calls, transport } = store();
    const envelope = order();
    envelope.version = 15;
    if (cashierCheckId !== undefined) envelope.payload.cashierCheckId = cashierCheckId;
    expect(await transport.send([envelope])).toStrictEqual({ kind: 'results', results: [{ id: envelope.id, status: 'applied',
      serverRefs: { orderId: '115', displayId: '115', totalMinor: 733 }, ...(cashierCheckId === undefined ? {} : { warnings: [warning] }) }] });
    expect(JSON.stringify(calls.find(call => call.path === 'push/orders')?.body)).not.toContain('chk_1');
  });

  it('T8: a pre-ledger total mismatch precedes the cashier check warning', async () => {
    const { transport } = store({ version: '1.10.20', ledgerPayments: false, total: '7.34' });
    const envelope = order();
    envelope.version = 15;
    envelope.payload.cashierCheckId = 'chk_1';
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied',
      warnings: [{ code: 'total_mismatch', expectedMinor: 733, serverMinor: 734 }, warning] }] });
  });

  it('T9: both 200 replays carry the warning and push identical bodies', async () => {
    const document = { document: { id: 115, number: '115', total: '7.33' }, currentRevision: 'r1' };
    const { calls, transport } = store({ queue: { 'push/orders': [json(200, document), json(200, document)] } });
    const envelope = order();
    envelope.version = 15;
    envelope.payload.cashierCheckId = 'chk_1';
    for (let send = 0; send < 2; send++) {
      expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied', warnings: [warning] }] });
    }
    const pushes = calls.filter(call => call.path === 'push/orders');
    expect(pushes).toHaveLength(2);
    expect(pushes[1].body).toStrictEqual(pushes[0].body);
  });

  it('T10: a part-quantity custom line carries its virtual and downloadable facts at 16 (ADR-091)', async () => {
    const { calls, transport } = store({ total: '7.50' });
    const createdAt = '2026-10-06T10:00:00.000Z';
    const envelope: OrderCreateEnvelope = { id: uuid(1), type: 'order.create', version: 16, createdAt, deviceId: uuid(2), attempt: 1,
      payload: { clientOrderId: uuid(3), createdAt, currency: 'EUR', pricesIncludeTax: false, subtotalMinor: 750, taxMinor: 0, totalMinor: 750,
        payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 750 }],
        lines: [{ clientLineId: uuid(4), quantity: 1.5, unitPriceMinor: 500,
          custom: { name: 'Gift card', taxStatus: 'taxable', virtual: true, downloadable: true } }] } };
    expect(await transport.send([envelope])).toStrictEqual({ kind: 'results', results: [{ id: envelope.id, status: 'applied',
      serverRefs: { orderId: '115', displayId: '115', totalMinor: 750 } }] });
    const line = calls.find(call => call.path === 'push/orders')?.body.payload.line_items[0];
    expect(line).toMatchObject({ quantity: 1.5, subtotal: '7.50', total: '7.50' });
    expect(line.meta_data[0].key).toBe('_woocommerce_pos_data');
    expect(line.meta_data[0].value).toBe('{"price":"5.00","regular_price":"5.00","tax_status":"taxable","virtual":true,"downloadable":true}');
  });
});
