// @vitest-environment node
// vendurepos/app#911 item 2: what order.create puts on the wire for a Vendure store whose
// moneyStrategyPrecision is not the currency's ISO decimals. Standing ruling: the wire is Vendure raw units, the connector converts.
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createVendureConnector, createVendureOrderTransport } from '@tallyui/connector-vendure';
import type { OrderCreateEnvelope, OrderUpdateEnvelope } from '@tallyui/core';
import { readFresh } from '@tallyui/core/rxdb';
import { createOrderBuilder, finalizeOrder, toOrderCreateEnvelope, toOrderUpdateEnvelope } from '@tallyui/pos';
import { createOrderOutbox } from '@tallyui/pos/outbox/order-outbox';
import { addPosOrderCollection } from '@tallyui/pos/pos-order/open';
import type { PosOrder } from '@tallyui/pos/pos-order/types';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';

const capabilities = { orderCreate: 11, taxRounding: { granularity: 'per_rate_group_items', mode: 'half_up' } } as never;

it.each([
  ['EUR', 3, 15431, 1543, 2, 15430],
  ['JPY', 2, 15400, 154, 0, 15400],
  ['EUR', 2, 1543, 1543, 2, 1543],
] as const)('%s at precision %i: raw %i', async (currency, moneyPrecision, raw, iso, exponent, storeAmount) => {
  const traits = createVendureConnector({ pricesIncludeTax: true, moneyPrecision }).traits.product;
  const [price] = traits.getPrices({ id: 'p', name: 'Item', variants: [{ id: 'v', sku: 'S', priceWithTax: raw, currencyCode: currency, enabled: true }] } as never);
  expect(price).toEqual({ amount: iso, currency, kind: 'base' });
  const builder = createOrderBuilder({ currency, taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: true } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: price });
  builder.addPayment({ method: 'external', methodId: 'card', amountMinor: iso });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities });
  const envelope = toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 11 });
  const send = vi.fn(async (_batch: OrderCreateEnvelope[]) => ({ kind: 'results', results: [] }));
  await createVendureOrderTransport({ send }, { precision: moneyPrecision }).send([envelope]);
  const [sent] = send.mock.calls[0][0];
  // The till sells at ISO resolution, and the store compares at ISO resolution (desk ruling, 15 Dec 2026).
  expect(sent.payload.lines[0].unitPriceMinor).toBe(storeAmount);
  expect(sent.payload.payments[0].amountMinor).toBe(storeAmount);
  expect(sent.payload.display).toMatchObject({ currency, exponent, totalMinor: iso });
  if (moneyPrecision === exponent) {
    expect(sent.payload).toBe(envelope.payload);
    expect(sent).toBe(envelope);
  }
});

it('rejects an inexact sale on the till, retaining its original ISO amounts', async () => {
  const db = await createRxDatabase({ name: 'order_precision', multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const collection = await addPosOrderCollection(db);
    const inner = { send: vi.fn(async () => ({ kind: 'results' as const, results: [] })) };
    const outbox = createOrderOutbox({ collection, deviceId: 'device', transport: createVendureOrderTransport(inner, { precision: 0 }) });
    try {
      const createdAt = '2026-12-15T12:00:00.000Z';
      const order: PosOrder = { id: uuidv7(), commandId: uuidv7(), createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false,
        lines: [{ id: uuidv7(), productId: 'product', name: 'Item', sku: 'sku', quantity: 1, unitPriceMinor: 1500, discountMinor: 0,
          netMinor: 1500, taxLines: [{ ratePpm: 190000, taxMicros: '285000000' }] }],
        payments: [{ id: uuidv7(), method: 'cash', amountMinor: 1785 }], customer: null,
        subtotalMinor: 1500, discountMinor: 0, taxMinor: 285, totalMinor: 1785, syncStatus: 'pending',
        taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
      await collection.insert(order);
      await outbox.flush();
      expect(inner.send).not.toHaveBeenCalled();
      const [stored] = await readFresh(collection, { selector: { id: order.id } });
      expect(stored).toMatchObject({ syncStatus: 'rejected', error: { code: 'store_precision' },
        subtotalMinor: 1500, discountMinor: 0, taxMinor: 285, totalMinor: 1785 });
      expect(stored.lines).toStrictEqual(order.lines);
      expect(stored.payments).toStrictEqual(order.payments);
    } finally { outbox.stop(); }
  } finally { await db.remove(); }
});

it('sends a reopened EUR sale in precision-3 store units and keeps its ISO display', async () => {
  const traits = createVendureConnector({ pricesIncludeTax: true, moneyPrecision: 3 }).traits.product;
  const [price] = traits.getPrices({ id: 'p', name: 'Item', variants: [{ id: 'v', sku: 'S', priceWithTax: 15431, currencyCode: 'EUR', enabled: true }] } as never);
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: true } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: price });
  builder.addPayment({ method: 'external', methodId: 'card', amountMinor: 1543 });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities });
  const envelope = toOrderUpdateEnvelope({ ...order, storeOrderId: 'store', baseRevision: 'r1' }, 'device', 1, { maxVersion: 11 });
  const send = vi.fn(async (_batch: OrderUpdateEnvelope[]) => ({ kind: 'results', results: [] }));
  await createVendureOrderTransport({ send }, { precision: 3 }).send([envelope]);
  const [sent] = send.mock.calls[0][0];
  expect(sent.payload.lines[0].unitPriceMinor).toBe(15430);
  expect(sent.payload.payments[0].amountMinor).toBe(15430);
  expect(sent.payload.orderId).toBe('store');
  expect(sent.payload.display).toMatchObject({ exponent: 2, totalMinor: 1543 });
});
