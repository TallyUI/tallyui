import { expect, it } from 'vitest';
import { priceRefund, type OrderRefundEnvelope, type OrderRefundPayload } from '@tallyui/core';
import { createWooRefundTransport, toWooStoreOrder, wooRefundQuote, wooRefundToStore, WooRefundBuildError } from '../index';
import type { WooRefundData } from './refund-wire';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const id = '019965af-0000-7000-8000-000000000003';
const registerId = '019965af-0000-7000-8000-000000000001', sessionId = '019965af-0000-7000-8000-000000000002';
const date = 'Tue, 22 Dec 2026 09:59:00 GMT';

type Rates = Array<[id: number, total: string]>;
/** Lines get the ids 41, 42 and so on. `rates` defaults to all the tax at rate 9. */
type Sold = { net: string; tax?: string; rates?: Rates; quantity?: number; name?: string; subtotal?: string };
/** Money given back before, written without the minus sign. Each entry is a refund of its own; `line: null` names no item.
 * `signed`: the amounts are sent exactly as written. */
type Given = { line?: number | null; quantity?: number; net: string; tax?: string; rates?: Rates | 'absent'; signed?: true };
type Charge = { net: string; tax?: string };
type Shop = { sold: Sold[]; total: string; given?: Given[]; currency?: string; shipping?: Charge[]; fees?: Charge[] };
type Chosen = Array<[line: number, quantity: number]>;
type Options = Partial<OrderRefundPayload> & { partQuantities?: boolean };

const rateRows = (tax: string, rates?: Rates) => (rates ?? (Number(tax) ? [[9, tax]] as Rates : [])).map(([rate, total]) => ({ id: rate, total, subtotal: total }));

function rawOrder({ sold, total, given = [], currency = 'USD', shipping = [], fees = [] }: Shop) {
  return { id: 11, currency, date_created_gmt: '2026-12-20T10:00:00', total, total_tax: '0', discount_total: '0', discount_tax: '0',
    payment_method: 'pos_card', payment_method_title: 'Card', refunds: given.map((_, i) => ({ id: 50 + i, total: '0' })),
    shipping_lines: shipping.map(({ net, tax = '0' }, i) => ({ id: 60 + i, method_title: 'Courier', total: net, total_tax: tax })),
    fee_lines: fees.map(({ net, tax = '0' }, i) => ({ id: 70 + i, name: 'Fee', total: net, total_tax: tax })),
    line_items: sold.map(({ net, tax = '0', rates, quantity = 1, name = 'Mug', subtotal = net }, i) => ({ id: 41 + i, name, quantity, subtotal,
      subtotal_tax: tax, total: net, total_tax: tax, taxes: rateRows(tax, rates) })) };
}

function connect(shop: Shop) {
  const calls: string[] = [];
  const refunds = (shop.given ?? []).map(({ line = 41, quantity = 0, net, tax = '0', rates, signed }, i) => {
    const minus = (text: string) => (Number(text) && !signed ? `-${text}` : text);
    return { id: 50 + i, parent_id: 11,
      amount: Math.abs(Number(net) + Number(tax)).toFixed(6), line_items: [{ id: 80 + i, quantity: quantity ? -quantity : 0, total: minus(net), total_tax: minus(tax),
        ...(rates === 'absent' ? {} : { taxes: rateRows(minus(tax), rates?.map(([rate, amount]) => [rate, minus(amount)])) }),
        meta_data: line === null ? [] : [{ key: '_refunded_item_id', value: String(line) }] }] };
  });
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    if (calls.at(-1) === `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`) return Response.json([rawOrder(shop)], { headers: { Date: date } });
    if (calls.at(-1) === `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=1`) return Response.json(refunds);
    throw Error('Unexpected request');
  };
  return { calls, context: { connectorId: 'woocommerce', baseUrl, headers: {}, fetch } };
}

const linesOf = (chosen: Chosen) => chosen.map(([line, quantity]) => ({ orderLineId: String(line), quantity, restock: true }));
const cents = (text: string) => Number(text.replace('.', ''));

function quote(shop: Shop, chosen: Chosen = [[41, 1]], { partQuantities, ...change }: Options = {}) {
  const selection = { orderId: '11', lines: linesOf(chosen), shippingMinor: 0, adjustmentMinor: 0, ...change };
  return wooRefundQuote(connect(shop).context, selection, { currency: shop.currency ?? 'USD', partQuantities });
}

