import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { toWooOrderPayload } from '../index';
import { readWooCapabilities, wooPluginSupportsReturnLines } from '../store-settings';

type Payload = OrderCreateEnvelope['payload'];
type Line = Payload['lines'][number];
const uuid = (n: number) => `019965af-0000-7000-8000-${String(n).padStart(12, '0')}`;
/** [quantity, unit price, extra line fields] */
type Row = [number, number, Partial<Line>?];
function sale(rows: Row[], totalMinor: number, taxMinor = 0, extra: Partial<Payload> = {}): OrderCreateEnvelope {
  return { id: uuid(1), type: 'order.create', version: 4, createdAt: '2026-12-31T10:00:00.000Z', deviceId: uuid(2), attempt: 1,
    payload: { clientOrderId: uuid(3), createdAt: '2026-12-31T10:00:00.000Z', currency: 'EUR', pricesIncludeTax: false,
      subtotalMinor: totalMinor - taxMinor, taxMinor, totalMinor,
      payments: totalMinor > 0 ? [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor }] : [],
      lines: rows.map(([quantity, unitPriceMinor, line], i) => ({ clientLineId: uuid(10 + i), variantId: String(80 + i), quantity, unitPriceMinor, ...line })),
      ...extra } };
}
/** The till's stored nets, in the order of the lines, as an inclusive sale needs them. */
const stored = (...nets: string[]) => ({ lines: nets.map((netMicros, i) => ({ id: uuid(10 + i), netMicros })) });
type Body = Record<'line_items' | 'fee_lines' | 'shipping_lines', Record<string, unknown>[] | undefined>;
function body(...args: Parameters<typeof toWooOrderPayload>): Body {
  const result = toWooOrderPayload(...args);
  if ('error' in result) throw new Error(result.error.message);
  return result.payload as Body;
}
const item = (product_id: number, quantity: number, total: string) => ({ product_id, quantity, subtotal: total, total });

describe('RLW1 the WooCommerce body of a sale with a returned line', () => {
  // The nets are what the till stores for each row of the combination table (WooCommerce's tax path).
  it.each<[number, OrderCreateEnvelope, string[] | undefined, [string, string], [number, number]]>([
    [1, sale([[2, 1200], [-1, 1200]], 1200), undefined, ['24.00', '-12.00'], [2, -1]],
    [2, sale([[2, 10000], [-1, 10000]], 11000, 1000), undefined, ['200.00', '-100.00'], [2, -1]],
    [3, sale([[2, 10000], [-1, 10000]], 10000, 909, { pricesIncludeTax: true }), ['18181818200', '-9090909100'], ['181.818182', '-90.909091'], [2, -1]],
    [4, sale([[3, 333], [-1, 499]], 500, 46, { pricesIncludeTax: true }), ['908181800', '-453636400'], ['9.081818', '-4.536364'], [3, -1]],
    [5, sale([[1, 1200], [-1, 1200]], 0), undefined, ['12.00', '-12.00'], [1, -1]],
    [6, sale([[2, 1200, { discountMinor: 240 }], [-1, 1200]], 960), undefined, ['21.60', '-12.00'], [2, -1]],
    [13, sale([[2, 10000], [-1, 10000]], 10000, 0, { taxExempt: true }), undefined, ['200.00', '-100.00'], [2, -1]],
    [15, sale([[1, 10000], [-1, 5000]], 6500, 1500), undefined, ['100.00', '-50.00'], [1, -1]],
  ])('row %i', (_row, envelope, nets, totals, quantities) => {
    expect(body(envelope, nets && stored(...nets)).line_items).toStrictEqual(totals.map((total, i) => item(80 + i, quantities[i], total)));
  });

  it('row 14: with a fee and shipping', () => {
    const sent = body(sale([[2, 1200], [-1, 1200]], 1800, 0, {
      fees: [{ clientFeeId: uuid(20), name: 'Bag', amountMinor: 100, taxMinor: 0, taxStatus: 'taxable' }],
      shipping: [{ clientShippingId: uuid(21), name: 'Post', amountMinor: 500, taxMinor: 0, taxStatus: 'taxable' }] }));
    expect(sent.line_items).toStrictEqual([item(80, 2, '24.00'), item(81, -1, '-12.00')]);
    expect(sent.fee_lines).toMatchObject([{ total: '1.00' }]);
    expect(sent.shipping_lines).toMatchObject([{ total: '5.00' }]);
  });

  it.each([[{}], [{ ledger: true, forPush: true }]])('a returned line at a price of 0 has no minus sign (%j)', (options) => {
    const lines: Row[] = [[-1, 0]], payload = { payments: [], pricesIncludeTax: true };
    expect(body(sale(lines, 0, 0, payload), stored('0'), options).line_items).toStrictEqual([item(80, -1, '0.000000')]);
  });

  it('a returned custom line carries its positive unit price', () => {
    const custom = { name: 'Mug', taxStatus: 'taxable' as const };
    const [, back] = body(sale([[2, 1200], [-2, 550, { variantId: undefined, custom }]], 1300)).line_items!;
    expect(back).toMatchObject({ quantity: -2, subtotal: '-11.00', total: '-11.00' });
    expect(JSON.parse((back.meta_data as { value: string }[])[0].value)).toMatchObject({ price: '5.50', regular_price: '5.50' });
  });
});

