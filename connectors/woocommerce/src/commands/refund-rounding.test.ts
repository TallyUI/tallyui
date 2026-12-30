import { expect, it } from 'vitest';
import type { OrderRefundEnvelope, OrderRefundPayload } from '@tallyui/core';
import { createWooRefundTransport, wooRefundQuote, wooRefundToStore, type WooRefundQuote } from '../index';
import type { WooRefundData } from './refund-wire';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const registerId = '019965af-0000-7000-8000-000000000001', sessionId = '019965af-0000-7000-8000-000000000002';

/** With `tax` it is the tax sold, all at rate 1. */
type Sold = [quantity: number, net: string, tax?: string];
type Fee = Record<string, unknown> | null;
/** An earlier refund as the store shows it. `lines` is [order line, quantity given back, money given back, its tax at rate 1]. `fees` is
 * [order fee, the total as the store writes it, its tax], or the raw `fee_lines`; 'absent' leaves it out. `shipping` is the shipping given
 * back; without it the list is left out. Money given back on a line sold below 0 is below 0. */
type Given = { amount: string; shipping?: string; lines?: Array<[number, number, string, string?]>; fees?: Array<[unknown, string, string?]> | 'absent' | { raw: unknown } };
/** Lines get the ids 41, 42 and so on, fees 70, 71 and so on, refunds 50, 51 and so on. */
type Shop = { sold: Sold[]; fees?: Fee[]; total: string; given?: Given[]; currency?: string; shipping?: string };
type Chosen = Array<[line: number, quantity: number]>;
type SentLine = WooRefundData['body']['line_items'][number];

/** The fee as our till writes it. */
const rounding = (total: string, change: Record<string, unknown> = {}): Fee =>
  ({ name: 'Rounding', total, total_tax: '0.000000', tax_status: 'none', tax_class: '', meta_data: [], ...change });
const minus = (text: string) => text.startsWith('-') ? text.slice(1) : `-${text}`;
const named = (value: unknown) => [{ key: '_refunded_item_id', value }];

function connect({ sold, fees = [], total, given = [], currency = 'USD', shipping }: Shop) {
  const calls: string[] = [];
  const taxes = sold.flatMap(([, , tax]) => tax ?? []);
  const order = { id: 11, currency, date_created_gmt: '2026-12-20T10:00:00', total, total_tax: taxes.length ? taxes.reduce((sum, tax) => sum + Number(tax), 0).toFixed(6) : '0', discount_total: '0', discount_tax: '0',
    payment_method: 'pos_cash', payment_method_title: 'Cash', refunds: given.map((_, i) => ({ id: 50 + i, total: '0' })),
    shipping_lines: shipping ? [{ id: 60, method_title: 'Courier', total: shipping, total_tax: '0' }] : [],
    fee_lines: fees.map((fee, i) => fee && { id: 70 + i, ...fee }),
    line_items: sold.map(([quantity, net, tax], i) => ({ id: 41 + i, name: 'Mug', quantity, subtotal: net, subtotal_tax: tax ?? '0', total: net, total_tax: tax ?? '0',
      taxes: tax ? [{ id: 1, total: tax, subtotal: tax }] : [] })) };
  const refunds = given.map(({ amount, shipping: sent, lines = [], fees: back = [] }, i) => ({ id: 50 + i, parent_id: 11, amount,
    line_items: lines.map(([line, quantity, net, tax]) => ({ quantity: -quantity, total: minus(net), total_tax: tax ? `-${tax}` : '0',
      taxes: tax ? [{ id: 1, total: `-${tax}` }] : [], meta_data: named(String(line)) })),
    ...(sent ? { shipping_lines: [{ total: `-${sent}`, total_tax: '0', meta_data: named('60') }] } : {}),
    ...(back === 'absent' ? {} : { fee_lines: Array.isArray(back)
      ? back.map(([fee, feeTotal, tax = '0.000000']) => ({ name: 'Rounding', total: feeTotal, total_tax: tax, tax_status: 'none', meta_data: named(fee) })) : back.raw }) }));
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    if (calls.at(-1) === `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`) return Response.json([order]);
    if (calls.at(-1) === `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=1`) return Response.json(refunds);
    throw Error('Unexpected request');
  };
  return { calls, context: { connectorId: 'woocommerce', baseUrl, headers: {}, fetch } };
}

