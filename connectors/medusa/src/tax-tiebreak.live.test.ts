// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { medusaAdminUserAuth } from './index';
import type { MedusaProductDocument } from './schemas/products';
import { medusaStoreSettings } from './store-settings';
import { createTaxOverrideIndex } from './tax-overrides';

const { MEDUSA_DEV_URL: baseUrl, MEDUSA_DEV_EMAIL: email, MEDUSA_DEV_PASSWORD: password } = process.env;

describe.skipIf(!baseUrl || !email || !password)('live Medusa tax rate ties', () => {
  it('L-T1: two product rules on one product: the till takes the lowest id, as the Medusa cart does', async () => {
    const url = baseUrl!;
    const { token } = await medusaAdminUserAuth.signIn!(url, { email: email!, password: password! });
    const context = { connectorId: 'medusa', baseUrl: url, headers: medusaAdminUserAuth.getHeaders({ token }) };
    const response = await fetch(`${url}/admin/regions?limit=100&fields=id,*countries`, { headers: context.headers });
    expect(response.ok).toBe(true);
    const { regions: storeRegions }: { regions: { id: string; countries: { iso_2: string }[] }[] } = await response.json();
    const regionId = storeRegions.find((region) => region.countries.some((country) => country.iso_2.toLowerCase() === 'de'))!.id;
    const settings0 = await medusaStoreSettings(context, { region: regionId, country: 'de' });
    const { region_id, publishable_key } = settings0.pricingContext!;
    const storeHeaders = { 'x-publishable-api-key': publishable_key!, 'Content-Type': 'application/json' };

    const regions = await fetch(`${url}/admin/tax-regions?country_code=de&limit=100&fields=id,province_code`, { headers: context.headers });
    expect(regions.ok).toBe(true);
    const { tax_regions } = await regions.json();
    const { id: tax_region_id } = tax_regions.find((region: { province_code: string | null }) => region.province_code === null);
    const products = await fetch(`${url}/store/products?region_id=${region_id}&limit=1&fields=id,type_id,*variants`, { headers: storeHeaders });
    expect(products.ok).toBe(true);
    const { products: [product] } = await products.json();

    const created: string[] = [];
    try {
      for (const [name, code, rate] of [['L-T1 tie A', 'l-t1-a', 11], ['L-T1 tie B', 'l-t1-b', 13]] as const) {
        const response = await fetch(`${url}/admin/tax-rates`, {
          method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ tax_region_id, name, code, rate, rules: [{ reference: 'product', reference_id: product.id }] }),
        });
        expect(response.ok).toBe(true);
        created.push((await response.json()).tax_rate.id);
      }

      const settings = await medusaStoreSettings(context, { region: regionId, country: 'de' });
      const index = createTaxOverrideIndex();
      index.hydrate(settings);
      const key = index.getTaxClass({ id: product.id, type_id: product.type_id } as MedusaProductDocument);
      const low = [...created].sort()[0];
      expect(key).toBe(`override:${low}`);
      const ppm = settings.taxRatesPpm[key!]!;

      const cart = await fetch(`${url}/store/carts`, {
        method: 'POST', headers: storeHeaders,
        body: JSON.stringify({ region_id, shipping_address: { country_code: 'de' }, items: [{ variant_id: product.variants[0].id, quantity: 1 }] }),
      });
      expect(cart.ok).toBe(true);
      const { cart: { id } } = await cart.json();
      const lines = await fetch(`${url}/store/carts/${id}?fields=id,item_tax_total,*items,*items.tax_lines`, { headers: storeHeaders });
      expect(lines.ok).toBe(true);
      const { cart: stored } = await lines.json();
      const [line] = stored.items;
      expect(line.tax_lines).toHaveLength(1);
      expect(line.tax_lines[0].tax_rate_id).toBe(low);
      expect(Math.round(line.tax_lines[0].rate * 10_000)).toBe(ppm);
      const tillTax = line.unit_price * ppm / (settings.pricesIncludeTax ? 1_000_000 + ppm : 1_000_000);
      expect(stored.item_tax_total).toBeCloseTo(tillTax, 2);
    } finally {
      const deleted = await Promise.all(created.map((id) => fetch(`${url}/admin/tax-rates/${id}`, { method: 'DELETE', headers: context.headers })));
      for (const response of deleted) expect(response.ok).toBe(true);
    }
  }, 60000);
});
