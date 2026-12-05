// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createWooCommandTransport } from '@tallyui/connector-woocommerce';
import { fiscalFiguresErrors, payloadBoundErrors, payloadShapeErrors, precheckCommand } from '@tallyui/core/server';
import { createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
function store(capabilities: string[]) {
  const routes: string[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async url => {
    const route = String(url).slice(baseUrl.length + 1);
    routes.push(route);
    switch (route) {
      case 'stores': return Response.json([{ currency: 'EUR', prices_include_tax: 'no' }]);
      case 'status': return Response.json({ capabilities });
      case 'site': return Response.json({ wcpos_version: '1.10.19' });
      case 'push/orders': return Response.json({ document: { id: 115, number: '115', total: '3.00' } }, { status: 201 });
      default: throw new Error(`Unexpected request: ${url}`);
    }
  });
  const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({}), ledgerPayments: false });
  return { routes, fetch, transport };
}

describe.each([
  { row: 'B1', goods: 103, amounts: [50, 54], minor: 1, fee: '0.01', capabilities: ['order_create_v5', 'order_payments_list'] },
  { row: 'B2', goods: 101, amounts: [100], minor: -1, fee: '-0.01', capabilities: ['order_create_v5'] },
])('$row capped rounding', ({ goods, amounts, minor, fee, capabilities }) => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '80', variantId: '80', name: 'Item', unitPrice: { amount: goods, currency: 'EUR' } });
  const payments = amounts.map((amountMinor) => builder.addPayment({ method: 'cash', amountMinor }));
  builder.addCashRounding({ paymentId: payments.at(-1)!, minor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: 12, cashRounding: true } });
  const envelope = toOrderCreateEnvelope(order, 'device-1', 1, { maxVersion: 12 });

  it('K1: passes the payload shape and bounds checks', () => {
    expect(payloadShapeErrors(envelope.payload)).toEqual([]);
    expect(payloadBoundErrors(envelope.payload)).toEqual([]);
  });
  it('K2: passes the fiscal figures check', () => {
    expect(fiscalFiguresErrors(envelope.payload)).toEqual([]);
  });
  it('K3: passes the command precheck', () => {
    expect(precheckCommand(envelope, { orderCreate: Array.from({ length: 12 }, (_, index) => index + 1), register: [1], cashRounding: true })).toBeUndefined();
  });
  it('K4: pushes the capped entry as a tax-free WooCommerce rounding fee', async () => {
    const { routes, fetch, transport } = store(capabilities);
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(routes.at(-1)).toBe('push/orders');
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]!.body)).payload.fee_lines).toContainEqual({ name: 'Rounding', total: fee, tax_status: 'none', tax_class: '' });
  });
});
