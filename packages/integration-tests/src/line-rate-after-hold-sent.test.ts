// @vitest-environment node
// #3669: a sale parked at 10 %, its payment voided at 30 %, then paid at the new total. What a Medusa and a Vendure store is
// sent, read from what each connector's transport hands to `fetch`. A line names no rate on the wire: the store taxes it itself.
import { describe, expect, it, vi } from 'vitest';
import { createVendureOrderTransport } from '@tallyui/connector-vendure';
import { createHttpCommandTransport, createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';
import { restoreOrderDraft } from '@tallyui/pos/order/order-drafts';

const at = (ratePpm: number) => ({ pricesIncludeTax: false, getTaxRatePpm: () => ratePpm });
type Sent = { totalMinor: number; taxMinor: number; payments: { amountMinor: number }[]; taxByRate: { ratePpm: number; netMinor: number; taxMinor: number }[] };

describe.each(['Medusa', 'Vendure'] as const)('%s', (store) => {
  it('LRS1 is sent one rate, today\'s, for the line and the shipping, and the total that was paid', async () => {
    const parked = createOrderBuilder({ currency: 'EUR', taxContext: at(100000) });
    parked.addLine({ productId: '80', name: 'Tea', unitPrice: { amount: 2000, currency: 'EUR' } });
    parked.addFee({ name: 'Fee', amountMinor: 1000, taxStatus: 'none' });
    parked.addShipping({ name: 'Post', amountMinor: 500 });
    parked.addPayment({ method: 'cash', amountMinor: 500 });
    const builder = restoreOrderDraft(parked.getSnapshot(), { currency: 'EUR', taxContext: at(300000), keepTaxRates: true });
    expect(builder.getSnapshot().totalMinor).toBe(3750);
    const voided = builder.getSnapshot().payments[0]!.id;
    builder.setPaymentStatus(voided, 'voided');
    builder.removePayment(voided); // As the till does before it takes the next payment: a finished sale holds no voided one.
    builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
    const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities: { orderCreate: 17 } });

    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ results: [] }));
    const http = createHttpCommandTransport({ baseUrl: 'https://store.test', fetch, getHeaders: () => ({}) });
    const transport = store === 'Medusa' ? http : createVendureOrderTransport(http, { precision: 3 });
    await transport.send([toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 17 })]);
    const { payload } = (JSON.parse(String(fetch.mock.calls[0]![1]!.body)) as { commands: { payload: Sent }[] }).commands[0]!;
    const unit = store === 'Medusa' ? 1 : 10; // This Vendure keeps three decimals, so 42.50 is 42500 there.
    expect(payload).toMatchObject({ totalMinor: 4250 * unit, taxMinor: 750 * unit, payments: [{ amountMinor: 4250 * unit }] });
    expect(payload.taxByRate.filter(({ taxMinor }) => taxMinor)).toMatchObject([{ ratePpm: 300000, netMinor: 2500 * unit, taxMinor: 750 * unit }]);
  });
});