const select = (chosen: Chosen, cashRoundingMinor?: number) => ({ orderId: '11', shippingMinor: 0, adjustmentMinor: 0,
  lines: chosen.map(([line, quantity]) => ({ orderLineId: String(line), quantity, restock: true })), ...(cashRoundingMinor === undefined ? {} : { cashRoundingMinor }) });
const quote = (shop: Shop, chosen: Chosen, minor?: number) => wooRefundQuote(connect(shop).context, select(chosen, minor), { currency: shop.currency ?? 'USD' });
async function build(shop: Shop, chosen: Chosen, totalMinor: number, minor?: number) {
  const payload: OrderRefundPayload = { ...select(chosen, minor), clientRefundId: 'refund', createdAt: '2026-12-22T10:00:00Z', registerId, sessionId,
    totalMinor, destination: 'cash', reason: 'Damaged' };
  return await wooRefundToStore(connect(shop).context, payload, { currency: shop.currency ?? 'USD' }) as unknown as WooRefundData;
}
const send = async (...args: Parameters<typeof build>) => (await build(...args)).body;

const item = (id: number, quantity: number, refund_total: string): SentLine => ({ id, quantity, refund_total, refund_tax: [] });
const fee = (id: number, refund_total: string) => item(id, 0, refund_total);
const cents = (text: string) => Number(text.replace('.', ''));

/** The quote and the send agree. `sent` is the whole `line_items`, the chosen items first. */
async function gives(shop: Shop, chosen: Chosen, minor: number | undefined, sent: SentLine[], amount: string, lowered: Partial<WooRefundQuote['lines'][number]> = {},
  told: Pick<WooRefundQuote, 'unnamedRefundedMinor' | 'unsettledDeductionMinor'> = {}) {
  expect(sent.reduce((sum, line) => sum + cents(line.refund_total), 0)).toBe(cents(amount));
  expect(await quote(shop, chosen, minor)).toStrictEqual({ totalMinor: cents(amount), lines: chosen.map(([line, quantity], i) =>
    ({ orderLineId: String(line), quantity, netMinor: cents(sent[i].refund_total), taxMinor: 0, stockOnly: false, ...lowered })), ...told });
  const body = await send(shop, chosen, cents(amount), minor);
  expect(body.line_items).toStrictEqual(sent);
  expect(body.amount).toBe(amount);
  for (const other of [cents(amount) - 1, cents(amount) + 1]) await expect(send(shop, chosen, other, minor)).rejects.toMatchObject({ field: 'totalMinor' });
}
/** The quote and the send are both refused, by the same field. */
async function refuses(shop: Shop, chosen: Chosen, minor: number, field = 'cashRoundingMinor', totalMinor = 1003 + minor) {
  const message = { cashRoundingMinor: 'The cash rounding does not match what is left of it on the order.',
    refunds: 'The store could not show all earlier refunds for this order.', totalMinor: 'The refund must be more than zero.' }[field];
  await expect(quote(shop, chosen, minor)).rejects.toMatchObject({ name: 'WooRefundBuildError', field, message });
  await expect(send(shop, chosen, totalMinor, minor)).rejects.toMatchObject({ name: 'WooRefundBuildError', field, message });
}

const down: Shop = { sold: [[2, '10.020000']], fees: [rounding('-0.020000')], total: '10.000000' };
const up: Shop = { sold: [[1, '10.030000']], fees: [rounding('0.020000')], total: '10.050000' };
const one: Chosen = [[41, 1]], both: Chosen = [[41, 2]];
const byOrder = { loweredBy: 'order', refundedMinor: 0 } as const;

it('CR1 rounded down: the fee line takes the rounding off', async () => {
  await gives(down, both, -2, [item(41, 2, '10.02'), fee(70, '-0.02')], '10.00');
});

it('CR2 rounded up: the fee line hands the rounding back', async () => {
  await gives(up, one, 2, [item(41, 1, '10.03'), fee(70, '0.02')], '10.05');
});

it('CR3 rounded up, no rounding asked for: as before', async () => {
  for (const minor of [undefined, 0]) await gives(up, one, minor, [item(41, 1, '10.03')], '10.03');
});

it('CR4 rounded down, no rounding asked for: as before, off the line', async () => {
  for (const minor of [undefined, 0]) await gives(down, both, minor, [item(41, 2, '10.00')], '10.00', byOrder);
});