describe('RLW2 what the transport refuses', () => {
  const refusal = (...args: Parameters<typeof toWooOrderPayload>) => { const r = toWooOrderPayload(...args); return 'error' in r ? r.error : null; };
  const coupons = [{ code: 'ten', type: 'percent', value: 10, amountMinor: 0, taxMinor: 0 }] as unknown as Payload['coupons'];
  it.each<[string, OrderCreateEnvelope, string, Parameters<typeof toWooOrderPayload>[2]?]>([
    ['a total below 0 for the ledger, which sends no payment', sale([[-1, 1200]], -1200), 'The order totals less than zero.', { ledger: true, forPush: true }],
    ['a returned line with a discount', sale([[2, 1200], [-1, 1200, { discountMinor: 1 }]], 1201), `Returned line ${uuid(11)} has a discount.`],
    ['a returned line with a coupon', sale([[2, 1200], [-1, 1200]], 1200, 0, { coupons }), `Returned line ${uuid(11)} is in a sale with a coupon.`],
    ['a returned line with a negative price', sale([[2, 1200], [-1, -1200]], 3600), `Returned line ${uuid(11)} has a negative price.`],
    ['a total below 0', sale([[-1, 1200]], -1200, 0, { payments: [{ clientPaymentId: uuid(5), method: 'cash', amountMinor: 1200 }] }), 'The order totals less than zero.'],
  ])('%s', (_name, envelope, message, options) => {
    expect(refusal(envelope, undefined, options)).toStrictEqual({ code: 'invalid_payload', message });
  });

  it('an inclusive returned line whose stored net is above 0', () => {
    expect(refusal(sale([[2, 1200], [-1, 1200]], 1200, 0, { pricesIncludeTax: true }), stored('2400000000', '1200000000')))
      .toStrictEqual({ code: 'invalid_payload', message: `Line ${uuid(11)} has a positive net.` });
  });
});

describe('RLW3 the version that takes a returned line', () => {
  const versions: [unknown, boolean][] = [['2.0.10', false], ['2.0.11-beta.1', false], ['2.0.11', true], ['2.1.0', true], ['1.10.20', false], ['garbage', false], [undefined, false]];
  it.each(versions)('%s gives %s', (version, supported) => { expect(wooPluginSupportsReturnLines(version)).toBe(supported); });

  afterEach(() => { vi.unstubAllGlobals(); });
  const read = (wcpos_version: unknown, capabilities: string[]) => {
    vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/stores') ? [{ currency: 'EUR', prices_include_tax: 'no' }]
      : url.endsWith('/site') ? { wcpos_version } : { capabilities }));
    return readWooCapabilities({ baseUrl: 'https://shop.test/wp-json/wcpos/v2', headers: {}, signal: new AbortController().signal } as unknown as Parameters<typeof readWooCapabilities>[0]);
  };
  it.each(versions)('the store on %s declares it: %s', async (version, supported) => {
    expect((await read(version, []))?.returnLines).toBe(supported || undefined);
  });
  it('the fork does not, whatever its version', async () => {
    const caps = await read('2.0.11', ['order_create_v5']);
    expect(caps).toBeDefined();
    expect(caps).not.toHaveProperty('returnLines');
  });
});