/** Every wire built here is checked: its line amounts add up to the refund's amount (#3445). */
async function send(shop: Shop, totalMinor: number, chosen: Chosen = [[41, 1]], { partQuantities, ...change }: Options = {}) {
  const { context, calls } = connect(shop);
  const payload: OrderRefundPayload = { orderId: '11', clientRefundId: id, createdAt: '2026-12-22T10:00:00Z', registerId, sessionId, lines: linesOf(chosen),
    shippingMinor: 0, adjustmentMinor: 0, totalMinor, destination: 'original_method', reason: 'Damaged', ...change };
  try {
    const wire = await wooRefundToStore(context, payload, { currency: shop.currency ?? 'USD', partQuantities }) as unknown as WooRefundData;
    const parts = wire.body.line_items.flatMap(line => [line.refund_total, ...line.refund_tax.map(rate => rate.refund_total)]);
    expect(parts.reduce((sum, part) => sum + cents(part), 0)).toBe(cents(wire.body.amount));
    expect(cents(wire.body.amount)).toBe(totalMinor);
    return wire;
  } finally {
    expect(calls.filter(call => !call.startsWith('GET '))).toEqual([]);
  }
}

/** A line of the expected quote and of the expected body: net and tax in minor units, then the amounts sent. */
type Expected = { net: number; tax: number; sent: [net: string, ...rates: Rates]; by?: 'line' | 'order'; back?: number };
async function offers(shop: Shop, chosen: Chosen, expected: Expected[], options?: Options) {
  const totalMinor = expected.reduce((sum, { net, tax }) => sum + net + tax, 0);
  // The money of the refunds that name no item. These shops use two decimals wherever such a refund is given.
  const loose = (shop.given ?? []).reduce((sum, { line, net, tax = '0' }) => sum + (line === null ? Math.round((Number(net) + Number(tax)) * 100) : 0), 0);
  expect(await quote(shop, chosen, options)).toStrictEqual({ totalMinor, lines: expected.map(({ net, tax, by, back }, i) => ({
    orderLineId: String(chosen[i][0]), quantity: chosen[i][1], netMinor: net, taxMinor: tax, stockOnly: false, ...(by ? { loweredBy: by, refundedMinor: back } : {}) })),
    ...(loose ? { unnamedRefundedMinor: loose } : {}) });
  const wire = await send(shop, totalMinor, chosen, options);
  expect(wire.body.line_items).toStrictEqual(expected.map(({ sent: [net, ...rates] }, i) => ({ id: chosen[i][0], quantity: chosen[i][1], refund_total: net,
    refund_tax: rates.map(([rate, total]) => ({ id: rate, refund_total: total })) })));
  for (const other of [totalMinor - 1, totalMinor + 1]) await expect(send(shop, other, chosen, options)).rejects.toBeInstanceOf(WooRefundBuildError);
  return wire;
}
/** The quote and a send of `totalMinor` are both refused with the same words. */
async function refuses(shop: Shop, chosen: Chosen, totalMinor: number, message: string, options?: Options) {
  await expect(quote(shop, chosen, options)).rejects.toMatchObject({ name: 'WooRefundBuildError', message });
  await expect(send(shop, totalMinor, chosen, options)).rejects.toMatchObject({ name: 'WooRefundBuildError', message });
}
const partLeft = (left: string) => `The store has already refunded part of the money for "Mug". ${left} is left for it. Refund the rest in your store.`;
const allGone = 'The store has already refunded all the money for "Mug".';
const exceeds = 'The refund exceeds the amount left on the order.';
const mismatch = 'The refund amount does not match the selected items.';

const mug: Sold = { net: '10.000000', tax: '2.000000' }, cup: Sold = { net: '5.000000', tax: '1.000000', name: 'Cup' };
const pair: Sold = { net: '20.000000', tax: '4.000000', quantity: 2 };
const some: Given = { net: '3.000000', tax: '0.600000' };
/** Money for no item: only the order's own limit holds it. */
const loose = (net: string): Given => ({ line: null, net });
const one: Chosen = [[41, 1]], both: Chosen = [[41, 1], [42, 1]];
const limited: Shop = { sold: [mug], total: '12.000000', given: [some] };

it('Q1 nothing given back: the share, and the wire as before', async () => {
  const shop = { sold: [mug], total: '12.000000' };
  await offers(shop, one, [{ net: 1000, tax: 200, sent: ['10.00', [9, '2.00']] }]);
  expect(JSON.stringify(await send(shop, 1200))).toBe(JSON.stringify({
    format: 'woo-refund-1', orderId: '11', currency: 'USD', totalMinor: 1200, payments: [], gateway: { methodId: 'pos_card', name: 'Card', cash: false },
    knownRefundIds: [], storeTime: Date.parse(date), body: {
      amount: '12.00', reason: 'Damaged', refund_destination: 'original_method', api_refund: true, api_restock: true,
      line_items: [{ id: 41, quantity: 1, refund_total: '10.00', refund_tax: [{ id: 9, refund_total: '2.00' }] }],
      meta_data: [{ key: '_wcpos_register', value: registerId }, { key: '_wcpos_session', value: sessionId }] },
  }));
});

