// @vitest-environment node
// #3664: a payment taken in session S1 on a sale finished elsewhere. What a Medusa and a Vendure store is told, read from
// what each connector's transport hands to `fetch`. The store's own figures are counted in the plugins, outside this repo.
import { describe, expect, it, vi } from 'vitest';
import { createVendureOrderTransport } from '@tallyui/connector-vendure';
import { createHttpCommandTransport, createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';
import type { PosOrder } from '@tallyui/pos';
import { markOtherSession } from '@tallyui/pos/pos-order/other-session';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';

const s1 = uuidv7(), s2 = uuidv7();

/** 4.00: 1.00 taken in S1, 3.00 where the sale was finished (S2, or no session at all). */
function sale(finishedIn: string | undefined): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: '80', name: 'Item', unitPrice: { amount: 400, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 100 });
  builder.addPayment({ method: 'cash', amountMinor: 300 });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities: { orderCreate: 17 } });
  const [first, second] = order.payments;
  const rest = finishedIn === undefined ? {} : { sessionId: finishedIn };
  return markOtherSession({ ...order, ...rest, payments: [{ ...first!, sessionId: s1 }, { ...second!, ...rest }] });
}

type Sent = { sessionId?: string; payments: { clientPaymentId: string; sessionId?: string }[] };
async function sentTo(store: 'Medusa' | 'Vendure', order: PosOrder, maxVersion: number) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ results: [] }));
  // Medusa's transport is the shared one as it is. At precision 3 Vendure's connector builds its own payload.
  const http = createHttpCommandTransport({ baseUrl: 'https://store.test', fetch, getHeaders: () => ({}) });
  const transport = store === 'Medusa' ? http : createVendureOrderTransport(http, { precision: 3 });
  await transport.send([toOrderCreateEnvelope(order, 'device', 1, { maxVersion })]);
  expect(fetch).toHaveBeenCalledTimes(1);
  const body = String(fetch.mock.calls[0]![1]!.body);
  return { body, payload: (JSON.parse(body) as { commands: { payload: Sent }[] }).commands[0]!.payload };
}

describe.each(['Medusa', 'Vendure'] as const)('%s', (store) => {
  it.each([['PSW1', 'in S2', s2], ['PSW2', 'with no session', undefined]] as const)(
    '%s a sale finished %s names S1 on the payment taken in S1, and the mark stays on the till', async (_id, _where, finishedIn) => {
      const order = sale(finishedIn);
      expect(order.otherSessionTakenAt).toEqual(expect.any(String));
      const { body, payload } = await sentTo(store, order, 17);
      expect(payload.sessionId).toBe(finishedIn);
      expect(payload.payments.map(({ clientPaymentId, sessionId }) => [clientPaymentId, sessionId])).toEqual([[order.payments[0]!.id, s1], [order.payments[1]!.id, undefined]]);
      expect(body).not.toContain('otherSessionTakenAt');
    });
  it('PSW3 a store below order.create 17 is not told of S1', async () => {
    const { body, payload } = await sentTo(store, sale(s2), 16);
    expect(payload.sessionId).toBe(s2);
    expect(body).not.toContain(s1);
  });
});
