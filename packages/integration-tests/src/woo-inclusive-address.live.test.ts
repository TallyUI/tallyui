// @vitest-environment node
// #1667 proof store: stock WCPOS 2.0.7, prices include tax, tax based on billing, round per line, base US:CA 90001,
// standard rates US/CA 5% and US/NY 10% with no postcode or city. The till prices the sale through its own pipeline
// (saleTaxContexts at order.create cap 8 or 14 → createOrderBuilder → finalizeOrder → toOrderCreateEnvelope); the store prices it
// on push. Each case prints one `I1667 {...}` line with both sides' figures before it asserts.
// At cap 14, I1P adds a 10% coupon (WOO_INCL_PERCENT_COUPON_CODE and WOO_INCL_PERCENT_COUPON_ID);
// I1F adds a $1 fixed-cart coupon (WOO_INCL_FIXED_COUPON_CODE and WOO_INCL_FIXED_COUPON_ID). Each pair is optional.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { woocommerceTax, type woocommerceCoupons, type StoreSettings } from '@tallyui/core';
import { payloadShapeErrors } from '@tallyui/core/server';
import { createWooCommandTransport, woocommerceConnector } from '@tallyui/connector-woocommerce';
import { createOrderBuilder, finalizeOrder, saleTaxContexts, toOrderCreateEnvelope, type CustomerSummary, type Discount, type OrderCouponContext } from '@tallyui/pos';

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

const newYork = { city: 'New York', state: 'NY', postcode: '10001' };
const addressCases = [
  { name: 'B0', billing: { city: 'Los Angeles', state: 'CA', postcode: '90001' } },
  { name: 'I1', billing: newYork },
].flatMap(({ name, billing }) => ([{ version: 8, wireVersion: 8 }, { version: 14, wireVersion: 10 }] as const)
  .map(({ version, wireVersion }) => ({ name, billing, version, wireVersion })));
const cases = [...addressCases,
  { name: 'I1P', billing: newYork, version: 14, coupon: { discount_type: 'percent', amount: '10',
    code: process.env.WOO_INCL_PERCENT_COUPON_CODE!, id: process.env.WOO_INCL_PERCENT_COUPON_ID! } },
  { name: 'I1F', billing: newYork, version: 14, coupon: { discount_type: 'fixed_cart', amount: '1',
    code: process.env.WOO_INCL_FIXED_COUPON_CODE!, id: process.env.WOO_INCL_FIXED_COUPON_ID! } },
  // #1720 live3, cap 14, CA and NY: D a till line discount with INCL10; M two lines, quantities above 1; F INCL150, a fixed
  // $1.50 coupon whose discount tax is not round (WOO_INCL_FIXED150_COUPON_CODE / _ID, WOO_INCL_PRODUCT2_ID for "Incl Q").
  ...[{ city: 'Los Angeles', state: 'CA', postcode: '90001' }, newYork].flatMap((billing) => {
    const p = { productId: process.env.WOO_INCL_PRODUCT_ID!, name: 'Incl P', quantity: 1, unitMinor: 1000 };
    const suffix = billing.state, version = 14 as const;
    return [
      { name: `D-${suffix}`, billing, version, lines: [{ ...p, discount: { type: 'fixed', value: 100, label: 'Discount' } }],
        coupon: { discount_type: 'percent', amount: '10',
          code: process.env.WOO_INCL_PERCENT_COUPON_CODE!, id: process.env.WOO_INCL_PERCENT_COUPON_ID! } },
      { name: `M-${suffix}`, billing, version, lines: [{ ...p, quantity: 3 },
        { productId: process.env.WOO_INCL_PRODUCT2_ID!, name: 'Incl Q', quantity: 2, unitMinor: 333 }] },
      { name: `F-${suffix}`, billing, version, lines: [p], coupon: { discount_type: 'fixed_cart', amount: '1.50',
        code: process.env.WOO_INCL_FIXED150_COUPON_CODE!, id: process.env.WOO_INCL_FIXED150_COUPON_ID! } },
    ] as const;
  }),
] as const;
type Live3Line = { productId: string; name: string; quantity: number; unitMinor: number; discount?: Discount };