it('Q2 part of the money given back without a quantity: what is left', async () => {
  const { body } = await offers(limited, one, [{ net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 360 }]);
  expect(body.amount).toBe('8.40');
});

it('Q3 the share of the first unit still fits', async () => {
  await offers({ sold: [pair], total: '24.000000', given: [some] }, one, [{ net: 1000, tax: 200, sent: ['10.00', [9, '2.00']] }]);
});

it('Q4 the second unit gets what is left', async () => {
  await offers({ sold: [pair], total: '24.000000', given: [some, { net: '10.000000', tax: '2.000000', quantity: 1 }] }, one,
    [{ net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 1560 }]);
});

it('Q5 part quantities', async () => {
  const rope: Sold = { net: '24.980000', quantity: 2.5 }, part = { partQuantities: true };
  await offers({ sold: [rope], total: '24.980000', given: [{ net: '5.000000' }] }, [[41, 2.5]], [{ net: 1998, tax: 0, sent: ['19.98'], by: 'line', back: 500 }], part);
  await offers({ sold: [rope], total: '24.980000', given: [{ net: '5.000000' }, { net: '5.000000', quantity: 0.5 }] }, [[41, 2]],
    [{ net: 1498, tax: 0, sent: ['14.98'], by: 'line', back: 1000 }], part);
});

const twoRates: Sold = { ...mug, rates: [[9, '1.500000'], [3, '0.500000']] };
it.each<[string, Sold, Given, Expected]>([
  ['no tax', { net: '10.000000' }, { net: '3.000000' }, { net: 700, tax: 0, sent: ['7.00'], by: 'line', back: 300 }],
  ['one rate', mug, { net: '3.000000', tax: '0.500000' }, { net: 700, tax: 150, sent: ['7.00', [9, '1.50']], by: 'line', back: 350 }],
  ['two rates, given back in proportion', twoRates, { net: '4.000000', tax: '0.800000', rates: [[9, '0.600000'], [3, '0.200000']] },
    { net: 600, tax: 120, sent: ['6.00', [9, '0.90'], [3, '0.30']], by: 'line', back: 480 }],
  ['two rates, given back at one of them', twoRates, { net: '4.000000', tax: '0.500000', rates: [[9, '0.500000']] },
    { net: 600, tax: 150, sent: ['6.00', [9, '1.00'], [3, '0.50']], by: 'line', back: 450 }],
  ['two rates, one of them given back in full', twoRates, { net: '4.000000', tax: '0.500000', rates: [[3, '0.500000']] },
    { net: 600, tax: 150, sent: ['6.00', [9, '1.50']], by: 'line', back: 450 }],
  ['two rates, and no money at a rate the line does not have (M14)', twoRates, { net: '4.000000', tax: '0.500000', rates: [[9, '0.500000'], [99, '0.000000']] },
    { net: 600, tax: 150, sent: ['6.00', [9, '1.00'], [3, '0.50']], by: 'line', back: 450 }],
  ['two rates that are a minor unit short of the tax by rounding', twoRates, { net: '4.000000', tax: '0.800000', rates: [[9, '0.600000'], [3, '0.190000']] },
    { net: 600, tax: 120, sent: ['6.00', [9, '0.89'], [3, '0.31']], by: 'line', back: 480 }],
])('Q6 %s', async (_, sold, given, expected) => {
  await offers({ sold: [sold], total: '12.000000', given: [given] }, one, [expected]);
});

it.each<[string, Rates | 'absent']>([
  ['no rates', 'absent'],
  ['an empty list of rates', []],
  ['a rate the line does not have', [[9, '0.600000'], [99, '0.200000']]],
  ['more at a rate than was sold', [[3, '0.800000']]],
  ['rates that do not add up to the tax (M13)', [[9, '0.300000'], [3, '0.100000']]],
  ['rates just outside the rounding', [[9, '0.600000'], [3, '0.189999']]],
  ['a rate that cannot be read', [[9, '0.600000'], [3, '?']]],
])('Q7 two rates and an earlier refund with %s', async (_, rates) => {
  await refuses({ sold: [twoRates], total: '12.000000', given: [{ net: '4.000000', tax: '0.800000', rates }] }, one, 720, partLeft('7.20 USD'));
});

it('Q8 two rates, lowered by the order only: over the sold rates', async () => {
  await offers({ sold: [twoRates], total: '12.000000', given: [loose('11.000000')] }, one,
    [{ net: 0, tax: 100, sent: ['0.00', [9, '0.75'], [3, '0.25']], by: 'order', back: 0 }]);
});