it('CR5 an item stays with the customer: refused', async () => {
  await refuses(down, one, -2, undefined, 499);
});

it.each([1, 3, -2])('CR6 a rounding of %i where 2 is left: refused', async minor => {
  await refuses(up, one, minor);
});

it.each([70, '70'])('CR7 the rounding was handed back before, by id %j: refused', async id => {
  await refuses({ ...up, given: [{ amount: '0.020000', fees: [[id, '-0.020000']] }] }, one, 2);
});

it('CR8 rounded up, the last of two items', async () => {
  await gives({ ...up, sold: [[2, '10.030000']], given: [{ amount: '5.020000', lines: [[41, 1, '5.020000']] }] }, one, 2,
    [item(41, 1, '5.01'), fee(70, '0.02')], '5.03');
});

it('CR9 rounded down, the last of two items', async () => {
  await gives({ ...down, given: [{ amount: '5.010000', lines: [[41, 1, '5.010000']] }] }, one, -2, [item(41, 1, '5.01'), fee(70, '-0.02')], '4.99');
});

it('CR10 a fee called Rounding that holds tax: refused', async () => {
  await refuses({ ...up, fees: [rounding('0.020000', { total_tax: '0.010000' })], total: '10.060000' }, one, 2);
});

it('CR11 a fee of another name: refused', async () => {
  await refuses({ ...up, fees: [rounding('0.020000', { name: 'Service' })] }, one, 2);
});

const marked = (value: unknown) => rounding('0.020000', { name: 'Arrondi', meta_data: [null, { key: '_woocommerce_pos_data', value }] });
it.each([['a JSON text', '{"rounding":true}'], ['an object', { rounding: true }]])('CR12 a translated fee that WCPOS marked with %s', async (_, value) => {
  await gives({ ...up, fees: [marked(value)] }, one, 2, [item(41, 1, '10.03'), fee(70, '0.02')], '10.05');
});

it('CR13 two rounding fees: a line for each', async () => {
  await gives({ sold: [[1, '10.040000']], fees: [rounding('0.020000'), rounding('-0.010000')], total: '10.050000' }, one, 1,
    [item(41, 1, '10.04'), fee(70, '0.02'), fee(71, '-0.01')], '10.05');
});

it('CR14 a gift card paid part: the item is lowered, the rounding is not', async () => {
  await gives({ ...up, fees: [rounding('-5.000000', { name: 'Gift card' }), rounding('0.020000')], total: '5.050000' }, one, 2,
    [item(41, 1, '5.03'), fee(71, '0.02')], '5.05', byOrder);
});

it('CR15 the rounding takes all the money: refused', async () => {
  await refuses({ sold: [[1, '0.020000']], fees: [rounding('-0.020000')], total: '0.000000' }, one, -2, 'totalMinor', 1);
});

it('CR16 the shipping stays with the store', async () => {
  await gives({ sold: [[1, '10.000000']], fees: [rounding('0.020000')], shipping: '5.000000', total: '15.020000' }, one, 2,
    [item(41, 1, '10.00'), fee(70, '0.02')], '10.02');
});

it('CR17 whole yen', async () => {
  await gives({ sold: [[1, '1003']], fees: [rounding('2')], total: '1005', currency: 'JPY' }, one, 2, [item(41, 1, '1003'), fee(70, '2')], '1005');
});

it('CR18 money given back before for no item comes off the item', async () => {
  await gives({ ...up, given: [{ amount: '0.020000' }] }, one, 2, [item(41, 1, '10.01'), fee(70, '0.02')], '10.03', byOrder, { unnamedRefundedMinor: 2 });
});

it('CR23 more was given back on the fee than it held: refused', async () => {
  await refuses({ ...up, given: [{ amount: '0.020000', fees: [[70, '-0.020000']] }, { amount: '0.010000', fees: [[70, '-0.010000']] }] }, one, -1);
});

it('CR24 an earlier refund added to the fee: refused', async () => {
  await refuses({ ...up, given: [{ amount: '0.000000', fees: [[70, '0.020000']] }] }, one, 4);
});

it('CR21 an earlier refund without readable fees: refused only when rounding is asked for', async () => {
  for (const fees of ['absent', { raw: null }, { raw: 'none' }] as const) {
    const shop: Shop = { ...up, sold: [[2, '10.030000']], given: [{ amount: '5.020000', lines: [[41, 1, '5.020000']], fees }] };
    await gives(shop, one, undefined, [item(41, 1, '5.01')], '5.01');
    await refuses(shop, one, 2, 'refunds', 503);
  }
});