type WooLine = { subtotal: string; subtotal_tax: string; total: string; total_tax: string };
type WooTaxLine = { rate_id: number; tax_total: string; rate_code?: string };
type WooCouponLine = { code: string; discount: string; discount_tax: string };

describe.skipIf(!process.env.WOO_INCL_BASE_URL || !process.env.WOO_INCL_TOKEN_FILE || !process.env.WOO_INCL_PRODUCT_ID)(
  'live stock WooCommerce POS 2.0.7 inclusive prices taxed by address (#1667)', () => {
    it.for(cases)('$name at cap $version: the till\'s total is the store\'s', { timeout: 120000 }, async (sale, { skip }) => {
      const { name, billing, version } = sale;
      const coupon = 'coupon' in sale ? sale.coupon : undefined;
      skip(!!coupon && (!coupon.code || !coupon.id));
      const live3: readonly Live3Line[] | undefined = 'lines' in sale ? sale.lines : undefined;
      skip(!!live3 && live3.some((l) => !l.productId));
      const base = process.env.WOO_INCL_BASE_URL!, productId = process.env.WOO_INCL_PRODUCT_ID!;
      const token = (await readFile(process.env.WOO_INCL_TOKEN_FILE!, 'utf8')).trim();
      const headers = () => woocommerceConnector.auth.getHeaders({ token });
      const transport = createWooCommandTransport({ baseUrl: base, getHeaders: headers });

      // The till.
      const customer: CustomerSummary = { id: '0', name: 'Probe Customer',
        billing: { firstName: 'Probe', lastName: 'Customer', address1: '1 Test St', country: 'US', ...billing } };
      const { taxContext, location } = saleTaxContexts(settings, { orderCreateVersion: version })(customer);
      let couponContext: OrderCouponContext | undefined;
      if (coupon) {
        const code = coupon.code.toLowerCase();
        const config: woocommerceCoupons.CouponDiscountConfig = { discount_type: coupon.discount_type, amount: coupon.amount,
          limit_usage_to_x_items: null, product_ids: [], excluded_product_ids: [], product_categories: [], excluded_product_categories: [], exclude_sale_items: false };
        couponContext = { configs: new Map([[code, config]]), couponIds: new Map([[code, coupon.id]]),
          productCategories: new Map(), calcDiscountsSequentially: false };
      }
      const builder = createOrderBuilder({ currency: 'USD', taxContext, couponContext });
      if (!live3) builder.addLine({ productId, name: 'Incl P', quantity: 1, unitPrice: { amount: 1000, currency: 'USD' } });
      for (const l of live3 ?? []) {
        const lineId = builder.addLine({ productId: l.productId, name: l.name, quantity: l.quantity, unitPrice: { amount: l.unitMinor, currency: 'USD' } });
        // A cashier's line discount, as the till applies it: useSale's applyDiscount (packages/pos/src/sale/use-sale.ts:872).
        if (l.discount) builder.applyLineDiscount(lineId, l.discount);
      }
      builder.setCustomer(customer);
      if (coupon) builder.setCoupons([coupon.code]);
      builder.addPayment({ method: 'cash', methodId: 'pos_cash', amountMinor: builder.getSnapshot().totalMinor });
      const order = finalizeOrder(builder.getSnapshot(), { capabilities: { orderCreate: version }, taxLocation: location });
      const envelope = toOrderCreateEnvelope(order, `till-1667-${name}-${version}`, 1, { maxVersion: version });
      const till = { subtotalMinor: order.subtotalMinor, taxMinor: order.taxMinor, totalMinor: order.totalMinor,
        lines: order.lines.map(({ productId: id, quantity, netMinor, netMicros, taxLines }) => ({ ...(live3 ? { productId: id, quantity } : {}), netMinor, netMicros, taxLines })),
        location: location.location, addressUsed: location.addressUsed };
      expect(payloadShapeErrors(envelope.payload)).toStrictEqual([]);
      if ('wireVersion' in sale) expect(envelope.version).toBe(sale.wireVersion);
      expect([envelope.payload.taxAddress, envelope.payload.pricesIncludeTax]).toStrictEqual(['billing', true]);

      // The store.
      // As the outbox sends it (packages/pos/src/outbox/order-outbox.ts): an inclusive line's net comes from the stored order.
      const result = await transport.send([envelope], { local: { orders: new Map([[envelope.id, order]]) } });
      const push = result.kind === 'results' ? result.results[0] : undefined;
      let store: { http: number; id: number; total: string; total_tax: string; discount_total: string;
        tax_lines?: WooTaxLine[]; coupon_lines?: WooCouponLine[]; line?: WooLine; lines?: (WooLine & { product_id: number; quantity: number })[] } | undefined;
      if (push?.status === 'applied' && push.serverRefs?.orderId) {
        const response = await fetch(`${base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1')}/orders/${push.serverRefs.orderId}`, { headers: await headers() });
        const read = await response.json();
        const line = read.line_items?.[0] as WooLine | undefined;
        store = { http: response.status, id: read.id, total: read.total, total_tax: read.total_tax, discount_total: read.discount_total,
          coupon_lines: (read.coupon_lines as WooCouponLine[] | undefined)?.map(({ code, discount, discount_tax }) => ({ code, discount, discount_tax })),
          tax_lines: (read.tax_lines as WooTaxLine[] | undefined)?.map(({ rate_id, rate_code, tax_total }) => ({ rate_id, rate_code, tax_total })),
          line: line && { subtotal: line.subtotal, subtotal_tax: line.subtotal_tax, total: line.total, total_tax: line.total_tax },
          ...(live3 ? { lines: (read.line_items as (WooLine & { product_id: number; quantity: number })[]).map(({ product_id, quantity, subtotal, subtotal_tax, total, total_tax }) =>
            ({ product_id, quantity, subtotal, subtotal_tax, total, total_tax })) } : {}) };
      }
      console.log('I1667', JSON.stringify({ case: name, version, wireVersion: envelope.version, billing, till, push: result.kind === 'results'
        ? { status: push?.status, serverRefs: push?.serverRefs, error: push?.error, warnings: push?.warnings } : result, store }));

      expect(push).toMatchObject({ status: 'applied', serverRefs: { totalMinor: till.totalMinor } });
      expect(store?.http).toBe(200);
      expect(Math.round(Number(store?.total_tax) * 100)).toBe(till.taxMinor);
      expect(store?.tax_lines).toHaveLength(1);
      const tl = till.lines[0].taxLines[0];
      const rateId = 'rateId' in tl ? tl.rateId : undefined;
      expect(rateId).toBeDefined();
      expect(Number(store?.tax_lines?.[0].rate_id)).toBe(Number(rateId));
      expect(store?.tax_lines?.[0].rate_code).toBe(tl.code);
      expect(Number(store?.line?.total).toFixed(6)).toBe((Number(till.lines[0].netMicros) / 1e8).toFixed(6));
      if (coupon) expect(Number(store?.discount_total)).toBeGreaterThan(0);
      if (!live3) return;
      // live3: the store's total and every line's net to the cent, lines matched by product id.
      expect(Math.round(Number(store?.total) * 100)).toBe(till.totalMinor);
      expect(store?.lines).toHaveLength(till.lines.length);
      for (const line of order.lines) {
        const stored = store?.lines?.find((l) => String(l.product_id) === line.productId);
        expect([line.productId, Math.round(Number(stored?.total) * 100)]).toStrictEqual([line.productId, line.netMinor]);
      }
    });
  });