it('Q9 only the net was given back: the tax is left', async () => {
  await offers({ sold: [mug], total: '12.000000', given: [{ net: '10.000000' }] }, one, [{ net: 0, tax: 200, sent: ['0.00', [9, '2.00']], by: 'line', back: 1000 }]);
});

it('Q10 more net given back than was sold', async () => {
  const shop = { sold: [mug], total: '12.000000', given: [{ net: '11.000000' }] };
  for (const totalMinor of [100, 1200]) await refuses(shop, one, totalMinor, partLeft('1.00 USD'));
});

it.each(['2.000000', '2.400000'])('Q11 all the money given back, tax %s', async tax => {
  await refuses({ sold: [mug], total: '30.000000', given: [{ net: '10.000000', tax }] }, one, 1200, allGone);
  await refuses({ sold: [mug], total: '12.000000', given: [{ net: '10.000000', tax }] }, one, 1200, allGone);
});

it('Q12 one minor unit short of the limit, and at it', async () => {
  const share: Expected = { net: 1000, tax: 200, sent: ['10.00', [9, '2.00']] };
  await offers({ sold: [pair], total: '30.000000', given: [{ net: '10.000000', tax: '2.000000' }] }, one, [share]);
  await offers({ sold: [pair], total: '30.000000', given: [{ net: '10.000000', tax: '2.010000' }] }, one, [{ net: 1000, tax: 199, sent: ['10.00', [9, '1.99']], by: 'line', back: 1201 }]);
  // A returned quantity allows one minor unit for the net and one for the rate.
  await offers({ sold: [pair], total: '30.000000', given: [{ net: '10.010000', tax: '2.010000', quantity: 1 }] }, one, [share]);
  await offers({ sold: [pair], total: '30.000000', given: [{ net: '10.020000', tax: '2.010000', quantity: 1 }] }, one, [{ net: 998, tax: 199, sent: ['9.98', [9, '1.99']], by: 'line', back: 1203 }]);
});

it('Q13 a discounted line', async () => {
  await offers({ sold: [{ net: '8.000000', tax: '1.600000', subtotal: '10.000000' }], total: '9.600000', given: [some] }, one,
    [{ net: 500, tax: 100, sent: ['5.00', [9, '1.00']], by: 'line', back: 360 }]);
});

it('Q14 whole yen and three digits', async () => {
  await offers({ currency: 'JPY', sold: [{ net: '1000', tax: '100' }], total: '1100', given: [{ net: '400', tax: '40' }] }, one,
    [{ net: 600, tax: 60, sent: ['600', [9, '60']], by: 'line', back: 440 }]);
  await offers({ currency: 'KWD', sold: [{ net: '1.200000', tax: '0.200000' }], total: '1.400000', given: [{ net: '0.001000' }] }, one,
    [{ net: 1199, tax: 200, sent: ['1.199', [9, '0.200']], by: 'line', back: 1 }]);
});

it('Q15 one of two lines is lowered', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [some] }, both,
    [{ net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 360 }, { net: 500, tax: 100, sent: ['5.00', [9, '1.00']] }]);
});

const netsFirst: Expected[] = [{ net: 400, tax: 200, sent: ['4.00', [9, '2.00']], by: 'order', back: 0 }, { net: 200, tax: 100, sent: ['2.00', [9, '1.00']], by: 'order', back: 0 }];
it('Q16 the order has less left than all its lines: nets first', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [loose('9.000000')] }, both, netsFirst);
});

it('Q17 the order has less left than the taxes', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [loose('16.500000')] }, both,
    [{ net: 0, tax: 100, sent: ['0.00', [9, '1.00']], by: 'order', back: 0 }, { net: 0, tax: 50, sent: ['0.00', [9, '0.50']], by: 'order', back: 0 }]);
});

it('Q18 both limits: the cut of the order comes on top', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [some, loose('4.400000')] }, both,
    [{ net: 443, tax: 140, sent: ['4.43', [9, '1.40']], by: 'order', back: 360 }, { net: 317, tax: 100, sent: ['3.17', [9, '1.00']], by: 'order', back: 0 }]);
  await offers({ sold: [mug, cup], total: '18.000000', given: [{ net: '10.000000' }, loose('3.000000')] }, both,
    [{ net: 0, tax: 200, sent: ['0.00', [9, '2.00']], by: 'line', back: 1000 }, { net: 200, tax: 100, sent: ['2.00', [9, '1.00']], by: 'order', back: 0 }]);
});

