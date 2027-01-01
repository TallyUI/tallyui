// @vitest-environment node
// #3527: the till's own mark of a payment taken with no register session known (`noSessionRegisterId` on the payment,
// `noSessionTakenAt` on the order) stays on the till, and so does every session it was sold in (`soldInSessionIds`, PW72)
// and the mark of a payment of another session (`otherSessionTakenAt`, #3664). Read from what each connector's transport hands to `fetch`.
import { describe, expect, it, vi } from 'vitest';
import { createVendureOrderTransport } from '@tallyui/connector-vendure';
import { createWooCommandTransport } from '@tallyui/connector-woocommerce';
import { createHttpCommandTransport, createOrderBuilder, finalizeOrder, toOrderCreateEnvelope, toOrderUpdateEnvelope } from '@tallyui/pos';
import type { PosOrder } from '@tallyui/pos';

const register = 'register-with-no-session', takenAt = '2026-12-29T01:02:03.000Z', soldIn = 'session-that-first-sold-it', otherTakenAt = '2026-12-28T04:05:06.000Z';

function sale(): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '80', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1000 });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities: { orderCreate: 11 } });
  return { ...order, noSessionTakenAt: takenAt, otherSessionTakenAt: otherTakenAt, payments: order.payments.map((payment) => ({ ...payment, noSessionRegisterId: register, sentWithoutSession: true, soldInSessionIds: [soldIn] })) };
}
const createOf = (order: PosOrder) => toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 11 });
const updateOf = (order: PosOrder) => toOrderUpdateEnvelope({ ...order, storeOrderId: 'store', baseRevision: 'r1' }, 'device', 1, { maxVersion: 11 });

/** Every request body as sent, joined. The payment's own id proves the payment itself was in it. */
const sentBy = (fetch: { mock: { calls: Parameters<typeof globalThis.fetch>[] } }) => fetch.mock.calls.map(([, init]) => String(init?.body ?? '')).join('\n');
function expectNoMark(sent: string, order: PosOrder) {
  expect(sent).toContain(order.payments[0]!.id);
  for (const text of ['noSessionRegisterId', 'noSessionTakenAt', 'soldInSessionIds', 'otherSessionTakenAt', register, takenAt, soldIn, otherTakenAt]) expect(sent).not.toContain(text);
}

describe('the mark of a payment taken with no session known is never sent', () => {
  // Medusa's transport is the shared one as it is; Vendure's changes the amounts of the same command first.
  const http = () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ results: [] }));
    return { fetch, transport: createHttpCommandTransport({ baseUrl: 'https://store.test', fetch, getHeaders: () => ({}) }) };
  };
  it.each([['NM1 order.create', createOf], ['NM2 order.update', updateOf]] as const)('Medusa: %s', async (_name, envelopeOf) => {
    const order = sale(), { fetch, transport } = http();
    await transport.send([envelopeOf(order)]);
    expectNoMark(sentBy(fetch), order);
  });
  it.each([['NM3 order.create', createOf], ['NM4 order.update', updateOf]] as const)('Vendure: %s', async (_name, envelopeOf) => {
    const order = sale(), { fetch, transport } = http();
    // Precision 3 makes the connector build its own payload; at 2 it passes the command on unchanged.
    await createVendureOrderTransport(transport, { precision: 3 }).send([envelopeOf(order)]);
    expectNoMark(sentBy(fetch), order);
  });
  it('WooCommerce: NM5 the order, with the stored order at hand, and its payment', async () => {
    const order = sale(), baseUrl = 'https://store.test/wp-json/wcpos/v2', envelope = createOf(order);
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const route = String(url).slice(baseUrl.length + 1);
      if (route === 'stores') return Response.json([{ currency: 'EUR', prices_include_tax: 'no' }]);
      if (route === 'status') return Response.json({ capabilities: ['order_create_v5', 'order_payments_list'] });
      if (route === 'site') return Response.json({ wcpos_version: '2.0.12' });
      return Response.json({ document: { id: 115, number: '115', total: '10.00' }, currentRevision: 'r1' }, { status: 201 });
    });
    const transport = createWooCommandTransport({ baseUrl, fetch, getHeaders: () => ({}), ledgerPayments: true });
    await transport.send([envelope], { local: { orders: new Map([[envelope.id, order]]) } });
    expectNoMark(sentBy(fetch), order);
  });
});
