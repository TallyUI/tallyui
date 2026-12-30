// @vitest-environment node
// ADR-110: the mark of a price the cashier typed (`typedPrice` on the stored order's line) stays on the till. Every request body each
// connector's transport hands to `fetch` for the order.create is, byte for byte, the one of the same order with the mark taken off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVendureOrderTransport } from '@tallyui/connector-vendure';
import { createWooCommandTransport } from '@tallyui/connector-woocommerce';
import { createHttpCommandTransport, createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';
import type { PosOrder } from '@tallyui/pos';

function sale(): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '80', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' }, typedPrice: true });
  builder.addPayment({ method: 'cash', amountMinor: 1000 });
  return finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities: { orderCreate: 11 } });
}
const envelopeOf = (order: PosOrder) => toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 11 });
const http = (fetch: typeof globalThis.fetch) => createHttpCommandTransport({ baseUrl: 'https://store.test', fetch, getHeaders: () => ({}) });
const wooUrl = 'https://store.test/wp-json/wcpos/v2';

const sendTo: Record<string, (order: PosOrder, fetch: typeof globalThis.fetch) => Promise<unknown>> = {
  Medusa: (order, fetch) => http(fetch).send([envelopeOf(order)]),
  // Precision 3 makes the connector build its own payload; at 2 it passes the command on unchanged.
  Vendure: (order, fetch) => createVendureOrderTransport(http(fetch), { precision: 3 }).send([envelopeOf(order)]),
  WooCommerce: (order, fetch) => {
    const envelope = envelopeOf(order), transport = createWooCommandTransport({ baseUrl: wooUrl, fetch, getHeaders: () => ({}), ledgerPayments: true });
    return transport.send([envelope], { local: { orders: new Map([[envelope.id, order]]) } });
  },
};
const wooAnswers: Record<string, unknown> = {
  stores: [{ currency: 'EUR', prices_include_tax: 'no' }], site: { wcpos_version: '2.0.12' },
  status: { capabilities: ['order_create_v5', 'order_payments_list'] },
};

describe('the mark of a typed price is never sent', () => {
  // One clock for both sends, so a time in a body cannot differ.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T10:00:00.000Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(Object.keys(sendTo))('TP29 %s: order.create', async (store) => {
    const marked = sale();
    expect(marked.lines[0]!.typedPrice).toBe(true);
    const bare: PosOrder = { ...marked, lines: marked.lines.map(({ typedPrice: _mark, ...line }) => line) };
    const [sent, expected] = await Promise.all([marked, bare].map(async (order) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
        if (store !== 'WooCommerce') return Response.json({ results: [] });
        const answer = wooAnswers[String(url).slice(wooUrl.length + 1)];
        return answer ? Response.json(answer) : Response.json({ document: { id: 115, number: '115', total: '10.00' }, currentRevision: 'r1' }, { status: 201 });
      });
      await sendTo[store]!(order, fetch);
      return fetch.mock.calls.map(([url, init]) => `${String(url)} ${String(init?.body ?? '')}`).join('\n');
    }));
    expect(sent).toContain(marked.payments[0]!.id);
    expect(sent).not.toContain('typedPrice');
    expect(sent).toBe(expected);
  });
});