it('Q19 money given back for no item: only the order holds it', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [loose('3.000000')] }, one, [{ net: 1000, tax: 200, sent: ['10.00', [9, '2.00']] }]);
  await offers({ sold: [mug, cup], total: '18.000000', given: [loose('8.000000')] }, one, [{ net: 800, tax: 200, sent: ['8.00', [9, '2.00']], by: 'order', back: 0 }]);
});

const giftCard: Shop = { sold: [mug, cup], total: '9.000000' };
it('Q20 a gift card paid part and an item stays: refused', async () => {
  for (const totalMinor of [900, 1200]) await refuses(giftCard, one, totalMinor, exceeds);
});

it('Q21 a gift card paid part and every item comes back: all that is left', async () => {
  await offers(giftCard, both, netsFirst);
});

it('Q22 part of the items, with less left than they cost', async () => {
  await offers({ sold: [mug, cup], total: '18.000000', given: [loose('10.000000')] }, one, [{ net: 600, tax: 200, sent: ['6.00', [9, '2.00']], by: 'order', back: 0 }]);
  // The rounding of one minor unit per line does not make it a gift card; one more does.
  await offers({ sold: [mug, cup], total: '17.980000', given: [loose('10.000000')] }, one, [{ net: 598, tax: 200, sent: ['5.98', [9, '2.00']], by: 'order', back: 0 }]);
  await refuses({ sold: [mug, cup], total: '17.970000', given: [loose('10.000000')] }, one, 797, exceeds);
});

it('Q23 an order rounded down: the line amounts add up to the refund, with and without a quote', async () => {
  const shop = { sold: [{ net: '15.000000' }], total: '14.990000' };
  expect((await send(shop, 1499)).body).toMatchObject({ amount: '14.99', line_items: [{ refund_total: '14.99' }] });
  await offers(shop, one, [{ net: 1499, tax: 0, sent: ['14.99'], by: 'order', back: 0 }]);
});

it('Q24 nothing left on the order', async () => {
  await refuses({ sold: [mug], total: '12.000000', given: [loose('12.000000')] }, one, 1200, exceeds);
  await refuses({ sold: [mug], total: '12.000000', given: [loose('13.000000')] }, one, 1200, exceeds);
});

const exchange: Shop = { sold: [{ net: '45.000000', quantity: 3 }, { net: '-5.000000', quantity: -1, name: 'Cap' }], total: '40.000000' };
it('Q25 an exchange order: the share of the sold item', async () => {
  await offers(exchange, one, [{ net: 1500, tax: 0, sent: ['15.00'] }]);
});

it('Q26 an exchange order with less left than the items cost', async () => {
  await offers({ ...exchange, given: [{ net: '15.000000', quantity: 1 }] }, [[41, 2]], [{ net: 2500, tax: 0, sent: ['25.00'], by: 'order', back: 1500 }]);
});

it('Q26b an exchange order, an item stays: the returned item counts with its minus sign', async () => {
  await offers({ ...exchange, given: [loose('15.000000')] }, [[41, 2]], [{ net: 2500, tax: 0, sent: ['25.00'], by: 'order', back: 0 }]);
});

it('Q27 a free item beside a lowered one goes back to stock with no money', async () => {
  const { body } = await offers({ sold: [mug, { net: '0.000000' }], total: '12.000000', given: [some] }, both,
    [{ net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 360 }, { net: 0, tax: 0, sent: ['0.00'] }]);
  expect(body.api_restock).toBe(true);
});

it('Q28 a refund between the quote and the send: refused with what is left now', async () => {
  const { totalMinor } = await quote({ ...limited, given: [] });
  await expect(send(limited, totalMinor)).rejects.toMatchObject({ field: 'lines', message: partLeft('8.40 USD') });
  const quoted = await quote(limited);
  await expect(send({ ...limited, given: [some, { net: '1.000000' }] }, quoted.totalMinor)).rejects.toMatchObject({ field: 'lines', message: partLeft('7.40 USD') });
});

it('Q29 the earlier refund was deleted in between: refused', async () => {
  const { totalMinor } = await quote(limited);
  await expect(send({ ...limited, given: [] }, totalMinor)).rejects.toMatchObject({ field: 'totalMinor', message: mismatch });
});

it('Q30 the share of a limited line sent without a quote: refused as before', async () => {
  await expect(send(limited, 1200)).rejects.toMatchObject({ field: 'lines', message: partLeft('8.40 USD') });
});