it.each<[string, unknown[]]>([
  ['no row', [null]], ['no meta', [{ total: '-0.020000' }]], ['another meta', [{ total: '-0.020000', meta_data: [{ key: 'size', value: 'L' }] }]],
  ['an empty id', [{ total: '-0.020000', meta_data: named('') }]], ['an id of 0', [{ total: '-0.020000', meta_data: named(0) }]],
  ['no total', [{ meta_data: named(70) }]],
])('an earlier fee row with %s: refused only when rounding is asked for', async (_, raw) => {
  const shop: Shop = { ...up, given: [{ amount: '0.020000', fees: { raw } }] };
  await gives(shop, one, undefined, [item(41, 1, '10.03')], '10.03', {}, { unnamedRefundedMinor: 2 });
  await refuses(shop, one, 2, 'refunds');
});

it('an earlier refund of another fee does not count, readable or not', async () => {
  const shop: Shop = { ...up, fees: [rounding('0.020000'), rounding('1.000000', { name: 'Service' })], total: '11.050000' };
  for (const [total, told] of [['-1.000000', {}], ['?', { unnamedRefundedMinor: 100 }]] as const) {
    await gives({ ...shop, given: [{ amount: '1.000000', fees: [[71, total]] }] }, one, 2, [item(41, 1, '10.03'), fee(70, '0.02')], '10.05', {}, told);
  }
});

it('part of the rounding was handed back before: the rest', async () => {
  const shop: Shop = { ...up, given: [{ amount: '0.010000', fees: [[70, '-0.010000']] }] };
  await gives(shop, one, 1, [item(41, 1, '10.03'), fee(70, '0.01')], '10.04');
  await refuses(shop, one, 2);
});

it('a fee with nothing left gets no line', async () => {
  await gives({ sold: [[1, '10.030000']], fees: [rounding('0.010000'), rounding('0.020000')], total: '10.060000',
    given: [{ amount: '0.010000', fees: [[70, '-0.010000']] }] }, one, 2, [item(41, 1, '10.03'), fee(71, '0.02')], '10.05');
});

it.each<[string, Fee]>([
  ['is not marked', marked('{"rounding":false}')], ['has a mark that is not JSON', marked('{rounding')], ['has an empty mark', marked('null')],
  ['is called Rounding but taxable', rounding('0.020000', { tax_status: 'taxable' })], ['has no id', rounding('0.020000', { id: 0 })], ['is no row', null],
])('a fee that %s is not the rounding: refused', async (_, row) => {
  await refuses({ ...up, fees: [row] }, one, 2);
});

it.each([0.5, NaN, Infinity])('a rounding of %d is refused without a request', async minor => {
  const { context, calls } = connect(up);
  await expect(wooRefundQuote(context, select(one, minor), { currency: 'USD' })).rejects.toMatchObject({ field: 'cashRoundingMinor' });
  expect(calls).toEqual([]);
});

it('CR22 a total without the rounding asked for: quoted with it, refused at the send', async () => {
  expect(await quote(up, one, 2)).toMatchObject({ totalMinor: 1005 });
  await expect(send(up, one, 1003, 2)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'totalMinor' });
});

const shipped: Shop = { sold: [[1, '10.000000']], fees: [rounding('0.020000')], shipping: '5.000000', total: '15.020000' };
const pair: Shop = { ...shipped, sold: [[1, '4.000000'], [1, '6.000000']] };
const plain: Given = { amount: '0.020000' };
/** An earlier refund may have given the rounding back: the quote and the send are both refused. */
async function cannotTell(given: Given[], totalMinor = 1002, shop = shipped, chosen = one) {
  const refusal = { name: 'WooRefundBuildError', field: 'refunds',
    message: 'An earlier refund of this order may already have given back the cash rounding. Refund the rest in your store.' };
  await expect(quote({ ...shop, given }, chosen, 2)).rejects.toMatchObject(refusal);
  await expect(send({ ...shop, given }, chosen, totalMinor, 2)).rejects.toMatchObject(refusal);
}

it('CR25 an earlier refund that names nothing: refused', async () => {
  await cannotTell([plain]);
});

