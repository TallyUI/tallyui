// @vitest-environment node
import { createWooCommandTransport } from '@tallyui/connector-woocommerce';
import { createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';
import { expect, it, vi } from 'vitest';

function sale() {
  const builder = createOrderBuilder({ currency: 'USD', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: false, rounding: { granularity: 'woocommerce', roundAtSubtotal: false },
      getTaxRatePpm: () => { throw new Error('WooCommerce must use the rate list'); },
      getTaxRates: () => [{ id: 1, code: 'rate-1', label: 'Rate 1', rate: '10.0000', priority: 1, compound: false, shipping: true }] },
    couponContext: { configs: new Map([['ten', { discount_type: 'percent', amount: '10', limit_usage_to_x_items: null,
      product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false }]]),
      couponIds: new Map([['ten', '303']]), productCategories: new Map(), calcDiscountsSequentially: false } });
  builder.addLine({ productId: '80', name: 'Coffee', quantity: 1.5, unitPrice: { amount: 333, currency: 'USD' } });
  builder.setCoupons(['ten']);
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  let nextId = 0;
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 16, decimalQuantity: 1 },
    now: new Date('2026-12-16T10:00:00Z'), newId: () => `019965af-0000-7000-8000-${String(++nextId).padStart(12, '0')}` });
  const sent = toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 16 });
  expect(sent.version).toBe(16);
  return { order, sent };
}

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
function store({ total }: { total: string }) {
  const calls: Array<{ path: string; body?: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = String(url).slice(baseUrl.length + 1), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    if (path === 'status') return json(200, { capabilities: ['products_id_fast_path'] });
    if (path === 'site') return json(200, { wcpos_version: '2.0.7' });
    if (path === 'push/orders') return json(201, { document: { id: 115, number: '115', total }, currentRevision: 'r1' });
    if (path.endsWith('/payments') && body?.revision === 'r1') {
      return json(200, { payment: { id: body.payment.id, status: 'captured' }, revision: 'r2' });
    }
    throw new Error(`Unexpected store request: ${path}`);
  });
  const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({ 'X-WCPOS': '1' }), acceptsPaymentsList: true });
  return { calls, transport };
}

it('I1 applies the fractional coupon sale when the store echoes the till total', async () => {
  const { order, sent } = sale();
  const { calls, transport } = store({ total: '4.95' });
  const result = await transport.send([sent]);
  expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
  const totalMinor = result.kind === 'results' && result.results[0].serverRefs?.totalMinor;
  expect(totalMinor).toBe(495);
  expect(totalMinor).toBe(sent.payload.totalMinor);
  const payload = calls.find(call => call.path === 'push/orders')?.body.payload;
  expect(payload.line_items[0]).toMatchObject({ quantity: 1.5, subtotal: '5.00', total: '5.00' });
  expect(payload.coupon_lines).toEqual([{ code: 'ten' }]);
  expect(order.display!.coupons).toEqual([{ code: 'ten', amountMinor: 50 }]);
});

it('I2 rejects a different store total before posting a payment', async () => {
  const { sent } = sale();
  const { calls, transport } = store({ total: '5.00' });
  expect(await transport.send([sent])).toMatchObject({ kind: 'results', results: [{ status: 'rejected',
    error: { data: { storeCode: 'total_mismatch', tillMinor: 495, serverMinor: 500 } } }] });
  expect(calls.some(call => call.path.endsWith('/payments'))).toBe(false);
});