it('Q31 a resend after a lost answer posts the stored wire and works nothing out again', async () => {
  const wire = await send(limited, 840);
  const envelope = JSON.parse(JSON.stringify({ id, type: 'order.refund', version: 1, createdAt: '2026-12-22T10:00:00Z', deviceId: 'd', attempt: 1, payload: wire })) as OrderRefundEnvelope;
  const posts: Array<{ route: string; key: string | null; body: unknown }> = [];
  const transport = createWooRefundTransport({ baseUrl, getHeaders: () => ({}), fetch: async (url, init) => {
    posts.push({ route: `${init?.method} ${url}`, key: new Headers(init?.headers).get('X-WCPOS-Idempotency-Key'), body: init?.body });
    throw new TypeError('Failed to fetch');
  } });
  await transport.send([envelope]);
  await transport.send([{ ...envelope, attempt: 2 }]);
  const post = { route: `POST ${baseUrl}/orders/11/refunds`, key: id, body: JSON.stringify(wire.body) };
  expect(posts).toStrictEqual([post, post]);
});

it('Q32 the same figures for cash and for the original method', async () => {
  const { totalMinor } = await quote(limited);
  const cash = await send(limited, totalMinor, one, { destination: 'cash' }), original = await send(limited, totalMinor);
  expect(cash.body).toMatchObject({ refund_destination: 'cash', api_refund: false });
  expect(cash.body.line_items).toStrictEqual(original.body.line_items);
  expect(cash.body.amount).toBe(original.body.amount);
});

it.each<[string, Options, string]>([
  ['shipping', { shippingMinor: 1 }, 'Shipping cannot be refunded here.'],
  ['an adjustment', { adjustmentMinor: -1 }, 'Refund adjustments are not supported.'],
  ['cash rounding', { cashRoundingMinor: 1 }, 'The cash rounding does not match what is left of it on the order.'],
  ['no lines', { lines: [] }, 'Select at least one item to refund.'],
  ['mixed restocking', { lines: [...linesOf(one), { orderLineId: '42', quantity: 1, restock: false }] }, 'Refund restocked items and items that are not restocked separately.'],
  ['a quantity no longer there', { lines: linesOf([[41, 2]]) }, 'Select each item once and enter a whole quantity still available for refund.'],
])('Q33 %s is refused in the words of the send', async (_, change, message) => {
  await refuses({ sold: [mug, cup], total: '18.000000' }, one, 600, message, change);
});

it('Q33 a free item alone gives no money back', async () => {
  await expect(quote({ sold: [mug, { net: '0.000000' }], total: '12.000000' }, [[42, 1]])).rejects.toMatchObject({ field: 'totalMinor', message: 'The refund must be more than zero.' });
});

it('Q34a two items of 5.015 on an order of 10.03', async () => {
  const half: Sold = { net: '5.015000' };
  await offers({ sold: [half, half], total: '10.030000' }, both, [{ net: 501, tax: 0, sent: ['5.01'], by: 'order', back: 0 }, { net: 502, tax: 0, sent: ['5.02'] }]);
});

it('Q34b half of 0.29 and 2.016 after the other half was given back as money', async () => {
  await offers({ sold: [{ net: '0.290000', tax: '2.016000', quantity: 2 }], total: '2.306000', given: [{ net: '0.145000', tax: '1.008000' }] }, one,
    [{ net: 14, tax: 101, sent: ['0.14', [9, '1.01']], by: 'line', back: 116 }]);
});

const bigMug: Sold = { net: '100.000000' }, bigCup: Sold = { net: '10.000000', name: 'Cup' };
const taxed: Sold[] = [{ ...bigMug, tax: '20.000000' }, { ...bigCup, tax: '2.000000' }];
const courier: Charge = { net: '40.000000' }, taxedCourier: Charge = { net: '40.000000', tax: '8.000000' };
it.each<[string, Shop, number[]]>([
  ['G1 shipping', { sold: [bigMug, bigCup], shipping: [courier], total: '110.000000', given: [loose('40.000000')] }, [7000, 10000]],
  ['G2 a fee', { sold: [bigMug, bigCup], fees: [courier], total: '110.000000', given: [loose('40.000000')] }, [7000, 10000]],
  ['G3 shipping with tax', { sold: taxed, shipping: [taxedCourier], total: '174.000000', given: [loose('60.000000')] }, [11400, 12000]],
  ['G4 a fee with tax', { sold: taxed, fees: [taxedCourier], total: '174.000000', given: [loose('60.000000')] }, [11400, 12000]],
  ['G5 shipping, and a negative fee that can be the gift card', { sold: [bigMug, bigCup], shipping: [courier], fees: [{ net: '-20.000000' }], total: '130.000000',
    given: [loose('40.000000')] }, [9000, 10000]],
  ['G8 shipping, one minor unit past the rounding', { sold: [mug, cup], shipping: [{ net: '5.000000' }], total: '22.960000', given: [loose('15.000000')] }, [796, 1200]],
  ['G17 two shipping rows and two fees', { sold: [bigMug, bigCup], shipping: [{ net: '20.000000' }, { net: '20.000000' }], fees: [{ net: '10.000000' }, { net: '10.000000' }],
    total: '160.000000', given: [loose('70.000000')] }, [9000, 10000]],
])('%s does not hide that a gift card paid part: refused', async (_, shop, totals) => {
  for (const totalMinor of totals) await refuses(shop, one, totalMinor, exceeds);
});

