// @vitest-environment node
// #1667 proof store: stock WCPOS 2.0.7, prices include tax, tax based on billing, round per line, base US:CA 90001,
// standard rates US/CA 5% and US/NY 10% with no postcode or city. The till prices the sale through its own pipeline
// (saleTaxContexts at order.create cap 8 or 14 → createOrderBuilder → finalizeOrder → toOrderCreateEnvelope); the store prices it
// on push. Each case prints one `I1667 {...}` line with both sides' figures before it asserts.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { woocommerceTax, type StoreSettings } from '@tallyui/core';
import { payloadShapeErrors } from '@tallyui/core/server';
import { createWooCommandTransport, woocommerceConnector } from '@tallyui/connector-woocommerce';
import { createOrderBuilder, finalizeOrder, saleTaxContexts, toOrderCreateEnvelope, type CustomerSummary } from '@tallyui/pos';

const rate = (id: number, state: string, percent: string): woocommerceTax.WooTaxRate => ({ id, country: 'US', state, postcode: '',
  city: '', postcodes: [], cities: [], rate: percent, name: `${state} Tax`, priority: 1, compound: false, shipping: true, order: 0,
  class: 'standard' });
// The store's table as /wcpos/v2/taxes lists it: setup.php inserts CA as id 1 and NY as id 2.
const table = [rate(1, 'CA', '5.0000'), rate(2, 'NY', '10.0000')];

// What wooStoreSettings reads from this store (connectors/woocommerce/src/store-settings.ts), plus the taxRounding
// useStoreSettings fills in from the store's capabilities (granularity woocommerce, round per line).
const settings: StoreSettings = {
  currency: 'USD',
  pricesIncludeTax: true,
  taxRoundAtSubtotal: false,
  taxBasedOn: 'billing',
  baseTaxAddress: { country: 'US', state: 'CA', city: 'Los Angeles', postcode: '90001' },
  taxRateTable: table,
  // The base's own match: CA 5%, keyed as the connector keys it.
  taxRates: { standard: [{ id: 1, code: 'US-CA-CA TAX-1', label: 'CA Tax', rate: '5.0000', priority: 1, compound: false, shipping: true }] },
  taxRatesPpm: { default: 50000 },
  taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
};

const cases = [
  { name: 'B0', billing: { city: 'Los Angeles', state: 'CA', postcode: '90001' } },
  { name: 'I1', billing: { city: 'New York', state: 'NY', postcode: '10001' } },
].flatMap(({ name, billing }) => ([{ version: 8, wireVersion: 8 }, { version: 14, wireVersion: 10 }] as const)
  .map(({ version, wireVersion }) => ({ name, billing, version, wireVersion })));

type WooLine = { subtotal: string; subtotal_tax: string; total: string; total_tax: string };
type WooTaxLine = { rate_id: number; tax_total: string; rate_code?: string };

describe.skipIf(!process.env.WOO_INCL_BASE_URL || !process.env.WOO_INCL_TOKEN_FILE || !process.env.WOO_INCL_PRODUCT_ID)(
  'live stock WooCommerce POS 2.0.7 inclusive prices taxed by address (#1667)', () => {
    it.for(cases)('$name at cap $version: the till\'s total is the store\'s', { timeout: 120000 }, async ({ name, billing, version, wireVersion }) => {
      const base = process.env.WOO_INCL_BASE_URL!, productId = process.env.WOO_INCL_PRODUCT_ID!;
      const token = (await readFile(process.env.WOO_INCL_TOKEN_FILE!, 'utf8')).trim();
      const headers = () => woocommerceConnector.auth.getHeaders({ token });
      const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });

      // The till.
      const customer: CustomerSummary = { id: '0', name: 'Probe Customer',
        billing: { firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', country: 'US', ...billing } };
      const { taxContext, location } = saleTaxContexts(settings, { orderCreateVersion: version })(customer);
      const builder = createOrderBuilder({ currency: 'USD', taxContext });
      builder.addLine({ productId, name: 'Incl P', quantity: 1, unitPrice: { amount: 1000, currency: 'USD' } });
      builder.setCustomer(customer);
      builder.addPayment({ method: 'cash', methodId: 'pos_cash', amountMinor: builder.getSnapshot().totalMinor });
      const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: version }, taxLocation: location });
      const envelope = toOrderCreateEnvelope(order, `till-1667-${name}-${version}`, 1, { maxVersion: version });
      const till = { subtotalMinor: order.subtotalMinor, taxMinor: order.taxMinor, totalMinor: order.totalMinor,
        lines: order.lines.map(({ netMinor, netMicros, taxLines }) => ({ netMinor, netMicros, taxLines })),
        location: location.location, addressUsed: location.addressUsed };
      expect(payloadShapeErrors(envelope.payload)).toStrictEqual([]);
      expect([envelope.version, envelope.payload.taxAddress, envelope.payload.pricesIncludeTax]).toStrictEqual([wireVersion, 'billing', true]);

      // The store.
      // As the outbox sends it (packages/pos/src/outbox/order-outbox.ts): an inclusive line's net comes from the stored order.
      const result = await transport.send([envelope], { local: { orders: new Map([[envelope.id, order]]) } });
      const push = result.kind === 'results' ? result.results[0] : undefined;
      let store: Record<string, unknown> | undefined;
      if (push?.status === 'applied' && push.serverRefs?.orderId) {
        const response = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/orders/${push.serverRefs.orderId}`, { headers: await headers() });
        const read = await response.json();
        const line = read.line_items?.[0] as WooLine | undefined;
        store = { http: response.status, id: read.id, total: read.total, total_tax: read.total_tax,
          tax_lines: (read.tax_lines as WooTaxLine[] | undefined)?.map(({ rate_id, rate_code, tax_total }) => ({ rate_id, rate_code, tax_total })),
          line: line && { subtotal: line.subtotal, subtotal_tax: line.subtotal_tax, total: line.total, total_tax: line.total_tax } };
      }
      console.log('I1667', JSON.stringify({ case: name, version, billing, till, push: result.kind === 'results'
        ? { status: push?.status, serverRefs: push?.serverRefs, error: push?.error, warnings: push?.warnings } : result, store }));

      expect(push).toMatchObject({ status: 'applied', serverRefs: { totalMinor: till.totalMinor } });
    });
  });