it('CR26 an earlier refund that names nothing, and all the money left is asked for', async () => {
  await gives({ ...shipped, given: [{ amount: '5.020000' }] }, one, 2, [item(41, 1, '9.98'), fee(70, '0.02')], '10.00', byOrder, { unnamedRefundedMinor: 502 });
});

it('CR27 an earlier refund that names an item and shipping', async () => {
  await gives({ ...pair, given: [{ amount: '6.000000', lines: [[41, 1, '4.000000']], shipping: '2.000000' }] }, [[42, 1]], 2,
    [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR28 an earlier refund that names an item and another fee', async () => {
  await gives({ ...pair, fees: [rounding('0.020000'), rounding('3.000000', { name: 'Service' })], total: '18.020000',
    given: [{ amount: '5.000000', lines: [[41, 1, '4.000000']], fees: [[71, '-1.000000']] }] }, [[42, 1]], 2, [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR29 an earlier refund of an amount for an item the order does not have: refused', async () => {
  await cannotTell([{ ...plain, lines: [[99, 0, '0.020000']] }]);
});

it('CR30 an earlier refund that names nothing, no rounding asked for: as before', async () => {
  await gives({ ...shipped, given: [plain] }, one, undefined, [item(41, 1, '10.00')], '10.00', {}, { unnamedRefundedMinor: 2 });
});

it('CR31 rounded down with shipping: with the rounding and without', async () => {
  const shop: Shop = { ...shipped, sold: [[1, '10.020000']], fees: [rounding('-0.020000')], total: '15.000000' };
  await gives(shop, one, -2, [item(41, 1, '10.02'), fee(70, '-0.02')], '10.00');
  await gives(shop, one, undefined, [item(41, 1, '10.02')], '10.02');
});

it('CR32 an item with tax', async () => {
  const shop: Shop = { ...up, sold: [[1, '10.030000', '1.000000']], total: '11.050000' };
  expect(await quote(shop, one, 2)).toStrictEqual({ totalMinor: 1105, lines: [{ orderLineId: '41', quantity: 1, netMinor: 1003, taxMinor: 100, stockOnly: false }] });
  const body = await send(shop, one, 1105, 2);
  expect(body.line_items).toStrictEqual([{ ...item(41, 1, '10.03'), refund_tax: [{ id: 1, refund_total: '1.00' }] }, fee(70, '0.02')]);
  expect(body.amount).toBe('11.05');
});

it('CR33 an amount given back on the item before: the item is lowered, the rounding is not', async () => {
  const shop: Shop = { ...up, given: [{ amount: '1.000000', lines: [[41, 0, '1.000000']] }] };
  expect(await quote(shop, one, 2)).toStrictEqual({ totalMinor: 905,
    lines: [{ orderLineId: '41', quantity: 1, netMinor: 903, taxMinor: 0, stockOnly: false, loweredBy: 'line', refundedMinor: 100 }] });
  const body = await send(shop, one, 905, 2);
  expect(body.line_items).toStrictEqual([item(41, 1, '9.03'), fee(70, '0.02')]);
  expect(body.amount).toBe('9.05');
});

it('CR34 more was given back on one of two fees than it held: refused, though the sum fits', async () => {
  await refuses({ sold: [[1, '10.000000']], fees: [rounding('0.020000'), rounding('0.030000')], total: '10.050000',
    given: [{ amount: '0.040000', fees: [[70, '-0.040000']] }] }, one, 1, undefined, 1001);
});

it('CR35 two earlier refunds that only add up together: refused', async () => {
  await cannotTell([{ amount: '1.000000', lines: [[41, 0, '1.020000']] }, plain], 900);
});

const second: Chosen = [[42, 1]], all: Chosen = [[41, 1], [42, 1]];
const bagged: Shop = { ...pair, fees: [rounding('0.020000'), rounding('3.000000', { name: 'Bag' })], total: '18.020000' };
const deposit: Shop = { ...pair, fees: [rounding('0.020000'), rounding('-3.000000', { name: 'Deposit' })], total: '12.020000' };
const over: Given = { amount: '4.020000', lines: [[41, 1, '4.020000']] };

it('CR36 more was given back on an item than it was sold for: refused', async () => {
  await cannotTell([over], 602, pair, second);
});

it('CR37 more was given back on the shipping than it was sold for: refused', async () => {
  await cannotTell([{ amount: '5.020000', shipping: '5.020000' }], 1002, bagged, all);
});

it('CR38 more was given back on another fee than it was sold for: refused', async () => {
  await cannotTell([{ amount: '3.020000', fees: [[71, '-3.020000']] }], 1002, bagged, all);
});

it('CR39 two earlier refunds that only together gave back too much on an item: refused', async () => {
  await cannotTell([{ amount: '2.000000', lines: [[41, 0, '2.000000']] }, { amount: '2.020000', lines: [[41, 1, '2.020000']] }], 602, pair, second);
});

it('CR40 an earlier refund of a fee the order does not have: refused', async () => {
  await cannotTell([{ ...plain, fees: [[99, '-0.020000']] }], 1002, pair, all);
});

it('CR41 an earlier refund that took back a fee sold below 0', async () => {
  await gives({ ...deposit, given: [{ amount: '1.000000', lines: [[41, 1, '4.000000']], fees: [[71, '3.000000']] }] }, second, 2,
    [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR42 an earlier refund that left a fee sold below 0 alone', async () => {
  await gives({ ...deposit, given: [{ amount: '4.000000', lines: [[41, 1, '4.000000']] }] }, second, 2, [item(42, 1, '6.00'), fee(70, '0.02')], '6.02', {},
    { unsettledDeductionMinor: 300 });
});

it('CR43 an earlier refund that is over by less than half a cent, from rounding its tax', async () => {
  const shop: Shop = { ...shipped, sold: [[1, '8.264463', '1.735537'], [1, '8.264463', '1.735537']], total: '25.020000',
    given: [{ amount: '10.000000', lines: [[41, 1, '8.264463', '1.740000']] }] };
  expect(await quote(shop, second, 2)).toStrictEqual({ totalMinor: 1002, lines: [{ orderLineId: '42', quantity: 1, netMinor: 826, taxMinor: 174, stockOnly: false }] });
  const body = await send(shop, second, 1002, 2);
  expect(body.line_items).toStrictEqual([{ ...item(42, 1, '8.26'), refund_tax: [{ id: 1, refund_total: '1.74' }] }, fee(70, '0.02')]);
  expect(body.amount).toBe('10.02');
});

it('CR44 more was given back on an item than it was sold for, no rounding asked for: as before', async () => {
  for (const minor of [undefined, 0]) await gives({ ...pair, given: [over] }, second, minor, [item(42, 1, '6.00')], '6.00');
});

it('CR45 an earlier refund with money in the tax of the rounding fee: refused', async () => {
  await cannotTell([{ ...plain, fees: [[70, '0.000000', '-0.020000']] }], 1002, pair, all);
});

const taxed: Shop = { ...shipped, sold: [[2, '8.000000', '0.800000']], total: '13.820000' };
const untaxed: Shop = { ...shipped, sold: [[2, '10.000000']] };
const taxedOver: Given = { amount: '4.420000', lines: [[41, 1, '4.020000', '0.400000']] };
const taxedUnit: SentLine = { ...item(41, 1, '4.00'), refund_tax: [{ id: 1, refund_total: '0.40' }] };
const taxedQuote = { orderLineId: '41', quantity: 1, netMinor: 400, taxMinor: 40, stockOnly: false };

it('CR46 the first of two units was given back with the rounding on it, with tax: refused', async () => {
  await cannotTell([taxedOver], 442, taxed);
});

it('CR47 the first of two units was given back with part of the rounding on it: refused', async () => {
  await cannotTell([{ amount: '5.010000', lines: [[41, 1, '5.010000']] }], 502, untaxed);
});

it('CR48 the first of two units was given back for what it was sold for', async () => {
  const shop: Shop = { ...taxed, given: [{ amount: '4.400000', lines: [[41, 1, '4.000000', '0.400000']] }] };
  expect(await quote(shop, one, 2)).toStrictEqual({ totalMinor: 442, lines: [taxedQuote] });
  const body = await send(shop, one, 442, 2);
  expect(body.line_items).toStrictEqual([taxedUnit, fee(70, '0.02')]);
  expect(body.amount).toBe('4.42');
});

it('CR49 the first of two units was given back with the rounding on it, no rounding asked for: as before', async () => {
  const shop: Shop = { ...taxed, given: [taxedOver] };
  expect(await quote(shop, one)).toStrictEqual({ totalMinor: 440, lines: [taxedQuote] });
  const body = await send(shop, one, 440);
  expect(body.line_items).toStrictEqual([taxedUnit]);
  expect(body.amount).toBe('4.40');
});

const short: Given = { amount: '1.020000', lines: [[41, 1, '4.000000']], fees: [[71, '2.980000']] };

it('CR50 an earlier refund that did not take back all of a fee sold below 0: refused', async () => {
  await cannotTell([short], 602, deposit, second);
});

it('CR51 an earlier refund that did not take back all of an item sold below 0: refused', async () => {
  await cannotTell([{ amount: '7.020000', lines: [[41, 1, '10.000000'], [43, 1, '-2.980000']] }], 1002,
    { ...shipped, sold: [[1, '10.000000'], [1, '10.000000'], [1, '-3.000000']], total: '22.020000' }, second);
});

it('CR52 an earlier refund that took back one of two units sold below 0: refused', async () => {
  await cannotTell([{ amount: '7.020000', lines: [[41, 1, '10.000000'], [43, 1, '-2.980000']] }], 702,
    { ...shipped, sold: [[1, '10.000000'], [1, '10.000000'], [2, '-6.000000']], total: '19.020000' }, [[42, 1], [43, 1]]);
});

it('CR53 an earlier refund that did not take back all of a fee sold below 0, no rounding asked for: as before', async () => {
  for (const minor of [undefined, 0]) await gives({ ...deposit, given: [short] }, second, minor, [item(42, 1, '6.00')], '6.00', {}, { unsettledDeductionMinor: 2 });
});

const inclusive: Shop = { ...shipped, sold: [[1, '3.305785', '0.694215'], [1, '3.305785', '0.694215'], [1, '4.958678', '1.041322']], total: '19.020000' };
const twoItems = (amount: string): Given => ({ amount, lines: [[41, 1, '3.305785', '0.690000'], [42, 1, '3.305785', '0.690000']] });

it('CR54 an earlier refund of two items for the sum of their rounded figures', async () => {
  const shop: Shop = { ...inclusive, given: [twoItems('8.000000')] }, third: Chosen = [[43, 1]];
  expect(await quote(shop, third, 2)).toStrictEqual({ totalMinor: 602, lines: [{ orderLineId: '43', quantity: 1, netMinor: 496, taxMinor: 104, stockOnly: false }] });
  const body = await send(shop, third, 602, 2);
  expect(body.line_items).toStrictEqual([{ ...item(43, 1, '4.96'), refund_tax: [{ id: 1, refund_total: '1.04' }] }, fee(70, '0.02')]);
  expect(body.amount).toBe('6.02');
});

it.each([['CR55', '8.020000'], ['CR56', '8.010000']])('%s an earlier refund of two items for more than their rounded figures, %s: refused', async (_, amount) => {
  await cannotTell([twoItems(amount)], 602, inclusive, [[43, 1]]);
});

it('CR57 an earlier refund for the sum of a net and a tax that were each rounded', async () => {
  await gives({ ...shipped, sold: [[1, '3.336000', '0.667200'], [1, '6.000000']], total: '15.020000',
    given: [{ amount: '4.010000', lines: [[41, 1, '3.336000', '0.667200']] }] }, second, 2, [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR58 an earlier refund that took back a fee sold below 0, over by less than half a cent', async () => {
  await gives({ ...deposit, given: [{ amount: '1.000000', lines: [[41, 1, '4.000000']], fees: [[71, '3.004000']] }] }, second, 2,
    [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR59 an earlier refund of three items whose exact figures add up to its amount, their rounded figures do not', async () => {
  await gives({ ...shipped, sold: [[1, '1.666667'], [1, '1.666667'], [1, '1.666667'], [1, '6.000000']], total: '16.020000',
    given: [{ amount: '5.000000', lines: [[41, 1, '1.666667'], [42, 1, '1.666667'], [43, 1, '1.666667']] }] }, [[44, 1]], 2, [item(44, 1, '6.00'), fee(70, '0.02')], '6.02');
});

const returned: Shop = { ...shipped, sold: [[1, '10.000000'], [1, '10.000000'], [1, '-3.000000']], total: '22.020000' };
const atNothing = (amount: string): Given => ({ amount, lines: [[41, 1, amount], [43, 1, '0.000000']] });

it.each([['CR60', '7.020000'], ['CR61', '10.000000']])('%s an earlier refund that took back an item sold below 0 at 0.00, %s given: refused', async (_, amount) => {
  await cannotTell([atNothing(amount)], 1002, returned, second);
});

it('CR62 an earlier refund that took back a fee sold below 0 at 0.00: refused', async () => {
  await cannotTell([{ amount: '4.000000', lines: [[41, 1, '4.000000']], fees: [[71, '0.000000']] }], 602, deposit, second);
});

it('CR63 an earlier refund that took back an item sold below 0 at 0.00, no rounding asked for: as before', async () => {
  for (const minor of [undefined, 0]) await gives({ ...returned, given: [atNothing('7.020000')] }, second, minor, [item(42, 1, '10.00')], '10.00', {}, { unsettledDeductionMinor: 300 });
});

it('CR64 an earlier refund that took back an item sold above 0 at 0.00', async () => {
  await gives({ ...shipped, sold: [[1, '10.000000'], [1, '4.000000'], [1, '6.000000']], total: '25.020000',
    given: [{ amount: '4.000000', lines: [[41, 1, '0.000000'], [42, 1, '4.000000']] }] }, [[43, 1]], 2, [item(43, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR65 an earlier refund with a row of 0.00 for a fee the order does not have', async () => {
  await gives({ ...pair, given: [{ amount: '4.000000', lines: [[41, 1, '4.000000']], fees: [[99, '0.000000']] }] }, second, 2,
    [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

it('CR66 an earlier refund for the sum of rounded figures, three decimals', async () => {
  await gives({ ...shipped, currency: 'KWD', sold: [[1, '1.666500'], [1, '1.666500'], [1, '1.666500'], [1, '6.000000']], total: '16.020000',
    given: [{ amount: '5.001000', lines: [[41, 1, '1.666500'], [42, 1, '1.666500'], [43, 1, '1.666500']] }] }, [[44, 1]], 20,
  [item(44, 1, '6.000'), fee(70, '0.020')], '6.020');
});

it('CR67 an earlier refund with two fees below 0 that each end in half a cent', async () => {
  const off = { ...deposit.fees![1]!, total: '-2.125000' };
  await gives({ ...shipped, sold: [[1, '10.000000'], [1, '6.000000']], fees: [rounding('0.020000'), off, off], total: '16.770000',
    given: [{ amount: '5.740000', lines: [[41, 1, '10.000000']], fees: [[71, '2.125000'], [72, '2.125000']] }] }, second, 2,
  [item(42, 1, '6.00'), fee(70, '0.02')], '6.02');
});

/** Sends a stored wire to a store that gives 10.00 back in cash. */
async function post(wire: WooRefundData) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push({ url: `${init?.method} ${url}`, body: init?.body });
    return Response.json({ id: 90, order_id: 11, amount: '10.00', refund_result: { destination: 'cash' } }, { status: 201 });
  };
  const envelope = { id: registerId, type: 'order.refund', version: 1, createdAt: '2026-12-22T10:00:00Z', deviceId: 'd', attempt: 1, payload: wire };
  const outcome = await createWooRefundTransport({ baseUrl, fetch, getHeaders: () => ({}) }).send([envelope as unknown as OrderRefundEnvelope]);
  return { calls, outcome };
}

it('CR19 the transport posts the fee line as it was built', async () => {
  const wire = await build(down, both, 1000, -2);
  const { calls, outcome } = await post(wire);
  expect(calls).toEqual([{ url: `POST ${baseUrl}/orders/11/refunds`, body: JSON.stringify(wire.body) }]);
  expect(JSON.parse(String(calls[0].body)).line_items).toStrictEqual([item(41, 2, '10.02'), fee(70, '-0.02')]);
  expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'applied', refund: { totalMinor: 1000, byMethod: { cash: 1000 } } }] });
});

it('CR20 a line with quantity 0 and tax: refused without a request', async () => {
  const wire = await build(down, both, 1000, -2);
  const taxed = { ...fee(70, '-0.02'), refund_tax: [{ id: 1, refund_total: '0.01' }] };
  const { calls, outcome } = await post({ ...wire, body: { ...wire.body, line_items: [item(41, 2, '10.02'), taxed] } });
  expect(calls).toEqual([]);
  expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: { code: 'invalid_payload' } }] });
});