it('G6 shipping and a fee without a gift card: what is left on the order', async () => {
  await offers({ sold: taxed, shipping: [taxedCourier], fees: [{ net: '5.000000', tax: '1.000000' }], total: '186.000000', given: [loose('80.000000')] }, one,
    [{ net: 8600, tax: 2000, sent: ['86.00', [9, '20.00']], by: 'order', back: 0 }]);
});

it('G7 the rounding of one minor unit counts for the shipping row too', async () => {
  await offers({ sold: [mug, cup], shipping: [{ net: '5.000000' }], total: '22.970000', given: [loose('15.000000')] }, one,
    [{ net: 597, tax: 200, sent: ['5.97', [9, '2.00']], by: 'order', back: 0 }]);
});

it('G18 the rounding of one minor unit counts for a fee too', async () => {
  await offers({ sold: [mug, cup], fees: [{ net: '5.000000' }], total: '22.970000', given: [loose('15.000000')] }, one,
    [{ net: 597, tax: 200, sent: ['5.97', [9, '2.00']], by: 'order', back: 0 }]);
});

it('G9 shipping, a gift card, and every item comes back: all that is left', async () => {
  await offers({ sold: [bigMug, bigCup], shipping: [courier], total: '110.000000', given: [loose('40.000000')] }, both,
    [{ net: 6364, tax: 0, sent: ['63.64'], by: 'order', back: 0 }, { net: 636, tax: 0, sent: ['6.36'], by: 'order', back: 0 }]);
});

it('G10 the rates of all earlier refunds count', async () => {
  const sold: Sold = { net: '30.000000', tax: '3.600000', rates: [[9, '2.700000'], [3, '0.900000']], quantity: 3 };
  const given: Given[] = [{ net: '10.000000', tax: '1.800000', rates: [[9, '1.800000']] }, { net: '10.000000', tax: '0.900000', rates: [[9, '0.900000']] }];
  await offers({ sold: [sold], total: '33.600000', given }, [[41, 3]], [{ net: 1000, tax: 90, sent: ['10.00', [3, '0.90']], by: 'line', back: 2270 }]);
});

it('G11 both limits: the tax goes over the rates left', async () => {
  await offers({ sold: [twoRates], total: '12.000000', given: [{ net: '4.000000', tax: '0.500000', rates: [[9, '0.500000']] }, loose('6.500000')] }, one,
    [{ net: 0, tax: 100, sent: ['0.00', [9, '0.67'], [3, '0.33']], by: 'order', back: 450 }]);
});

it.each<[string, string, Shop, Rates, Rates, Expected, string]>([
  ['G12 whole yen', 'JPY', { sold: [{ net: '1000', tax: '200', rates: [[9, '150.000000'], [3, '50.000000']] }], total: '1200', given: [{ net: '400', tax: '80' }] },
    [[9, '60'], [3, '19']], [[9, '60'], [3, '17']], { net: 600, tax: 120, sent: ['600', [9, '89'], [3, '31']], by: 'line', back: 480 }, '720 JPY'],
  ['G13 three digits', 'KWD', { sold: [{ net: '10.000000', tax: '2.000000', rates: [[9, '1.500000'], [3, '0.500000']] }], total: '12.000000',
    given: [{ net: '4.000000', tax: '0.800000' }] },
    [[9, '0.600000'], [3, '0.199000']], [[9, '0.600000'], [3, '0.198000']], { net: 6000, tax: 1200, sent: ['6.000', [9, '0.899'], [3, '0.301']], by: 'line', back: 4800 }, '7.200 KWD'],
])('%s: rates inside and outside the rounding', async (_, currency, shop, inside, outside, expected, left) => {
  const at = (rates: Rates): Shop => ({ ...shop, currency, given: [{ ...shop.given![0], rates }] });
  await offers(at(inside), one, [expected]);
  await refuses(at(outside), one, expected.net + expected.tax, partLeft(left));
});

it.each<[string, Sold, Given, Expected]>([
  ['one rate', mug, { net: '3.000000', tax: '0.600000' }, { net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 360 }],
  ['two rates', twoRates, { net: '4.000000', tax: '0.500000', rates: [[9, '0.500000']] },
    { net: 600, tax: 150, sent: ['6.00', [9, '1.00'], [3, '0.50']], by: 'line', back: 450 }],
  ['mixed signs', mug, { net: '-4.000000', tax: '0.500000' }, { net: 600, tax: 200, sent: ['6.00', [9, '2.00']], by: 'line', back: 350 }],
])('G14 a refund row with a positive amount counts as given back: %s', async (_, sold, given, expected) => {
  await offers({ sold: [sold], total: '12.000000', given: [{ ...given, signed: true }] }, one, [expected]);
});

