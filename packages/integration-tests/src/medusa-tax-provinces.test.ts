import { expect, it } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { createMedusaConnector } from '@tallyui/connector-medusa';
import { createOrderBuilder, createTaxContext, taxProviderProps } from '@tallyui/pos';
import fixture from '../../../connectors/medusa/src/store-settings.fixture.json';

it.each([
  ['I1: exclusive, combinable province default', false, 'prod_plain', 250000, 370000],
  ['I2: inclusive, province default outranks country rules', true, 'prod_book', 180000, 180000],
] as const)('%s', async (_name, inclusive, otherProduct, foodPpm, otherPpm) => {
  const context: SyncContext = {
    connectorId: 'medusa', baseUrl: 'https://medusa.test', headers: {},
    fetch: async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/admin/stores') return Response.json(fixture.stores);
      if (pathname === '/admin/regions') return Response.json(fixture.regions);
      if (pathname === '/admin/price-preferences') return Response.json({ price_preferences: [{ attribute: 'currency_code', value: 'eur', is_tax_inclusive: inclusive }] });
      if (pathname === '/admin/api-keys') return Response.json(fixture.apiKeys);
      if (pathname === '/admin/stock-locations/sloc_1') return Response.json({ stock_location: { address: { country_code: 'DE', province: 'DE-BY' } } });
      if (pathname === '/admin/tax-regions') return Response.json({ tax_regions: [
        { id: 'txreg_de', country_code: 'de', province_code: null, tax_rates: [
          { id: 'txr_de', rate: 19, is_default: true },
          { id: 'txr_food', rate: 7, rules: [{ reference: 'product_type', reference_id: 'ptyp_food' }] },
          { id: 'txr_cbook', rate: 5, rules: [{ reference: 'product', reference_id: 'prod_book' }] },
        ] },
        { id: 'txreg_by', country_code: 'de', province_code: 'de-by', parent_id: 'txreg_de', tax_rates: [
          { id: 'txr_by', rate: 18, is_default: true, is_combinable: !inclusive },
        ] },
      ] });
      throw new Error(`Unexpected request: ${pathname}`);
    },
  };
  const connector = createMedusaConnector({ stockLocationId: 'sloc_1' });
  const settings = await connector.storeSettings!(context, { country: 'de' });
  expect(settings.pricesIncludeTax).toBe(inclusive);
  const taxContext = createTaxContext(taxProviderProps(settings));
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  const prices = [{ currency_code: 'eur', amount: 10 }];
  builder.addProduct({ id: 'prod_food', title: 'Food', type_id: 'ptyp_food', variants: [{ id: 'var_food', prices }] }, connector.traits.product);
  builder.addProduct({ id: otherProduct, title: otherProduct, variants: [{ id: 'var_other', prices }] }, connector.traits.product);
  expect(builder.getSnapshot().lineItems.map((line) => [line.productId, line.taxLines[0].ratePpm])).toEqual([
    ['prod_food', foodPpm], [otherProduct, otherPpm],
  ]);
});
