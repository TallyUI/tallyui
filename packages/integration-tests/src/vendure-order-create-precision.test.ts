// @vitest-environment node
// DIAGNOSIS ONLY (vendurepos/app#911 item 2), never committed: what order.create puts on the wire for a Vendure store whose
// moneyStrategyPrecision is not the currency's ISO decimals. Standing ruling: the wire is Vendure raw units, the connector converts.
import { expect, it } from 'vitest';
import { createVendureConnector } from '@tallyui/connector-vendure';
import { createOrderBuilder, finalizeOrder, toOrderCreateEnvelope } from '@tallyui/pos';

const capabilities = { orderCreate: 11, taxRounding: { granularity: 'per_rate_group_items', mode: 'half_up' } } as never;

it.each([
  ['EUR', 3, 15431, 1543, 2],
  ['JPY', 2, 15400, 154, 0],
] as const)('%s at precision %i: raw %i', (currency, moneyPrecision, raw, iso, exponent) => {
  const traits = createVendureConnector({ pricesIncludeTax: true, moneyPrecision }).traits.product;
  const [price] = traits.getPrices({ id: 'p', name: 'Item', variants: [{ id: 'v', sku: 'S', priceWithTax: raw, currencyCode: currency, enabled: true }] } as never);
  expect(price).toEqual({ amount: iso, currency, kind: 'base' });
  const builder = createOrderBuilder({ currency, taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: true } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: price });
  builder.addPayment({ method: 'external', methodId: 'card', amountMinor: iso });
  const order = finalizeOrder(builder.getSnapshot(), { registerId: 'r', cashierRef: 'c', capabilities });
  const { payload } = toOrderCreateEnvelope(order, 'device', 1, { maxVersion: 11 });
  // What goes out today, for the record.
  console.log(currency, JSON.stringify({ line: payload.lines[0].unitPriceMinor, pay: payload.payments[0].amountMinor,
    total: (payload as any).totalMinor, display: payload.display && { exponent: payload.display.exponent, total: payload.display.totalMinor } }));
  // Display block: ISO minor units at the ISO exponent (fiscal-figures.ts:126 requires exponent == ISO decimals).
  expect(payload.display).toMatchObject({ currency, exponent, totalMinor: iso });
  // Amounts: the wire is Vendure raw units, so these must be the raw figure.
  expect(payload.lines[0].unitPriceMinor).toBe(raw);
  expect(payload.payments[0].amountMinor).toBe(raw);
});