it('G15 two limited lines and another total: the sentence of the first', async () => {
  const shop = { sold: [mug, cup], total: '18.000000', given: [some, { line: 42, net: '1.000000', tax: '0.200000' }] };
  await expect(send(shop, 1800, both)).rejects.toMatchObject({ field: 'lines', message: partLeft('8.40 USD') });
  await offers(shop, both, [{ net: 700, tax: 140, sent: ['7.00', [9, '1.40']], by: 'line', back: 360 }, { net: 400, tax: 80, sent: ['4.00', [9, '0.80']], by: 'line', back: 120 }]);
});

it('G16 more tax given back than was sold', async () => {
  for (const totalMinor of [850, 1200]) await refuses({ sold: [mug], total: '12.000000', given: [{ net: '1.000000', tax: '2.500000' }] }, one, totalMinor, partLeft('8.50 USD'));
});

it('never offers more than is left or than the share, and always builds what it offers', async () => {
  let seed = 20261228;
  const random = (max: number) => { // 0 to max, by a linear congruential generator.
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * (max + 1));
  };
  const text = (minor: number) => (minor / 100).toFixed(6);
  const seen = { offered: 0, refused: 0, line: 0, order: 0 };
  for (let run = 0; run < 700; run++) {
    const taxes: number[][] = [], given: Given[] = [];
    let gross = 0, back = 0;
    const sold = Array.from({ length: 1 + random(2) }, (): Sold => {
      const net = random(3000), row = Array.from({ length: random(2) }, () => 1 + random(400));
      const tax = row.reduce((sum, amount) => sum + amount, 0);
      taxes.push(row);
      gross += net + tax;
      return { net: text(net), tax: text(tax), quantity: 1 + random(2), rates: row.map((amount, i) => [3 + i, text(amount)]) };
    });
    for (let n = random(2); n > 0; n--) {
      const at = random(sold.length - 1), portion = random(3) / 4, net = Math.round(Number(sold[at].net) * 100 * portion);
      const row = taxes[at].map(amount => Math.round(amount * portion)), tax = row.reduce((sum, amount) => sum + amount, 0);
      const free = !given.some(({ line }) => line === 41 + at) && sold[at].quantity! > 1;
      given.push({ line: random(3) ? 41 + at : null, quantity: 0, net: text(net), tax: text(tax), rates: row.map((amount, i) => [3 + i, text(amount)]) });
      if (free && given.at(-1)!.line !== null) given.at(-1)!.quantity = random(1);
      back += net + tax;
    }
    const total = Math.max(1, gross + [0, 0, 500, -300, -1][random(4)]);
    const shop: Shop = { sold, given, total: text(total) };
    const chosen = sold.map((line, i): [number, number] => [41 + i, line.quantity! - given.filter(row => row.line === 41 + i).reduce((sum, row) => sum + row.quantity!, 0)])
      .filter((_, i) => i === 0 || random(2) > 0);
    let offer;
    try { offer = await quote(shop, chosen); } catch (error) {
      expect(error).toBeInstanceOf(WooRefundBuildError);
      seen.refused++;
      continue;
    }
    const earlier = given.filter(row => row.quantity).map(row => ({ lines: [{ orderLineId: String(row.line), quantity: row.quantity! }] }));
    const shares = priceRefund(toWooStoreOrder(rawOrder(shop)).lines, earlier, linesOf(chosen)).priced;
    expect(offer.totalMinor).toBeLessThanOrEqual(total - back);
    offer.lines.forEach((line, i) => {
      expect(line.netMinor).toBeGreaterThanOrEqual(0);
      expect(line.taxMinor).toBeGreaterThanOrEqual(0);
      expect(line.netMinor).toBeLessThanOrEqual(shares[i].netMinor);
      expect(line.taxMinor).toBeLessThanOrEqual(shares[i].taxMinor);
      expect(line.loweredBy !== undefined).toBe(line.netMinor + line.taxMinor < shares[i].netMinor + shares[i].taxMinor);
      if (line.loweredBy) seen[line.loweredBy]++;
    });
    await send(shop, offer.totalMinor, chosen);
    seen.offered++;
  }
  // The runs reach every kind of answer.
  expect(Math.min(seen.offered, seen.refused, seen.line, seen.order)).toBeGreaterThan(30);
});
