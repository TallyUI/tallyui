import { describe, expect, it, vi } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { createWooCommandTransport, toWooOrderPayload } from '../index';
import { wooMinorFromDecimal, type WooLocalOrder } from './transport';
import v5PushRequest from '../__tests__/fixtures/v5-push-plugin-main/push-request-161.json';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
function order(): OrderCreateEnvelope {
  return {
    id: '019965af-0000-7000-8000-000000000001', type: 'order.create', version: 1,
    createdAt: '2026-10-06T10:00:00.000Z', deviceId: '019965af-0000-7000-8000-000000000002', attempt: 1,
    payload: {
      clientOrderId: '019965af-0000-7000-8000-000000000003', createdAt: '2026-10-06T10:00:00.000Z',
      currency: 'EUR', pricesIncludeTax: false, subtotalMinor: 300, taxMinor: 0, totalMinor: 300,
      lines: [{ clientLineId: '019965af-0000-7000-8000-000000000004', variantId: '80', quantity: 1, unitPriceMinor: 300 }],
      payments: [{ clientPaymentId: '019965af-0000-7000-8000-000000000005', method: 'cash', amountMinor: 300 }],
    },
  };
}
function response(status = 201, body: unknown = { document: { id: 115, number: '115', total: '3.000000' } }, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}
const site = () => response(200, { wcpos_version: '1.10.19' });
const listStatus = () => response(200, { capabilities: ['order_payments_list'] });
function setup(...answers: Array<Response | Error>) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const answer of answers) {
    if (answer instanceof Error) fetch.mockRejectedValueOnce(answer);
    else fetch.mockResolvedValueOnce(answer);
  }
  return { fetch, transport: createWooCommandTransport({ baseUrl, fetch, ledgerPayments: false,
    getHeaders: async () => ({ Authorization: 'Bearer token', 'X-WCPOS': '1' }),
  }) };
}

describe('wooMinorFromDecimal', () => {
  it.each([
    ['3.000000', 'EUR', 300], ['3.3', 'EUR', 330], ['3.005000', 'EUR', 301], ['abc', 'EUR', undefined],
    ['3.000000', 'JPY', 3], ['3.123000', 'KWD', 3123], ['', 'EUR', undefined],
  ])('parses %s in %s as %s', (text, currency, expected) => {
    expect(wooMinorFromDecimal(text, currency)).toBe(expected);
  });

  it.each([
    ['R1', '5.015000', 'USD', 502],
    ['R2', '1.035', 'USD', 104], ['R2', '1.265', 'USD', 127], ['R2', '8.075', 'USD', 808], ['R2', '159.545', 'USD', 15955],
    ['R3', '5.014999', 'USD', 501],
    ['R4', '5.995000', 'USD', 600],
    ['R5', '0.5', 'JPY', 1], ['R5', '0.499999', 'JPY', 0],
    ['R6', '1.0005', 'KWD', 1001], ['R6', '1.000499', 'KWD', 1000],
    ['R8', '00.005', 'USD', 1],
    ['R9', '90071992547409.915', 'USD', undefined],
  ])('%s rounds %s in %s half up to %s from the text (#3427)', (_, text, currency, expected) => {
    expect(wooMinorFromDecimal(text, currency)).toBe(expected);
  });
});

