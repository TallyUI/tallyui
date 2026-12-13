import { expect, it } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { createMedusaConnector } from '@tallyui/connector-medusa';
import { createOrderBuilder, createTaxContext, taxProviderProps } from '@tallyui/pos';
import fixture from '../../../connectors/medusa/src/store-settings.fixture.json';

it.each([
  ['I1: exclusive prices', false],
  ['I2: inclusive prices', true],
] as const)('%s: order lines carry the override for a book and the default for a mug', async (_name, pricesIncludeTax) => {
  const context: SyncContext = {
    connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {},
    fetch: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/admin/stores') return Response.json(fixture.stores);
      if (url.pathname === '/admin/regions') return Response.json(fixture.regions);
      if (url.pathname === '/admin/price-preferences') return Response.json(fixture.pricePreferences);
      if (url.pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
      if (url.pathname === '/admin/tax-regions') return Response.json({ tax_regions: [{ country_code: 'de', province_code: null, tax_rates: [
        { id: 'txr_de', rate: 19, is_default: true },
        { id: 'txr_b', rate: 7, rules: [{ reference: 'product', reference_id: 'prod_book' }] },
      ] }] });
      throw new Error(`Unexpected request: ${url}`);
    },
  };
  const connector = createMedusaConnector();
  const settings = await connector.storeSettings!(context, { country: 'de' });
  const taxContext = createTaxContext(taxProviderProps({ ...settings, pricesIncludeTax }));
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const prices = [{ currency_code: 'eur', amount: 10 }];
  builder.addProduct({ id: 'prod_book', title: 'Book', variants: [{ id: 'var_book', prices }] }, connector.traits.product);
  builder.addProduct({ id: 'prod_mug', title: 'Mug', variants: [{ id: 'var_mug', prices }] }, connector.traits.product);
  expect(builder.getSnapshot().lineItems.map((line) => [line.productId, line.taxLines[0].ratePpm])).toEqual([
    ['prod_book', 70000], ['prod_mug', 190000],
  ]);
});