describe('createWooCommandTransport', () => {
  describe('coupon orders', () => {
    function inclusiveCouponOrder() {
      const envelope = order();
      envelope.version = 6;
      envelope.payload.currency = 'USD';
      envelope.payload.pricesIncludeTax = true;
      envelope.payload.lines = [{ clientLineId: 'flat-white', variantId: '312', unitPriceMinor: 450, quantity: 3 }];
      envelope.payload.coupons = [{ code: 'fiveoff', couponId: '1', discountMinor: 451, discountTaxMinor: 49 }];
      const local: WooLocalOrder = { lines: [{ id: 'flat-white', netMicros: '879983800', discountMinor: 0, taxLines: [
        { rateId: 1, compound: false, ratePpm: 72500 }, { rateId: 2, compound: false, ratePpm: 13750 },
        { rateId: 4, compound: true, ratePpm: 20000 },
      ] }] };
      return { envelope, local };
    }

    it.each([true, false])('posts the inclusive net before coupons only with coupons=%s', (coupons) => {
      const { envelope, local } = inclusiveCouponOrder();
      if (!coupons) delete envelope.payload.coupons;
      // woocommerceLine: $13.50 gross, 7.25% + 1.375% then 2% compound;
      // subtract its six-decimal rate taxes and roundHalfUp(6) => $12.184391.
      const expected = coupons ? '12.184391' : '8.799838';
      expect(toWooOrderPayload(envelope, local)).toMatchObject({ payload: { line_items: [
        { subtotal: expected, total: expected },
      ] } });
    });

    it.each(['rateId', 'compound', 'line'] as const)('refuses an inclusive coupon line missing stored %s', (missing) => {
      const { envelope, local } = inclusiveCouponOrder();
      if (missing === 'line') local.lines = [];
      else delete local.lines[0].taxLines![0][missing];
      expect(toWooOrderPayload(envelope, local)).toEqual({ error: { code: 'unsupported_tax_mode',
        message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till.",
      } });
    });

    it('keeps exclusive coupon line bytes without stored tax metadata', () => {
      const { envelope } = inclusiveCouponOrder();
      envelope.payload.pricesIncludeTax = false;
      expect(toWooOrderPayload(envelope)).toMatchObject({ payload: { line_items: [
        { product_id: 312, quantity: 3, subtotal: '13.50', total: '13.50', meta_data: [
          { key: '_woocommerce_pos_data', value: '{"price":"4.50","regular_price":"4.50"}' },
        ] },
      ] } });
    });

    const couponEnvelope = order();
    couponEnvelope.version = 6;
    Object.assign(couponEnvelope.payload, { subtotalMinor: 2100, discountMinor: 100, totalMinor: 1750,
      lines: [
        { ...couponEnvelope.payload.lines[0], quantity: 2, unitPriceMinor: 900, regularUnitPriceMinor: 1000 },
        { clientLineId: 'second', variantId: '81', quantity: 3, unitPriceMinor: 100, discountMinor: 100 },
      ],
      coupons: [
        { code: 'ten', couponId: '303', discountMinor: 200, discountTaxMinor: 0 },
        { code: 'five', couponId: '304', discountMinor: 50, discountTaxMinor: 0 },
      ],
    });
    couponEnvelope.payload.payments[0].amountMinor = 1750;

    it.each([false, true])('posts coupon codes and POS prices with shipping=%s', async (shipping) => {
      const envelope = structuredClone(couponEnvelope);
      if (shipping) {
        envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', amountMinor: 500, taxStatus: 'none', taxMinor: 0 }];
        envelope.payload.totalMinor = envelope.payload.payments[0].amountMinor = 2250;
      }
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockResolvedValueOnce(response(201, { document: { id: 115, total: shipping ? '22.50' : '17.50' } }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons: true });
      await transport.send([envelope]);
      expect(fetch).toHaveBeenCalledTimes(2); // /site, then push.
      const { payload } = JSON.parse(fetch.mock.calls[1][1]!.body as string);
      expect(Object.keys(payload)).toEqual(['status', 'set_paid', 'currency', 'payment_method', 'payment_method_title',
        'line_items', ...(shipping ? ['shipping_lines'] : []), 'coupon_lines', 'meta_data']);
      expect(payload.coupon_lines).toEqual([{ code: 'ten' }, { code: 'five' }]);
      expect(payload.line_items).toEqual([
        { product_id: 80, quantity: 2, subtotal: '18.00', total: '18.00', meta_data: [
          { key: '_woocommerce_pos_data', value: '{"price":"9.00","regular_price":"10.00"}' }] },
        { product_id: 81, quantity: 3, subtotal: '2.00', total: '2.00', meta_data: [
          { key: '_woocommerce_pos_data', value: '{"price":"0.666667","regular_price":"0.666667"}' }] },
      ]);
      expect(Object.keys(payload.line_items[0])).toEqual(['product_id', 'quantity', 'subtotal', 'total', 'meta_data']);
    });

    it('keeps one POS price entry on a custom coupon line', async () => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.lines = [{ clientLineId: 'custom', quantity: 1, unitPriceMinor: 1000, regularUnitPriceMinor: 1200,
        custom: { name: 'Gift wrap', taxStatus: 'none' } }];
      delete envelope.payload.discountMinor;
      envelope.payload.subtotalMinor = 1000;
      envelope.payload.totalMinor = envelope.payload.payments[0].amountMinor = 750;
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockResolvedValueOnce(response(201, { document: { id: 115, total: '7.50' } }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons: true });
      await transport.send([envelope]);
      expect(JSON.parse(fetch.mock.calls[1][1]!.body as string).payload.line_items).toEqual([
        { product_id: 0, name: 'Gift wrap', quantity: 1, subtotal: '10.00', total: '10.00', tax_class: '', meta_data: [
          { key: '_woocommerce_pos_data', value: '{"price":"10.00","regular_price":"12.00","tax_status":"none"}' }] },
      ]);
    });

    it.each([5, 6] as const)('keeps the original bytes without coupons on version %i', async (version) => {
      const envelope = structuredClone(couponEnvelope);
      envelope.version = version;
      delete envelope.payload.coupons;
      envelope.payload.totalMinor = envelope.payload.payments[0].amountMinor = 2000;
      const { transport, fetch } = setup(response(201, { document: { id: 115, total: '20.00' } }));
      await transport.send([envelope]);
      const body = fetch.mock.calls[0][1]!.body as string;
      expect(body).toBe(JSON.stringify({ mutationId: envelope.id, operation: 'create', collection: 'orders',
        recordId: envelope.payload.clientOrderId, baseRevision: null, payload: {
          status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
          line_items: [{ product_id: 80, quantity: 2, subtotal: '18.00', total: '18.00' },
            { product_id: 81, quantity: 3, subtotal: '2.00', total: '2.00' }],
          meta_data: [{ key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId }],
        } }));
      expect(JSON.parse(body).payload).not.toHaveProperty('coupon_lines');
      for (const line of JSON.parse(body).payload.line_items) expect(line).not.toHaveProperty('meta_data');
    });

    it.each([
      ['EUR', 2, 100, '0.50'], ['EUR', 20000, 1, '1.000000'], ['EUR', 3, 2, '0.993333'],
      ['JPY', 3, 100, '66.666667'], ['KWD', 16, 1, '0.099938'],
    ] as const)('formats the exact coupon unit price in %s, quantity %i, discount %i', (currency, quantity, discountMinor, price) => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.currency = currency;
      envelope.payload.lines = [{ clientLineId: 'line', variantId: '80', unitPriceMinor: 100, quantity, discountMinor }];
      expect(toWooOrderPayload(envelope)).toMatchObject({ payload: { line_items: [{ meta_data: [
        { key: '_woocommerce_pos_data', value: JSON.stringify({ price, regular_price: price }) },
      ] }] } });
    });

    it.each([
      ['Coupon &quot;tally-cap-expired&quot; has expired.', 'Coupon "tally-cap-expired" has expired.', 'TALLY-cap-expired'],
      ['Coupon &quot;tally-cap-nope&quot; cannot be applied because it does not exist.', 'Coupon "tally-cap-nope" cannot be applied because it does not exist.', 'tally-cap-nope'],
      ['Usage limit for coupon &quot;tally-cap-used-up&quot; has been reached.', 'Usage limit for coupon "tally-cap-used-up" has been reached.', 'tally-cap-used-up'],
      ['The minimum spend for coupon &quot;tally-cap-min-spend&quot; is <span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">&#036;</span>100.00</bdi></span>.',
        'The minimum spend for coupon "tally-cap-min-spend" is $100.00.', 'tally-cap-min-spend'],
      ['Sorry, coupon &quot;tally-cap-excluded&quot; is not applicable to selected products.', 'Sorry, coupon "tally-cap-excluded" is not applicable to selected products.', 'tally-cap-excluded'],
      ['Coupon code is required.', 'Coupon code is required.', undefined],
      ['Coupon &quot;other&quot; cannot be applied.', 'Coupon "other" cannot be applied.', undefined],
      ['  <b>&quot;ten&quot;</b>\n &amp; &lt; &gt; &#39; &apos; &#x24;  ', '"ten" & \' \' $', 'ten'],
      ['&lt;script&gt;alert(1)&lt;/script&gt; <scr<script>ipt>x', 'scriptalert(1)/script iptx', undefined],
      ['Coupon &quot;ten&quot; &#99999999; &#x110000;', 'Coupon "ten" &#99999999; &#x110000;', 'ten'],
      ['Coupon &quot;ten&quot; &#0; &#xD800;', 'Coupon "ten" &#0; &#xD800;', 'ten'],
      ['&#x10FFFF;', String.fromCodePoint(0x10FFFF), undefined],
      ['<b> \n </b>', 'status_400', undefined], [undefined, 'status_400', undefined], [123, 'status_400', undefined],
    ])('rejects the captured coupon refusal %s without retrying', async (message, decoded, couponCode) => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.coupons = ['TALLY-cap-expired', 'tally-cap-nope', 'tally-cap-used-up', 'tally-cap-min-spend', 'tally-cap-excluded', 'ten']
        .map((code) => ({ ...couponEnvelope.payload.coupons![0], code }));
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockResolvedValueOnce(response(400, { code: 'woocommerce_rest_invalid_coupon', message,
        data: { status: 400, new_draft_order_id: 293 } }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons: true });
      const result = await transport.send([envelope]);
      expect(result).toEqual({ kind: 'results', results: [{ id: envelope.id, status: 'rejected', error: {
        code: 'coupon_invalid', message: decoded,
        data: { storeCode: 'woocommerce_rest_invalid_coupon', ...(couponCode ? { couponCode } : {}) },
      } }] });
      expect(fetch).toHaveBeenCalledTimes(2); // /site, then push.
      expect(JSON.stringify(result)).not.toContain('serverRefs');
      expect(JSON.stringify(result)).not.toContain('293');
    });

    it.each([[400, 'another_code'], [422, 'woocommerce_rest_invalid_coupon']])('keeps the raw rejection for HTTP %i and %s', async (status, code) => {
      const message = '<b>Coupon &quot;ten&quot;</b>';
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockResolvedValueOnce(response(status, { code, message }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons: true });
      expect(await transport.send([couponEnvelope])).toEqual({ kind: 'results', results: [{
        id: couponEnvelope.id, status: 'rejected', error: { code: 'invalid_payload', message },
      }] });
    });

    it('keeps a created coupon order applied with its server refs and total mismatch warning', async () => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockResolvedValueOnce(response(201, { document: { id: 115, number: '115', total: '18.00' } }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons: true });
      expect(await transport.send([couponEnvelope])).toEqual({ kind: 'results', results: [{
        id: couponEnvelope.id, status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 1800 },
        warnings: [{ code: 'total_mismatch', expectedMinor: 1750, serverMinor: 1800 }],
      }] });
      expect(fetch).toHaveBeenCalledTimes(2); // /site, then push.
    });

    it.each([false, () => false, async () => false])('refuses a coupon sale without a request when the coupon gate is closed: %s', async (acceptsCoupons) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons });
      expect(await transport.send([couponEnvelope])).toEqual({ kind: 'results', results: [{
        id: couponEnvelope.id, status: 'rejected', error: { code: 'coupon_invalid',
          message: "This store's WooCommerce POS plugin does not accept coupons (1.9.0 or later is needed). Remove the coupon and complete the sale again.",
          data: { storeCode: 'coupons_unsupported' } },
      }] });
      expect(fetch).not.toHaveBeenCalled();
    });

    it('posts a sale without coupons without reading the closed coupon gate', async () => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response());
      const acceptsCoupons = vi.fn(() => false);
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons });
      expect(await transport.send([order()])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(acceptsCoupons).not.toHaveBeenCalled();
    });

    it('resolves coupon support once for a batch with two coupon envelopes', async () => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(site()).mockImplementation(async () => response());
      const acceptsCoupons = vi.fn(async () => true);
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsCoupons });
      expect(await transport.send([couponEnvelope, { ...couponEnvelope, id: 'second' }])).toMatchObject({
        kind: 'results', results: [{ status: 'applied' }, { status: 'applied' }],
      });
      expect(acceptsCoupons).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(3); // One /site read for both pushes.
    });

    it('uses the stored gross discount for an inclusive coupon line price', () => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.pricesIncludeTax = true;
      envelope.payload.lines = [{ clientLineId: 'inclusive', variantId: '80', unitPriceMinor: 1150, quantity: 1, discountMinor: 100 }];
      const local = { lines: [{ id: 'inclusive', netMicros: '900000000', discountMinor: 115 }] };
      expect(toWooOrderPayload(envelope, local)).toMatchObject({ payload: { line_items: [{ meta_data: [
        { key: '_woocommerce_pos_data', value: '{"price":"10.35","regular_price":"10.35"}' },
      ] }] } });
    });

    it('refuses an inclusive coupon line with a missing stored gross discount', () => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.pricesIncludeTax = true;
      envelope.payload.lines = [{ clientLineId: 'inclusive', variantId: '80', unitPriceMinor: 1150, quantity: 1, discountMinor: 100 }];
      const local = { lines: [{ id: 'inclusive', netMicros: '900000000' }] };
      expect(toWooOrderPayload(envelope, local)).toEqual({ error: { code: 'unsupported_tax_mode',
        message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till.",
      } });
    });

    // #1342: at 300% a stored gross discount of 1 is 0.25 net, so the wire line has no discountMinor; Woo still gets
    // 9.99 less its 300% tax (9.99 / 4 = 2.4975). With no discount anywhere it is 10.00 / 4 = 2.50, full price.
    it.each([
      { stored: 1, wire: undefined, expected: { net: '2.497500', price: '9.99' } },
      { stored: undefined, wire: undefined, expected: { net: '2.500000', price: '10.00' } },
      { stored: undefined, wire: 1, expected: undefined },
    ])('uses the stored discount $stored on an inclusive coupon line sent with $wire', ({ stored, wire, expected }) => {
      const envelope = structuredClone(couponEnvelope);
      envelope.payload.pricesIncludeTax = true;
      envelope.payload.lines = [{ clientLineId: 'inclusive', variantId: '80', unitPriceMinor: 1000, quantity: 1,
        ...(wire !== undefined ? { discountMinor: wire } : {}) }];
      const local: WooLocalOrder = { lines: [{ id: 'inclusive', netMicros: '249750000',
        ...(stored !== undefined ? { discountMinor: stored } : {}), taxLines: [{ rateId: 1, compound: false, ratePpm: 3000000 }] }] };
      expect(toWooOrderPayload(envelope, local)).toMatchObject(expected ? { payload: { line_items: [{
        subtotal: expected.net, total: expected.net, meta_data: [{ key: '_woocommerce_pos_data',
          value: `{"price":"${expected.price}","regular_price":"${expected.price}"}` }] }] } }
        : { error: { code: 'unsupported_tax_mode', message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till." } });
    });
  });

  it.each([
    ['USD', undefined, ['2727272700', '909090900'], ['27.272727', '9.090909']],
    ['JPY', undefined, ['1234000000'], ['1234.000000']],
    ['USD', 3, ['1234000000'], ['1.234000']],
    ['USD', undefined, ['0', '100', '900719925474099300'], ['0.000000', '0.000001', '9007199254.740993']],
  ] as const)('pushes stored inclusive nets in %s with exponent %s', async (currency, exponent, nets, expected) => {
    const envelope = order();
    Object.assign(envelope.payload, { currency, pricesIncludeTax: true });
    envelope.payload.lines = nets.map((_, i) => ({ ...envelope.payload.lines[0], clientLineId: `line-${i}` }));
    if (exponent !== undefined) envelope.payload.display = { currency, exponent, taxInclusive: true, subtotalMinor: 300,
      discountMinor: 0, taxMinor: 0, totalMinor: 300, orderDiscountMinor: 0, lines: [] };
    const local = { lines: nets.map((netMicros, i) => ({ id: `line-${i}`, netMicros })).reverse() };
    const { transport, fetch } = setup(response());
    await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).payload.line_items).toEqual(expected.map((net) => ({
      product_id: 80, quantity: 1, subtotal: net, total: net,
    })));
  });

  it.each([true, false])('uses line tax mode overrides with order pricesIncludeTax=%s', async (pricesIncludeTax) => {
    const envelope = order();
    envelope.payload.pricesIncludeTax = pricesIncludeTax;
    envelope.payload.lines = [
      { ...envelope.payload.lines[0], taxInclusive: false, discountMinor: 100 },
      { ...envelope.payload.lines[0], clientLineId: 'inclusive', taxInclusive: true },
    ];
    const { transport, fetch } = setup(response());
    await transport.send([envelope], { local: { orders: new Map([[envelope.id, {
      lines: [{ id: 'inclusive', netMicros: '272727300' }],
    }]]) } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).payload.line_items).toEqual([
      { product_id: 80, quantity: 1, subtotal: '2.00', total: '2.00' },
      { product_id: 80, quantity: 1, subtotal: '2.727273', total: '2.727273' },
    ]);
  });

  it.each(['stored', 'missing'] as const)('pushes a discounted inclusive line only with %s net', async (kind) => {
    const envelope = order();
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.lines[0].discountMinor = 100;
    const local: WooLocalOrder = { lines: [{ id: envelope.payload.lines[0].clientLineId,
      netMicros: kind === 'stored' ? '181818200' : undefined }] };
    const { transport, fetch } = setup(response());
    const result = await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } });
    if (kind === 'stored') {
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).payload.line_items).toEqual([
        { product_id: 80, quantity: 1, subtotal: '1.818182', total: '1.818182' },
      ]);
    } else {
      expect(result).toEqual({ kind: 'results', results: [{ id: envelope.id, status: 'rejected', error: {
        code: 'unsupported_tax_mode', message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till.",
      } }] });
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it.each(['missing order', 'missing line', 'missing net', 'too fine', 'negative'] as const)(
    'refuses an inclusive line with %s without a request', async (kind) => {
      const envelope = order();
      envelope.payload.pricesIncludeTax = true;
      const id = envelope.payload.lines[0].clientLineId;
      const local: WooLocalOrder = { lines: [{ id: kind === 'missing line' ? 'other' : id,
        netMicros: kind === 'missing net' ? undefined : kind === 'too fine' ? '2727272701'
          : kind === 'negative' ? '-100' : '2727272700' }] };
      const context = kind === 'missing order' ? undefined : { local: { orders: new Map([[envelope.id, local]]) } };
      const code = kind === 'too fine' || kind === 'negative' ? 'invalid_payload' : 'unsupported_tax_mode';
      const message = kind === 'too fine' ? `Line ${id} has a net finer than 6 decimals.`
          : kind === 'negative' ? `Line ${id} has a negative net.`
            : "Tax-inclusive prices need the till's WooCommerce tax figures; update the till.";
      const { transport, fetch } = setup();
      expect(await transport.send([envelope], context)).toEqual({ kind: 'results', results: [{
        id: envelope.id, status: 'rejected', error: { code, message },
      }] });
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('keeps exclusive request bytes identical with and without local context', async () => {
    const envelope = order();
    const { transport, fetch } = setup(response(), response());
    await transport.send([envelope]);
    await transport.send([envelope], { local: { orders: new Map([[envelope.id, {
      lines: [{ id: envelope.payload.lines[0].clientLineId, netMicros: '2727272700' }],
    }]]) } });
    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(init!.body as string));
    expect(JSON.stringify(bodies[1])).toBe(JSON.stringify(bodies[0]));
    expect(bodies[1]).toEqual({ mutationId: envelope.id, operation: 'create', collection: 'orders',
      recordId: envelope.payload.clientOrderId, baseRevision: null, payload: {
        status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
        line_items: [{ product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' }],
        meta_data: [{ key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId }],
      } });
  });

  it.each([true, () => true, async () => true])('records card and cash with list support %s', async (acceptsPaymentsList) => {
    const envelope = order();
    envelope.payload.totalMinor = envelope.payload.subtotalMinor = envelope.payload.lines[0].unitPriceMinor = 4291;
    envelope.payload.payments = [
      { clientPaymentId: 'card', method: 'external', amountMinor: 3000 },
      { clientPaymentId: 'cash', method: 'cash', amountMinor: 1291, tenderedMinor: 2000, changeMinor: 709 },
    ];
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(listStatus()).mockResolvedValueOnce(response(201, { document: { id: 115, total: '42.91' } }));
    const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList });
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    expect(fetch).toHaveBeenCalledTimes(2); // /status, then push.
    const { payload } = JSON.parse(fetch.mock.calls[1][1]!.body as string);
    expect(payload.payment_method).toBe('pos_card');
    expect(payload.payment_method_title).toBe('Card');
    expect(payload.meta_data).toEqual([
      { key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId },
      { key: '_woocommerce_pos_payments', value: expect.any(String) },
    ]);
    expect(JSON.parse(payload.meta_data[1].value)).toEqual([
      { method: 'pos_card', title: 'Card', amount: '30.00' },
      { method: 'pos_cash', title: 'Cash', amount: '12.91', tendered: '20.00', change: '7.09' },
    ]);
  });

  it.each([[150, 'pos_cash', 'Cash'], [100, 'pos_card', 'Card']] as const)(
    'picks the largest tender, first on a tie, with cash amount %i', (cashMinor, method, title) => {
      const envelope = order();
      envelope.payload.payments = [
        { clientPaymentId: 'cash', method: 'cash', amountMinor: cashMinor, tenderedMinor: cashMinor, changeMinor: 0 },
        { clientPaymentId: 'card', method: 'external', amountMinor: 300 - cashMinor, reference: 'receipt-42' },
      ];
      const mapped = toWooOrderPayload(envelope, undefined, { paymentsList: true });
      expect(mapped).toMatchObject({ payload: { payment_method: method, payment_method_title: title } });
      if (!('payload' in mapped)) throw new Error('Expected an order payload');
      const meta = mapped.payload.meta_data as Array<{ key: string; value: string }>;
      expect(JSON.parse(meta[1].value)).toEqual([
        { method: 'pos_cash', title: 'Cash', amount: (cashMinor / 100).toFixed(2), tendered: (cashMinor / 100).toFixed(2), change: '0.00' },
        { method: 'pos_card', title: 'Card', amount: ((300 - cashMinor) / 100).toFixed(2), reference: 'receipt-42' },
      ]);
    },
  );

  it.each([false, () => false, async () => false])('refuses split tender without support %s', async (acceptsPaymentsList) => {
    const envelope = order();
    envelope.payload.payments[0].amountMinor = 150;
    envelope.payload.payments.push({ ...envelope.payload.payments[0], clientPaymentId: 'second' });
    const fetch = vi.fn<typeof globalThis.fetch>();
    const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList });
    expect(await transport.send([envelope])).toEqual({ kind: 'results', results: [{
      id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', message: 'WooCommerce orders take one payment.' },
    }] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts byte-identical one-payment bodies with list support on and off', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => response());
    for (const acceptsPaymentsList of [undefined, false, true]) {
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList });
      await transport.send([order()]);
    }
    expect(fetch).toHaveBeenCalledTimes(3);
    const bodies = fetch.mock.calls.map(([, init]) => init!.body);
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[2]).toBe(bodies[0]);
    expect(JSON.parse(bodies[0] as string).payload.meta_data).toEqual([
      { key: '_woocommerce_pos_uuid', value: order().payload.clientOrderId },
    ]);
  });

  it.each([
    [0, 'WooCommerce orders take one payment.'],
    [21, 'WooCommerce records at most 20 payments.'],
    [2, 'Payments do not add up to the order total.'],
  ] as const)('refuses %i invalid payments with list support and no push', async (count, message) => {
    const envelope = order();
    envelope.payload.payments = Array.from({ length: count }, (_, i) => ({
      ...envelope.payload.payments[0], clientPaymentId: String(i),
    }));
    const fetch = vi.fn<typeof globalThis.fetch>();
    if (count > 1) fetch.mockResolvedValueOnce(listStatus());
    const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList: true });
    expect(await transport.send([envelope])).toEqual({ kind: 'results', results: [{
      id: envelope.id, status: 'rejected', error: { code: 'invalid_payload', message },
    }] });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(count > 1 ? [`${baseUrl}/status`] : []);
  });

  describe('a sale of 0 on the legacy wire (#3431)', () => {
    const sendFree = async (payments: OrderCreateEnvelope['payload']['payments'], acceptsPaymentsList?: boolean) => {
      const envelope = order();
      Object.assign(envelope.payload, { subtotalMinor: 0, totalMinor: 0, payments });
      envelope.payload.lines[0].unitPriceMinor = 0;
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => response(201, { document: { id: 115, number: '115', total: '0.00' } }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList });
      expect(await transport.send([envelope])).toEqual({ kind: 'results', results: [{
        id: envelope.id, status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 0 },
      }] });
      expect(fetch.mock.calls.map(([url, init]) => [url, init!.method])).toEqual([[`${baseUrl}/push/orders`, 'POST']]);
      return JSON.parse(fetch.mock.calls[0][1]!.body as string);
    };
    const cashOfZero = [{ ...order().payload.payments[0], amountMinor: 0 }];

    it('Z3: with no payment posts the body of one cash payment of 0', async () => {
      expect(await sendFree([])).toStrictEqual(await sendFree(cashOfZero));
    });

    it('Z4: with one cash payment of 0 posts a completed, paid cash order', async () => {
      expect((await sendFree(cashOfZero)).payload).toStrictEqual({
        status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
        line_items: [{ product_id: 80, quantity: 1, subtotal: '0.00', total: '0.00' }],
        meta_data: [{ key: '_woocommerce_pos_uuid', value: order().payload.clientOrderId }],
      });
    });

    it('Z11: with no payment and list support reads no /status and sends no payments meta', async () => {
      const body = await sendFree([], true);
      expect(body.payload.meta_data).toStrictEqual([{ key: '_woocommerce_pos_uuid', value: order().payload.clientOrderId }]);
    });
  });

  it('resolves list support once per send call', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async url => String(url) === `${baseUrl}/status` ? listStatus() : response());
    const acceptsPaymentsList = vi.fn(async () => true);
    const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, acceptsPaymentsList });
    await transport.send([order(), order()]);
    expect(acceptsPaymentsList).not.toHaveBeenCalled();
    const split = order();
    split.payload.payments[0].amountMinor = 150;
    split.payload.payments.push({ ...split.payload.payments[0], clientPaymentId: 'second' });
    await transport.send([split, split]);
    expect(acceptsPaymentsList).toHaveBeenCalledTimes(1);
    await transport.send([split]);
    expect(acceptsPaymentsList).toHaveBeenCalledTimes(2);
  });

  it('posts the v5 charges and custom line from order #161 with identical JSON key order', async () => {
    const envelope = order();
    envelope.version = 5;
    envelope.id = '0ffe8862-474a-4e80-909f-7b699d252520';
    Object.assign(envelope.payload, {
      clientOrderId: '0643bf8a-04ab-4195-8594-92642a2ec8d6', currency: 'USD', subtotalMinor: 900, totalMinor: 1420,
    });
    envelope.payload.lines = [
      { ...envelope.payload.lines[0], title: 'Espresso', quantity: 2 },
      { clientLineId: 'custom', quantity: 1, unitPriceMinor: 300, custom: { name: 'Gift wrap', taxStatus: 'none' } },
    ];
    envelope.payload.fees = [{ clientFeeId: 'bag', name: 'Bag', amountMinor: 20, taxStatus: 'taxable', taxMinor: 0 }];
    envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', amountMinor: 500, taxStatus: 'taxable', taxMinor: 0 }];
    envelope.payload.payments[0].amountMinor = 1420;
    const { transport, fetch } = setup(response(201, { document: { id: 161, total: '14.20' } }));
    expect(await transport.send([envelope])).toEqual({ kind: 'results', results: [{ id: envelope.id, status: 'applied',
      serverRefs: { orderId: '161', displayId: '161', totalMinor: 1420 } }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1]!.body as string);
    expect(body).toEqual(v5PushRequest);
    expect(JSON.stringify(body)).toBe(JSON.stringify(v5PushRequest));
  });

  it('maps inclusive fee and shipping nets by stored id at six decimals', async () => {
    const envelope = order();
    envelope.version = 5;
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.lines[0].taxInclusive = false;
    envelope.payload.fees = [{ clientFeeId: 'bag', name: 'Bag', amountMinor: 20, taxStatus: 'taxable', taxClass: 'reduced-rate', taxMinor: 2 }];
    envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', methodId: 'flat_rate', amountMinor: 500, taxStatus: 'taxable', taxMinor: 45 }];
    const local: WooLocalOrder = { lines: [],
      fees: [{ id: 'other', netMicros: '0' }, { id: 'bag', netMicros: '18181800' }],
      shipping: [{ id: 'other', netMicros: '0' }, { id: 'delivery', netMicros: '454545500' }],
    };
    const { transport, fetch } = setup(response());
    await transport.send([envelope], { local: { orders: new Map([[envelope.id, local]]) } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).payload).toMatchObject({
      fee_lines: [{ name: 'Bag', total: '0.181818', tax_status: 'taxable', tax_class: 'reduced-rate' }],
      shipping_lines: [{ method_id: 'flat_rate', method_title: 'Delivery', total: '4.545455' }],
    });
  });

  it('prices an inclusive charge from its stored net when its wire amount is its display row (#1341)', () => {
    const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '18181800' }], shipping: [{ id: 'delivery', netMicros: '454545500' }] };
    const sent = (fee: number, shipping: number) => {
      const envelope = order();
      envelope.version = 5;
      envelope.payload.pricesIncludeTax = true;
      envelope.payload.lines[0].taxInclusive = false;
      envelope.payload.fees = [{ clientFeeId: 'bag', name: 'Bag', amountMinor: fee, taxStatus: 'taxable', taxMinor: 2 }];
      envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', amountMinor: shipping, taxStatus: 'taxable', taxMinor: 45 }];
      const result = toWooOrderPayload(envelope, local);
      if ('error' in result) throw new Error(result.error.message);
      return result.payload;
    };
    // A row one off the stored 20 and 500 changes nothing: both totals are the stored nets at six decimals.
    expect(sent(21, 499)).toMatchObject({ fee_lines: [{ total: '0.181818' }], shipping_lines: [{ total: '4.545455' }] });
    expect(JSON.stringify(sent(21, 499))).toBe(JSON.stringify(sent(20, 500)));
  });

  it.each(['fees', 'shipping'] as const)('refuses inclusive %s with missing or invalid stored nets without a request', async (kind) => {
    const envelope = order();
    envelope.version = 5;
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.lines[0].taxInclusive = false;
    envelope.payload.fees = [{ clientFeeId: 'bag', name: 'Bag', amountMinor: 20, taxStatus: 'taxable', taxMinor: 2 }];
    envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', amountMinor: 500, taxStatus: 'taxable', taxMinor: 45 }];
    const id = kind === 'fees' ? 'bag' : 'delivery';
    for (const missing of ['order', 'array', 'charge', 'net', 'negative', 'too fine']) {
      const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '18181800' }],
        shipping: [{ id: 'delivery', netMicros: '454545500' }] };
      local[kind] = missing === 'array' ? undefined : [{ id: missing === 'charge' ? 'other' : id,
        netMicros: missing === 'negative' ? '-100' : missing === 'too fine' ? '101' : undefined }];
      const context = missing === 'order' ? undefined : { local: { orders: new Map([[envelope.id, local]]) } };
      const invalid = missing === 'negative' || missing === 'too fine';
      const { transport, fetch } = setup();
      expect(await transport.send([envelope], context)).toEqual({ kind: 'results', results: [{ id: envelope.id, status: 'rejected',
        error: { code: invalid ? 'invalid_payload' : 'unsupported_tax_mode', message: missing === 'negative'
          ? `Line ${id} has a negative net.` : missing === 'too fine' ? `Line ${id} has a net finer than 6 decimals.`
            : "Tax-inclusive prices need the till's WooCommerce tax figures; update the till." } }] });
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  describe('exclusive store, a charge entered including tax (2.10 PR4)', () => {
    function charged() {
      const envelope = order();
      envelope.version = 5;
      envelope.payload.fees = [{ clientFeeId: 'bag', name: 'Bag', amountMinor: 955, taxStatus: 'taxable', taxMinor: 95 }];
      envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', amountMinor: 909, taxStatus: 'taxable', taxMinor: 91 }];
      return envelope;
    }
    const totals = (local?: WooLocalOrder, wire?: [number, number]) => {
      const envelope = charged();
      if (wire) [envelope.payload.fees![0].amountMinor, envelope.payload.shipping![0].amountMinor] = wire;
      const result = toWooOrderPayload(envelope, local);
      if ('error' in result) throw new Error(result.error.message);
      const payload = result.payload as { fee_lines: { total: string }[]; shipping_lines: { total: string }[] };
      return { fee: payload.fee_lines[0].total, shipping: payload.shipping_lines[0].total, bytes: JSON.stringify(payload) };
    };

    it('T2: sends major(amountMinor), byte for byte, when the stored net is a whole cent', () => {
      const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '955000000' }],
        shipping: [{ id: 'delivery', netMicros: '909000000' }] };
      const sent = totals(local);
      expect(sent).toMatchObject({ fee: '9.55', shipping: '9.09' });
      expect(sent.bytes).toBe(totals().bytes);
    });

    it('#1341: a wire amount at its display row is priced from the stored amountMinor, byte for byte', () => {
      const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', amountMinor: 955, netMicros: '955000000' }],
        shipping: [{ id: 'delivery', amountMinor: 909, netMicros: '909000000' }] };
      const sent = totals(local, [956, 908]);
      expect(sent).toMatchObject({ fee: '9.55', shipping: '9.09' });
      expect(sent.bytes).toBe(totals(local, [955, 909]).bytes);
      // No stored netMicros: the stored amountMinor still prices it.
      expect(totals({ lines: [], fees: [{ id: 'bag', amountMinor: 955 }], shipping: [{ id: 'delivery', amountMinor: 909 }] }, [956, 908]))
        .toMatchObject({ fee: '9.55', shipping: '9.09' });
    });

    it('#1341: a stored entry without amountMinor prices from the wire amount, as before', () => {
      const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '955000000' }], shipping: [{ id: 'delivery', netMicros: '909000000' }] };
      expect(totals(local, [956, 908])).toMatchObject({ fee: '9.550000', shipping: '9.090000' });
    });

    it.each([
      ['no local order', undefined],
      ['no charge arrays', { lines: [] }],
      ['other charge ids', { lines: [], fees: [{ id: 'other', netMicros: '1' }], shipping: [{ id: 'other', netMicros: '1' }] }],
      ['no stored nets', { lines: [], fees: [{ id: 'bag' }], shipping: [{ id: 'delivery' }] }],
    ] as const)('T3: sends major(amountMinor) with %s', (_name, local) => {
      expect(totals(local as WooLocalOrder | undefined)).toMatchObject({ fee: '9.55', shipping: '9.09' });
    });

    it('T4: sends the 6-dp net when the stored net is not a whole cent', () => {
      const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '954545500' }],
        shipping: [{ id: 'delivery', netMicros: '909090900' }] };
      expect(totals(local)).toMatchObject({ fee: '9.545455', shipping: '9.090909' });
    });

    it.each(['fees', 'shipping'] as const)('T4: refuses a negative or too-fine stored %s net like the inclusive branch', (kind) => {
      const id = kind === 'fees' ? 'bag' : 'delivery';
      for (const [netMicros, message] of [['-100', `Line ${id} has a negative net.`], ['101', `Line ${id} has a net finer than 6 decimals.`]]) {
        const local: WooLocalOrder = { lines: [], fees: [{ id: 'bag', netMicros: '955000000' }],
          shipping: [{ id: 'delivery', netMicros: '909000000' }] };
        local[kind] = [{ id, netMicros }];
        expect(toWooOrderPayload(charged(), local)).toEqual({ error: { code: 'invalid_payload', message } });
      }
    });
  });

  it('maps custom SKU, tax class and exclusive discounts like a product line', () => {
    const envelope = order();
    envelope.version = 5;
    envelope.payload.lines = [{ clientLineId: 'custom', quantity: 2, unitPriceMinor: 500, discountMinor: 100,
      custom: { name: 'Gift wrap', sku: 'WRAP', taxStatus: 'taxable', taxClass: 'reduced-rate' } }];
    expect(toWooOrderPayload(envelope)).toMatchObject({ payload: { line_items: [{
      product_id: 0, name: 'Gift wrap', sku: 'WRAP', quantity: 2, subtotal: '9.00', total: '9.00', tax_class: 'reduced-rate',
      meta_data: [{ key: '_woocommerce_pos_data', value: '{"price":"5.00","regular_price":"5.00","tax_status":"taxable"}' }],
    }] } });
  });

  it.each(['stored', 'missing', 'discounted'] as const)('uses the inclusive line rules for a custom line with %s net', async (kind) => {
    const envelope = order();
    envelope.version = 5;
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.lines = [{ clientLineId: 'custom', quantity: 1, unitPriceMinor: 300,
      custom: { name: 'Gift wrap', taxStatus: 'taxable' }, ...(kind === 'discounted' ? { discountMinor: 1 } : {}) }];
    const local: WooLocalOrder = { lines: [{ id: 'custom', netMicros: '272727300' }] };
    const { transport, fetch } = setup(response());
    const result = await transport.send([envelope], kind === 'missing' ? undefined : { local: { orders: new Map([[envelope.id, local]]) } });
    if (kind !== 'missing') {
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).payload.line_items).toEqual([{
        product_id: 0, name: 'Gift wrap', quantity: 1, subtotal: '2.727273', total: '2.727273', tax_class: '',
        meta_data: [{ key: '_woocommerce_pos_data', value: '{"price":"3.00","regular_price":"3.00","tax_status":"taxable"}' }],
      }]);
    } else {
      expect(result).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: { code: 'unsupported_tax_mode',
        message: "Tax-inclusive prices need the till's WooCommerce tax figures; update the till." } }] });
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('posts the original exclusive JSON bytes with absent or empty v5 charges', async () => {
    const envelope = order();
    const { transport, fetch } = setup(response(), response());
    await transport.send([envelope]);
    envelope.version = 5;
    envelope.payload.fees = [];
    envelope.payload.shipping = [];
    await transport.send([envelope]);
    const expected = JSON.stringify({ mutationId: envelope.id, operation: 'create', collection: 'orders',
      recordId: envelope.payload.clientOrderId, baseRevision: null, payload: {
        status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
        line_items: [{ product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' }],
        meta_data: [{ key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId }],
      } });
    expect(fetch.mock.calls.map(([, init]) => init!.body)).toEqual([expected, expected]);
  });

  it('removes every trailing slash from the base URL', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response());
    const transport = createWooCommandTransport({ ledgerPayments: false,
      baseUrl: 'https://shop.test/wp-json/wcpos/v2//', getHeaders: () => ({}), fetch,
    });
    await transport.send([order()]);
    expect(fetch).toHaveBeenCalledWith(
      'https://shop.test/wp-json/wcpos/v2/push/orders', expect.objectContaining({ method: 'POST' }),
    );
  });

  it('posts the paid cash spike envelope and returns the authoritative order without warnings', async () => {
    const envelope = order();
    const { transport, fetch } = setup(response());
    expect(await transport.send([envelope])).toEqual({ kind: 'results', results: [{
      id: envelope.id, status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 300 },
    }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${baseUrl}/push/orders`);
    expect(init).toMatchObject({ method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer token', 'X-WCPOS': '1',
    }, signal: expect.any(AbortSignal) });
    expect(JSON.parse(init!.body as string)).toEqual({
      mutationId: envelope.id, operation: 'create', collection: 'orders', recordId: envelope.payload.clientOrderId,
      baseRevision: null, payload: {
        status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
        line_items: [{ product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' }],
        meta_data: [{ key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId }],
      },
    });
  });

  it('keeps the till price and subtracts the line discount', () => {
    const envelope = order();
    Object.assign(envelope.payload.lines[0], { unitPriceMinor: 500, quantity: 2, discountMinor: 100 });
    expect(toWooOrderPayload(envelope)).toMatchObject({ payload: {
      line_items: [{ product_id: 80, quantity: 2, subtotal: '9.00', total: '9.00' }],
    } });
  });

  it('pushes an exclusive discount as a price override for multiple units', () => {
    const envelope = order();
    Object.assign(envelope.payload.lines[0], { unitPriceMinor: 100, quantity: 3, discountMinor: 100 });
    expect(toWooOrderPayload(envelope)).toMatchObject({ payload: {
      line_items: [{ product_id: 80, quantity: 3, subtotal: '2.00', total: '2.00' }],
    } });
  });

  it('maps card payment and customer fields', () => {
    const envelope = order();
    envelope.payload.payments[0].method = 'external';
    envelope.payload.customer = { customerId: '42', email: 'cashier@example.com' };
    expect(toWooOrderPayload(envelope)).toMatchObject({ payload: {
      payment_method: 'pos_card', payment_method_title: 'Card', customer_id: 42, billing: { email: 'cashier@example.com' },
    } });
    envelope.payload.customer.customerId = 'abc';
    expect(toWooOrderPayload(envelope)).not.toMatchObject({ payload: { customer_id: expect.anything() } });
  });

  it('uses the display exponent for line amounts', () => {
    const envelope = order();
    envelope.payload.display = { currency: 'EUR', exponent: 3, taxInclusive: false, subtotalMinor: 300,
      discountMinor: 0, taxMinor: 0, totalMinor: 300, orderDiscountMinor: 0, lines: [],
    };
    expect(toWooOrderPayload(envelope)).toMatchObject({ payload: { line_items: [{ subtotal: '0.300', total: '0.300' }] } });
  });

  it('warns when the server total differs, including rounded sub-minor totals', async () => {
    for (const [total, serverMinor] of [['3.300000', 330], ['3.005000', 301]] as const) {
      const { transport } = setup(response(200, { document: { id: 115, total } }));
      expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{
        id: order().id, status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: serverMinor },
        warnings: [{ code: 'total_mismatch', expectedMinor: 300, serverMinor }],
      }] });
    }
  });

  it.each(['order tax', 'line tax', 'two payments', 'no payment', 'bad product'])(
    'rejects %s locally and continues to the next command', async (invalid) => {
      const envelope = order();
      if (invalid === 'order tax') envelope.payload.pricesIncludeTax = true;
      if (invalid === 'line tax') envelope.payload.lines[0].taxInclusive = true;
      if (invalid === 'two payments') envelope.payload.payments.push({ ...envelope.payload.payments[0] });
      if (invalid === 'no payment') envelope.payload.payments = [];
      if (invalid === 'bad product') envelope.payload.lines[0].variantId = 'abc';
      const next = order();
      next.id = '019965af-0000-7000-8000-000000000006';
      const { transport, fetch } = invalid === 'two payments' ? setup(response(200, {}), response()) : setup(response());
      expect(await transport.send([envelope, next])).toMatchObject({ kind: 'results', results: [
        { id: envelope.id, status: 'rejected', error: {
          code: invalid.includes('tax') ? 'unsupported_tax_mode' : 'invalid_payload',
          message: invalid.includes('tax') ? "Tax-inclusive prices need the till's WooCommerce tax figures; update the till."
            : invalid === 'bad product' ? `Line ${envelope.payload.lines[0].clientLineId} has no WooCommerce product id.`
              : 'WooCommerce orders take one payment.',
        } },
        { id: next.id, status: 'applied' },
      ] });
      expect(fetch).toHaveBeenCalledTimes(invalid === 'two payments' ? 2 : 1); // Only split tender reads /status.
      expect(JSON.parse(fetch.mock.calls.at(-1)![1]!.body as string).mutationId).toBe(next.id);
    },
  );

  it.each([
    [400, { code: 'wcpos_insufficient_stock', message: 'No stock' }, 'insufficient_stock', 'No stock'],
    [400, { code: 'woo_rxdb_sync_bad_envelope' }, 'invalid_payload', 'status_400'],
    [422, { message: 'UUID mismatch' }, 'invalid_payload', 'UUID mismatch'],
  ])('maps rejection %s %o', async (status, body, code, message) => {
    const { transport } = setup(response(status, body));
    expect(await transport.send([order()])).toEqual({ kind: 'results', results: [{
      id: order().id, status: 'rejected', error: { code, message },
    }] });
  });

  it('returns unauthorized for the first command', async () => {
    const { transport } = setup(response(401));
    expect(await transport.send([order()])).toEqual({ kind: 'unauthorized' });
  });

  it.each([401, 503])('returns only earlier results when the second command answers %s', async (status) => {
    const first = order();
    const second = order();
    second.id = '019965af-0000-7000-8000-000000000006';
    second.payload.clientOrderId = '019965af-0000-7000-8000-000000000007';
    const { transport, fetch } = setup(response(), response(status, {}, { 'Retry-After': '5' }));
    expect(await transport.send([first, second])).toEqual({ kind: 'results', results: [{
      id: first.id, status: 'applied', serverRefs: { orderId: '115', displayId: '115', totalMinor: 300 },
    }] });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init!.body as string).mutationId)).toEqual([first.id, second.id]);
  });

  it.each([404, 409, 429, 503])('retries status %s with Retry-After', async (status) => {
    const { transport } = setup(response(status, {}, { 'Retry-After': '5' }));
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: `status_${status}`, retryAfterMs: 5000 });
  });

  it('retries a rejected fetch as network', async () => {
    const { transport } = setup(new TypeError('Failed to fetch'));
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'network' });
  });

  it.each([
    [403, { message: 'Forbidden', code: 'forbidden' }, 'Forbidden'],
    [413, { code: 'too_large' }, 'too_large'], [415, {}, 'status_415'],
  ])('refuses status %s', async (status, body, reason) => {
    const { transport } = setup(response(status, body));
    expect(await transport.send([order()])).toEqual({ kind: 'refused', status, reason });
  });

  it.each([{}, { document: { id: 115, total: 'abc' } }, { document: { total: '3.00' } }])(
    'retries an unusable success body %o', async (body) => {
      const { transport } = setup(response(201, body));
      expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'bad_body' });
    },
  );

  it('retries malformed JSON as bad_body', async () => {
    const { transport } = setup(new Response('not json', { status: 201 }));
    expect(await transport.send([order()])).toEqual({ kind: 'retry', reason: 'bad_body' });
  });

  it('aborts a request at its timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn<typeof globalThis.fetch>((_url, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('aborted')));
      }));
      const transport = createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, timeoutMs: 20 });
      const sending = transport.send([order()]);
      await vi.advanceTimersByTimeAsync(20);
      expect(await sending).toEqual({ kind: 'retry', reason: 'timeout' });
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('Any picks as line meta (#495)', () => {
  function picked(anyAttributes: string[], attributes: Record<string, string> = { Size: 'L', Colour: 'Black' }) {
    const envelope = order();
    envelope.version = 6;
    envelope.payload.lines[0] = { ...envelope.payload.lines[0], attributes, anyAttributes };
    return envelope;
  }
  function mapped(envelope: OrderCreateEnvelope) {
    const result = toWooOrderPayload(envelope);
    if (!('payload' in result)) throw new Error(result.error.message);
    return result.payload as { line_items: Array<Record<string, unknown>> } & Record<string, unknown>;
  }

  it('sends one pick as line meta keyed in lower case, and no fixed attribute', () => {
    const [line] = mapped(picked(['Size'])).line_items;
    expect(line.meta_data).toEqual([{ key: 'size', value: 'L' }]);
    expect(Object.keys(line)).toEqual(['product_id', 'quantity', 'subtotal', 'total', 'meta_data']);
  });

  it('keys a two-word name with a hyphen', () => {
    expect(mapped(picked(['Shoe Size'], { 'Shoe Size': '42' })).line_items[0].meta_data).toEqual([{ key: 'shoe-size', value: '42' }]);
  });

  it.each(['Größe', 'Size (EU)', ' Size', 'Size  EU'])('sends no entry for the unkeyable name %j', (name) => {
    expect(mapped(picked([name, 'Size'], { [name]: 'X', Size: 'L' })).line_items[0].meta_data).toEqual([{ key: 'size', value: 'L' }]);
    expect(Object.keys(mapped(picked([name], { [name]: 'X' })).line_items[0])).toEqual(['product_id', 'quantity', 'subtotal', 'total']);
  });

  it('puts a pick after _woocommerce_pos_data in a coupon sale and leaves an unpicked line as it was', () => {
    const envelope = order();
    envelope.version = 6;
    Object.assign(envelope.payload, { subtotalMinor: 2100, discountMinor: 100, totalMinor: 1750,
      lines: [
        { ...envelope.payload.lines[0], quantity: 2, unitPriceMinor: 900, regularUnitPriceMinor: 1000,
          attributes: { Size: 'L', Colour: 'Black' }, anyAttributes: ['Size'] },
        { clientLineId: 'second', variantId: '81', quantity: 3, unitPriceMinor: 100, discountMinor: 100, attributes: { Colour: 'Red' } },
      ],
      coupons: [{ code: 'ten', couponId: '303', discountMinor: 250, discountTaxMinor: 0 }],
    });
    envelope.payload.payments[0].amountMinor = 1750;
    const [first, second] = mapped(envelope).line_items;
    expect(first).toEqual({ product_id: 80, quantity: 2, subtotal: '18.00', total: '18.00', meta_data: [
      { key: '_woocommerce_pos_data', value: '{"price":"9.00","regular_price":"10.00"}' }, { key: 'size', value: 'L' }] });
    expect(JSON.stringify(second)).toBe('{"product_id":81,"quantity":3,"subtotal":"2.00","total":"2.00","meta_data":'
      + '[{"key":"_woocommerce_pos_data","value":"{\\"price\\":\\"0.666667\\",\\"regular_price\\":\\"0.666667\\"}"}]}');
  });

  it('changes nothing in the request but the picked line meta', () => {
    const plain = order();
    plain.version = 6;
    const { line_items: pickedLines, ...pickedRest } = mapped(picked(['Size']));
    const { line_items: plainLines, ...plainRest } = mapped(plain);
    expect(JSON.stringify(pickedRest)).toBe(JSON.stringify(plainRest));
    const { meta_data: _meta, ...pickedLine } = pickedLines[0];
    expect(JSON.stringify(pickedLine)).toBe(JSON.stringify(plainLines[0]));
  });
});

describe('the sale note as customer_note (ADR-083)', () => {
  function versioned(version: OrderCreateEnvelope['version'], note?: string) {
    const envelope = order();
    envelope.version = version;
    if (note !== undefined) envelope.payload.note = note;
    return envelope;
  }
  function mapped(envelope: OrderCreateEnvelope) {
    const result = toWooOrderPayload(envelope);
    if (!('payload' in result)) throw new Error(result.error.message);
    return result.payload;
  }

  it('maps a version 7 note to customer_note', () => {
    const payload = mapped(versioned(7, 'Deliver after 5'));
    expect(payload.customer_note).toBe('Deliver after 5');
    expect(payload).toEqual({ ...mapped(versioned(6)), customer_note: 'Deliver after 5' });
  });

  it.each([undefined, ''])('sends no customer_note for note %j, byte for byte the version 6 payload', (note) => {
    const payload = mapped(versioned(7, note));
    expect(payload).not.toHaveProperty('customer_note');
    expect(JSON.stringify(payload)).toBe(JSON.stringify(mapped(versioned(6))));
  });

  it('posts the note once in the request body', async () => {
    const { transport, fetch } = setup(response());
    await transport.send([versioned(7, 'Deliver after 5')]);
    expect((fetch.mock.calls[0][1]!.body as string).split('"customer_note":"Deliver after 5"')).toHaveLength(2);
  });
});

describe('the tax address as WCPOS meta with billing and shipping (#722, order.create v8)', () => {
  const billing = { firstName: 'Ann', lastName: 'Lee', company: 'Lee & Co', address1: '1 Main St', address2: 'Floor 2',
    city: 'Albany', state: 'NY', postcode: '12207', country: 'US', phone: '555-0100' };
  function taxed(taxAddress: 'billing' | 'shipping', customer: NonNullable<OrderCreateEnvelope['payload']['customer']>) {
    const envelope = order();
    envelope.version = 8;
    envelope.payload = { ...envelope.payload, customer, taxAddress };
    return envelope;
  }
  function mapped(envelope: OrderCreateEnvelope) {
    const result = toWooOrderPayload(envelope, undefined, { paymentsList: true });
    if (!('payload' in result)) throw new Error(result.error.message);
    return result.payload;
  }

  it('sends the meta after the uuid and payments entries, and billing with the email and every address field', () => {
    const envelope = taxed('billing', { email: 'ann@example.com', customerId: '7', billing });
    envelope.payload.payments = [{ clientPaymentId: 'p1', method: 'cash', amountMinor: 100 }, { clientPaymentId: 'p2', method: 'external', amountMinor: 200 }];
    const payload = mapped(envelope);
    expect((payload.meta_data as { key: string }[]).map(({ key }) => key))
      .toEqual(['_woocommerce_pos_uuid', '_woocommerce_pos_payments', '_woocommerce_pos_tax_based_on']);
    expect((payload.meta_data as unknown[])[2]).toStrictEqual({ key: '_woocommerce_pos_tax_based_on', value: 'billing' });
    expect(JSON.stringify(payload.billing)).toBe(JSON.stringify({ email: 'ann@example.com', first_name: 'Ann', last_name: 'Lee',
      company: 'Lee & Co', address_1: '1 Main St', address_2: 'Floor 2', city: 'Albany', state: 'NY', postcode: '12207',
      country: 'US', phone: '555-0100' }));
    expect(payload).not.toHaveProperty('shipping');
    expect(payload).not.toHaveProperty('created_via');
    expect(payload.customer_id).toBe(7);
  });

  it('sends shipping without an email, and only the fields present', () => {
    const payload = mapped(taxed('shipping', { email: 'ann@example.com', billing: { country: 'US', state: 'NY' },
      shipping: { firstName: 'Bo', city: 'Portland', state: 'OR', country: 'US' } }));
    expect((payload.meta_data as unknown[]).at(-1)).toStrictEqual({ key: '_woocommerce_pos_tax_based_on', value: 'shipping' });
    expect(payload.billing).toStrictEqual({ email: 'ann@example.com', state: 'NY', country: 'US' });
    expect(JSON.stringify(payload.shipping)).toBe('{"first_name":"Bo","city":"Portland","state":"OR","country":"US"}');
  });

  it('sends billing without an email key when the customer has none', () => {
    expect(mapped(taxed('billing', { billing: { country: 'US', state: 'NY' } })).billing).toStrictEqual({ state: 'NY', country: 'US' });
  });

  it('keeps the version 7 payload bytes without a tax address: one meta entry, billing with the email only, no shipping', () => {
    const envelope = order();
    envelope.version = 7;
    envelope.payload = { ...envelope.payload, customer: { email: 'ann@example.com', customerId: '7' }, note: 'Hi' };
    const bytes = JSON.stringify(mapped(envelope));
    expect(bytes).toContain('"meta_data":[{"key":"_woocommerce_pos_uuid","value":"019965af-0000-7000-8000-000000000003"}],'
      + '"customer_id":7,"billing":{"email":"ann@example.com"},"customer_note":"Hi"}');
    expect(bytes).not.toContain('"shipping":');
  });
});

describe('shipping tax status as WCPOS meta (Woo 16)', () => {
  function shippingLine(taxStatus: 'none' | 'taxable') {
    const envelope = order();
    envelope.version = 7;
    envelope.payload.shipping = [{ clientShippingId: 'delivery', name: 'Delivery', methodId: 'flat_rate', amountMinor: 500, taxStatus, taxMinor: 0 }];
    envelope.payload.totalMinor = envelope.payload.payments[0].amountMinor = 800;
    const result = toWooOrderPayload(envelope);
    if (!('payload' in result)) throw new Error(result.error.message);
    return (result.payload.shipping_lines as unknown[])[0];
  }

  it('S1: pushes a none shipping line with its tax status in _woocommerce_pos_data', () => {
    expect(shippingLine('none')).toStrictEqual({ method_id: 'flat_rate', method_title: 'Delivery', total: '5.00',
      meta_data: [{ key: '_woocommerce_pos_data', value: '{"tax_status":"none"}' }] });
  });

  it('S2: pushes a taxable shipping line with no meta_data key', () => {
    const line = shippingLine('taxable');
    expect(line).toStrictEqual({ method_id: 'flat_rate', method_title: 'Delivery', total: '5.00' });
    expect(line).not.toHaveProperty('meta_data');
  });
});

// ADR-094 PR B: the fork carries a cash rounding as a tax-none Rounding fee line (22 Nov fork proofs, tax off and on).
describe('cash rounding as a tax-none Rounding fee line (ADR-094)', () => {
  const bag = { clientFeeId: 'bag', name: 'Bag', amountMinor: 20, taxStatus: 'taxable' as const, taxMinor: 0 };
  function rounded(minor: 5 | -5) {
    const envelope = order();
    envelope.version = 5;
    const totalMinor = 3125 + minor;
    Object.assign(envelope.payload, { subtotalMinor: 3105, totalMinor, cashRoundings: [{ paymentId: 'cash-leg', minor }] });
    envelope.payload.lines[0].unitPriceMinor = 3105;
    envelope.payload.fees = [bag];
    envelope.payload.payments = [{ clientPaymentId: 'cash-leg', method: 'cash', amountMinor: totalMinor, tenderedMinor: 5000, changeMinor: 5000 - totalMinor }];
    return envelope;
  }
  const pushed = (total: string) => response(201, { document: { id: 115, number: '115', total } });
  const roundingStore = () => vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response(200, { capabilities: ['order_create_v5', 'order_payments_list'] })).mockResolvedValueOnce(site());
  const transportWith = (fetch: typeof globalThis.fetch, extra: Parameters<typeof createWooCommandTransport>[0] extends infer O ? Partial<O> : never) =>
    createWooCommandTransport({ baseUrl, getHeaders: () => ({}), fetch, ledgerPayments: false, ...extra });
  const bodyOf = (fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>) => JSON.parse(fetch.mock.calls[2][1]!.body as string);

  it.each([[5, '31.30', '0.05'], [-5, '31.20', '-0.05']] as const)('W3: sends a %i rounding as the last fee line, total %s', async (minor, total, fee) => {
    const fetch = roundingStore().mockResolvedValueOnce(pushed(total));
    const result = await transportWith(fetch, { acceptsCashRounding: true }).send([rounded(minor)]);
    expect(result).toEqual({ kind: 'results', results: [{ id: order().id, status: 'applied',
      serverRefs: { orderId: '115', displayId: '115', totalMinor: 3125 + minor } }] });
    expect(fetch).toHaveBeenCalledTimes(3); // /status and /site, then push.
    expect(bodyOf(fetch).payload.fee_lines).toStrictEqual([
      { name: 'Bag', total: '0.20', tax_status: 'taxable', tax_class: '' },
      { name: 'Rounding', total: fee, tax_status: 'none', tax_class: '' },
    ]);
  });

  it.each([true, () => true, async () => true])('W3: reads the option %s at push time', async (acceptsCashRounding) => {
    const fetch = roundingStore().mockResolvedValueOnce(pushed('31.30'));
    await transportWith(fetch, { acceptsCashRounding }).send([rounded(5)]);
    expect(bodyOf(fetch).payload.fee_lines.at(-1)).toStrictEqual({ name: 'Rounding', total: '0.05', tax_status: 'none', tax_class: '' });
  });

  it('W3b: sends a two-leg split as today, with its payments meta, plus the fee', async () => {
    const envelope = rounded(5);
    envelope.payload.payments = [
      { clientPaymentId: 'cash-leg', method: 'cash', amountMinor: 2000, tenderedMinor: 2000, changeMinor: 0 },
      { clientPaymentId: 'card-leg', method: 'external', amountMinor: 1130 },
    ];
    const fetch = roundingStore().mockResolvedValueOnce(pushed('31.30'));
    const result = await transportWith(fetch, { acceptsCashRounding: true, acceptsPaymentsList: true }).send([envelope]);
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const { payload } = bodyOf(fetch);
    expect(payload.payment_method).toBe('pos_cash');
    expect(payload.meta_data).toEqual([
      { key: '_woocommerce_pos_uuid', value: envelope.payload.clientOrderId },
      { key: '_woocommerce_pos_payments', value: JSON.stringify([
        { method: 'pos_cash', title: 'Cash', amount: '20.00', tendered: '20.00', change: '0.00' },
        { method: 'pos_card', title: 'Card', amount: '11.30' },
      ]) },
    ]);
    expect(payload.fee_lines.at(-1)).toStrictEqual({ name: 'Rounding', total: '0.05', tax_status: 'none', tax_class: '' });
  });

  it('W3c: sends the same fee on a prices-inclusive store, with no unsupported_tax_mode', async () => {
    const envelope = rounded(5);
    envelope.payload.pricesIncludeTax = true;
    envelope.payload.fees = [];
    envelope.payload.lines[0].unitPriceMinor = 3125;
    const local: WooLocalOrder = { lines: [{ id: envelope.payload.lines[0].clientLineId, netMicros: '2962085300' }] };
    const fetch = roundingStore().mockResolvedValueOnce(pushed('31.30'));
    const result = await transportWith(fetch, { acceptsCashRounding: true }).send([envelope], { local: { orders: new Map([[envelope.id, local]]) } });
    expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
    const { payload } = bodyOf(fetch);
    expect(payload.line_items).toEqual([{ product_id: 80, quantity: 1, subtotal: '29.620853', total: '29.620853' }]);
    expect(payload.fee_lines).toStrictEqual([{ name: 'Rounding', total: '0.05', tax_status: 'none', tax_class: '' }]);
  });

  it.each([false, () => false, async () => false])('W4: refuses a rounded sale with no request when the option is %s', async (acceptsCashRounding) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(await transportWith(fetch, { acceptsCashRounding }).send([rounded(5)])).toEqual({ kind: 'results', results: [{
      id: order().id, status: 'rejected', error: { code: 'invalid_payload',
        message: "This store's WooCommerce connector does not carry cash rounding; complete the sale without it.",
        data: { storeCode: 'cash_rounding_unsupported' } } }] });
    expect(fetch).toHaveBeenCalledTimes(0);
  });

  it('W4: refuses a rounded sale with no request on a WCPOS 2.0 ledger store, even with the option', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(await transportWith(fetch, { acceptsCashRounding: true, ledgerPayments: true }).send([rounded(-5)])).toEqual({ kind: 'results', results: [{
      id: order().id, status: 'rejected', error: { code: 'invalid_payload',
        message: 'WooCommerce POS 2.0 does not carry cash rounding; complete the sale without it.',
        data: { storeCode: 'cash_rounding_unsupported' } } }] });
    expect(fetch).toHaveBeenCalledTimes(0);
  });

  // Built at A's head (84e504b8): an unrounded sale's bytes do not move with the option, with or without fees.
  const head = (fees: boolean) => JSON.stringify({ mutationId: order().id, operation: 'create', collection: 'orders',
    recordId: order().payload.clientOrderId, baseRevision: null, payload: {
      status: 'completed', set_paid: true, currency: 'EUR', payment_method: 'pos_cash', payment_method_title: 'Cash',
      line_items: [{ product_id: 80, quantity: 1, subtotal: '3.00', total: '3.00' }],
      ...(fees ? { fee_lines: [{ name: 'Bag', total: '0.20', tax_status: 'taxable', tax_class: '' }] } : {}),
      meta_data: [{ key: '_woocommerce_pos_uuid', value: order().payload.clientOrderId }],
    } });
  it.each([[undefined, false], [true, false], [undefined, true], [true, true]])('W5: an unrounded sale with option %s and fees=%s is byte-identical to A', async (acceptsCashRounding, fees) => {
    const envelope = order();
    if (fees) {
      envelope.version = 5;
      envelope.payload.fees = [bag];
      envelope.payload.totalMinor = envelope.payload.payments[0].amountMinor = 320;
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(pushed(fees ? '3.20' : '3.00'));
    await transportWith(fetch, { acceptsCashRounding }).send([envelope]);
    expect(fetch.mock.calls[0][1]!.body).toBe(head(fees));
  });
});
