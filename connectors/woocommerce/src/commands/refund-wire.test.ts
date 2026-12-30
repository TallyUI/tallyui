import { expect, it } from 'vitest';
import type { OrderRefundPayload } from '@tallyui/core';
import { wooRefundToStore, WooRefundBuildError } from '../index';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const registerId = '019965af-0000-7000-8000-000000000001', sessionId = '019965af-0000-7000-8000-000000000002';
const item = { orderLineId: '41', quantity: 1, restock: true };
const payload: OrderRefundPayload = {
  orderId: '11', clientRefundId: 'refund', createdAt: '2026-12-22T10:00:00Z', registerId, sessionId,
  lines: [item], shippingMinor: 0, adjustmentMinor: 0, totalMinor: 1200, destination: 'original_method', reason: 'Damaged',
};
const line = { id: 41, quantity: 1, subtotal: '10', subtotal_tax: '2', total: '10.000000', total_tax: '2.000000',
  taxes: [{ id: 9, total: '2.000000' }] };
const order = { id: 11, currency: 'USD', date_created_gmt: '2026-12-20T10:00:00', total: '12', total_tax: '2',
  discount_total: '0', discount_tax: '0', line_items: [line], refunds: [], payment_method: 'pos_card', payment_method_title: 'Card' };
const orders = 'orders?include=11&per_page=1&dp=6';
const refunds = (n: number) => `refunds?parent=11&per_page=100&dp=6&page=${n}`;

async function build(change: Partial<OrderRefundPayload> = {}, raw: unknown = order, pages: Response[] = [Response.json([])], currency = 'USD', date?: string, partQuantities?: boolean) {
  const calls: string[] = [];
  const expected = raw === false ? [] : [orders, ...pages.map((_, i) => refunds(i + 1))];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const n = calls.push(`${init?.method} ${url}`) - 1;
    if (calls[n] !== `GET ${baseUrl}/${expected[n]}` || n >= expected.length) throw Error('Unexpected request');
    return n === 0 ? Response.json(raw ? [raw] : [], { headers: date ? { Date: date } : {} }) : pages[n - 1];
  };
  try {
    return await wooRefundToStore({ connectorId: 'woocommerce', baseUrl, headers: {}, fetch }, { ...payload, ...change }, { currency, partQuantities });
  } finally {
    expect(calls).toEqual(expected.map(route => `GET ${baseUrl}/${route}`));
  }
}

it('B1 builds the exact ordered body for a whole line with one rate', async () => {
  const wire = await build();
  expect(wire).toMatchObject({ format: 'woo-refund-1', orderId: '11', currency: 'USD', totalMinor: 1200, payments: [],
    gateway: { methodId: 'pos_card', name: 'Card', cash: false } });
  expect(JSON.stringify(wire.body)).toBe(JSON.stringify({
    amount: '12.00', reason: 'Damaged', refund_destination: 'original_method', api_refund: true, api_restock: true,
    line_items: [{ id: 41, quantity: 1, refund_total: '10.00', refund_tax: [{ id: 9, refund_total: '2.00' }] }],
    meta_data: [{ key: '_wcpos_register', value: registerId }, { key: '_wcpos_session', value: sessionId }],
  }));
});

const previous = (id: number, value: unknown = 41, quantity = -1, total = '-3.330000', total_tax = '-0.670000') => ({ id, parent_id: 11, amount: '4.000000',
  line_items: [{ quantity, total, total_tax, meta_data: [{ key: '_refunded_item_id', value }] }] });
const past = [previous(50), previous(51, '41')];
const three = { ...order, line_items: [{ ...line, quantity: 3 }] };
const summaries = past.map(({ id }) => ({ id, total: '-4.000000' }));

it('keeps the known refund ids and store time outside the request body', async () => {
  const date = 'Tue, 22 Dec 2026 09:59:00 GMT';
  const wire = await build({ totalMinor: 400 }, { ...three, refunds: summaries }, [Response.json(past)], 'USD', date);
  expect(wire.knownRefundIds).toStrictEqual(['50', '51']);
  expect(wire.storeTime).toBe(Date.parse(date));
  expect(wire.body).not.toHaveProperty('knownRefundIds');
  expect(wire.body).not.toHaveProperty('storeTime');
});

it.each([undefined, 'bad'])('omits a missing or unreadable store date %s', async date => {
  expect(await build({}, order, [Response.json([])], 'USD', date)).not.toHaveProperty('storeTime');
});

it.each([
  ['B2', 0, '3.33', '0.67'],
  ['B3', 1, '3.34', '0.66'],
  ['B4', 2, '3.33', '0.67'],
] as const)('%s prices the next third after %i earlier returns', async (_, count, net, tax) => {
  const wire = await build({ totalMinor: 400 }, { ...three, refunds: summaries.slice(0, count) }, [Response.json(past.slice(0, count))]);
  expect(wire.body).toMatchObject({ amount: '4.00',
    line_items: [{ id: 41, quantity: 1, refund_total: net, refund_tax: [{ id: 9, refund_total: tax }] }] });
});

it.each([
  ['0.505000', '0.505000', '0.51', '0.50'],
  ['0.504999', '0.505001', '0.50', '0.51'],
  ['0.252500', '0.757500', '0.25', '0.76'],
])('B5 splits 101 by largest remainder in rate order for %s and %s', async (first, second, a, b) => {
  const taxes = [{ id: 9, total: first }, { id: 3, total: second }, { id: 7, total: '0' }];
  const wire = await build({ totalMinor: 1101 }, { ...order, total: '11.01', line_items: [{ ...line, total_tax: '1.01', taxes }] });
  expect(wire.body).toMatchObject({ line_items: [{ refund_tax: [{ id: 9, refund_total: a }, { id: 3, refund_total: b }] }] });
});

const untaxed = { ...line, total_tax: '0', taxes: [] };
it('B6 omits tax shares for an untaxed item and omits invalid UUIDs', async () => {
  const wire = await build({ totalMinor: 1000, sessionId: 'desk', registerId: '1', destination: 'cash' }, { ...order, line_items: [untaxed] });
  expect(wire.body).toMatchObject({ line_items: [{ refund_tax: [] }], meta_data: [], refund_destination: 'cash', api_refund: false });
});

it.each([[], [{ id: 1, total: '0' }], [...line.taxes, { id: 1, total: '-0.000001' }], [{ id: 1, total: '?' }]].map(taxes => ({ taxes })))(
  'B7 refuses missing, zero, negative or unreadable weights $taxes', async ({ taxes }) => {
    await expect(build({}, { ...order, line_items: [{ ...line, taxes }] })).rejects.toBeInstanceOf(WooRefundBuildError);
  });

it.each([['JPY', '1200', '1000', '200'], ['KWD', '1.200', '1.000', '0.200']])('B8 uses the digits of %s', async (currency, total, net, tax) => {
  const wire = await build({}, { ...order, currency, total, line_items: [{ ...line, total: net, total_tax: tax, taxes: [{ id: 1, total: tax }] }] },
    [Response.json([])], currency);
  expect(wire.body).toMatchObject({ amount: total, line_items: [{ refund_total: net, refund_tax: [{ id: 1, refund_total: tax }] }] });
});

const over = { ...untaxed, total: '10.01' };
const rounded = { ...order, total: '10', line_items: [over] };
it('B9 caps the last refund and its line at the order remainder', async () => {
  expect((await build({ totalMinor: 1000 }, rounded)).body).toMatchObject({ amount: '10.00', line_items: [{ refund_total: '10.00' }] });
});

it('B10 refuses a non-final amount', async () => {
  await expect(build({ totalMinor: 1000 }, { ...rounded, total: '10.01' })).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'totalMinor' });
});

it.each([
  ['a free line stays open', { ...rounded, line_items: [over, { ...untaxed, id: 42, total: '0' }] }],
  ['the line costs two minor units more', { ...rounded, line_items: [{ ...over, total: '10.02' }] }],
])('B10 builds exactly what is left on the order when %s', async (_, raw) => {
  expect((await build({ totalMinor: 1000 }, raw)).body).toMatchObject({ amount: '10.00', line_items: [{ refund_total: '10.00' }] });
  for (const totalMinor of [999, 1001]) await expect(build({ totalMinor }, raw)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'totalMinor' });
});

it.each([399, 401])('B11 refuses a partial refund off by one at %i', async totalMinor => {
  await expect(build({ totalMinor }, three)).rejects.toMatchObject({ field: 'totalMinor' });
});

it('B12 counts an earlier refund even when its line has zero quantity', async () => {
  const raw = { ...order, refunds: [summaries[0]] };
  await expect(build({}, raw, [Response.json([previous(50, null, 0)])])).rejects.toMatchObject({ field: 'totalMinor' });
});

it.each([
  ['shippingMinor', 1], ['adjustmentMinor', -1], ['cashRoundingMinor', 0.5], ['totalMinor', 0], ['lines', []],
] as const)('B13 refuses %s by field', async (field, value) => {
  await expect(build({ [field]: value }, false)).rejects.toMatchObject({ name: 'WooRefundBuildError', field });
});

const second = { ...item, orderLineId: '42' };
it('B14 explains how to split mixed restocking', async () => {
  await expect(build({ lines: [item, { ...second, restock: false }] }, false)).rejects.toThrow(/restocked.*not restocked.*separately/i);
});

it.each([true, false])('B15 sends the common restock choice %s', async restock => {
  const raw = { ...order, total: '24', line_items: [line, { ...line, id: 42 }] };
  const wire = await build({ lines: [item, second].map(row => ({ ...row, restock })), totalMinor: 2400, cashRoundingMinor: 0 }, raw);
  expect(wire.body).toMatchObject({ api_restock: restock });
});

it.each([
  { lines: [{ ...item, quantity: 2 }] }, { lines: [second] }, { lines: [item, item] }, { lines: [{ ...item, quantity: 0.5 }] },
])('B16 refuses excess, unknown, repeated or fractional items %#', async change => {
  await expect(build(change)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'lines' });
});

it('B17 refuses missing orders, invalid ids without a read and a currency mismatch', async () => {
  await expect(build({}, null, [])).rejects.toMatchObject({ field: 'orderId' });
  await expect(build({ orderId: '1/1' }, false)).rejects.toMatchObject({ field: 'orderId' });
  await expect(build({}, order, [], 'EUR')).rejects.toMatchObject({ field: 'currency' });
});

it('B18 reads both pages and counts both earlier quantities', async () => {
  const pages = () => past.map(row => Response.json([row], { headers: { 'X-WP-TotalPages': '2' } }));
  const raw = { ...three, total: '20', refunds: summaries };
  expect((await build({ totalMinor: 400 }, raw, pages())).body).toMatchObject({ line_items: [{ refund_total: '3.33' }] });
  await expect(build({ totalMinor: 800, lines: [{ ...item, quantity: 2 }] }, raw, pages())).rejects.toMatchObject({ field: 'lines' });
});

it.each([null, 'many'])('B19 refuses a full page with total pages %s despite matching ids', async header => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...previous(i + 1, 41, 0, '0.000000', '0.000000'), amount: '0' }));
  const raw = { ...order, refunds: rows.map(({ id }) => ({ id, total: '0' })) };
  const page = Response.json(rows, header ? { headers: { 'X-WP-TotalPages': header } } : {});
  await expect(build({}, raw, [page])).rejects.toMatchObject({ field: 'refunds' });
});

it.each([[], [previous(51)], [previous(50, '9')], [previous(50, null)], [previous(50), previous(50)], [{}]].map(rows => ({ rows })))(
  'B19 refuses inconsistent ids or untraceable lines %#', async ({ rows }) => {
    await expect(build({ totalMinor: 400 }, { ...three, refunds: [summaries[0]] }, [Response.json(rows)])).rejects.toMatchObject({ field: 'refunds' });
  });

it('B19 refuses an unreadable ledger and propagates a failed store read', async () => {
  const raw = { ...order, meta_data: [{ key: '_wcpos_payments', value: { schema: 2, payments: [] } }] };
  await expect(build({}, raw, [])).rejects.toMatchObject({ field: 'payments' });
  await expect(build({}, order, [new Response(null, { status: 500 })])).rejects.toMatchObject({ message: 'HTTP 500' });
});

it('B1 stores every ledger method with the title, capture mode and cash classification decided once', async () => {
  const payments = [
    { id: 'a', method_id: 'cod', capture_mode: 'webview', status: 'captured', amount: '6' },
    { id: 'b', method_id: 'pos_cash', kind: 'external', capture_mode: 'manual', status: 'captured', amount: '6' },
    { id: 'c', method_id: 'pos_card', kind: 'cash', capture_mode: 'manual', status: 'failed', amount: '12' },
    { id: 'd', method_id: 'pos_cash', kind: 'cash', capture_mode: 'manual', provider: 'acme', status: 'captured', amount: '6' },
  ];
  const raw = { ...order, meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments } }] };
  const wire = await build({ registerId: 'desk' }, raw);
  expect(wire.payments).toStrictEqual([
    { id: 'a', methodId: 'cod', name: 'cod', cash: true, page: true, provider: false, held: true },
    { id: 'b', methodId: 'pos_cash', name: 'pos_cash', cash: false, page: false, provider: false, held: true },
    { id: 'c', methodId: 'pos_card', name: 'Card', cash: true, page: false, provider: false, held: false },
    { id: 'd', methodId: 'pos_cash', name: 'pos_cash', cash: true, page: false, provider: true, held: true },
  ]);
  expect(wire.body).toMatchObject({ meta_data: [{ key: '_wcpos_session', value: sessionId }] });
});

it('B9 takes one minor unit off each line when every remaining item is returned', async () => {
  const raw = { ...order, total: '24', refunds: [summaries[0]], line_items: [over, { ...over, id: 42 }] };
  // The 4.00 given back was not for an item: the two items cost 20.02 of the 24.00.
  const wire = await build({ lines: [item, second], totalMinor: 2000 }, raw, [Response.json([previous(50, 41, 0, '0.000000', '0.000000')])]);
  expect(wire.body).toMatchObject({ amount: '20.00', line_items: [{ refund_total: '10.00' }, { refund_total: '10.00' }] });
});

it('stores whether a page took each payment, a provider could refund it and it held money', async () => {
  const modes = ['webview', 'gateway', 'device', 'server', undefined, 'manual'];
  const payments = modes.map((capture_mode, i) => ({ id: String(i), method_id: 'stripe', capture_mode, status: i ? 'captured' : 'voided', amount: '12' }));
  const wire = await build({}, { ...order, meta_data: [{ key: '_wcpos_payments', value: { schema: 1, payments } }] });
  expect((wire.payments as Record<string, unknown>[]).map(({ page, provider, held }) => [page, provider, held])).toEqual([
    [true, true, false], [true, true, true], [false, true, true], [false, true, true], [false, true, true], [false, false, true]]);
});

it.each([
  ['V16 an untaxed item with a blank rate total', untaxed, [{ id: 9, total: '' }], 1000, []],
  ['V17 a taxed item with one blank rate total', line, [...line.taxes, { id: 3, total: '' }], 1200, [{ id: 9, refund_total: '2.00' }]],
] as const)('%s', async (_title, source, taxes, totalMinor, refund_tax) => {
  const wire = await build({ totalMinor }, { ...order, line_items: [{ ...source, taxes }] });
  expect(wire.body).toMatchObject({ line_items: [{ refund_tax }] });
});

it.each([
  ['V18 a taxed item with only a blank rate total', line, '', 1200],
  ['V19 an untaxed item with an unreadable rate total', untaxed, '?', 1000],
] as const)('%s is refused', async (_title, source, total, totalMinor) => {
  const raw = { ...order, line_items: [{ ...source, taxes: [{ id: 9, total }] }] };
  await expect(build({ totalMinor }, raw)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'refund_tax' });
});

it('V20 refuses the shipping amount on top of a whole returned item', async () => {
  const raw = { ...order, total: '16', shipping_total: '4', shipping_tax: '0' };
  await expect(build({ totalMinor: 1600 }, raw)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'totalMinor' });
});

const half = { ...order, total: '30', line_items: [{ ...line, quantity: 2.5, total: '25.000000', total_tax: '5.000000', taxes: [{ id: 9, total: '5.000000' }] }] };
const halfBack = { ...half, refunds: [{ id: 50, total: '-6.000000' }] };
const earlierHalf = (quantity: unknown = -0.5) => [Response.json([{ ...previous(50, 41, quantity as number, '-5.000000', '-1.000000'), amount: '6.000000' }])];
const buildPart = (quantity: number, totalMinor: number, raw: unknown = half, pages?: Response[], currency?: string) =>
  build({ lines: [{ ...item, quantity }], totalMinor }, raw, pages, currency, undefined, true);

it.each([
  ['BP1', 0.5, 600, '6.00', '5.00', '1.00'],
  ['BP2', 0.333333, 400, '4.00', '3.33', '0.67'],
] as const)('%s builds the exact ordered body for %s of a part-quantity line', async (_, quantity, totalMinor, amount, net, tax) => {
  expect(JSON.stringify((await buildPart(quantity, totalMinor)).body)).toBe(JSON.stringify({
    amount, reason: 'Damaged', refund_destination: 'original_method', api_refund: true, api_restock: true,
    line_items: [{ id: 41, quantity, refund_total: net, refund_tax: [{ id: 9, refund_total: tax }] }],
    meta_data: [{ key: '_wcpos_register', value: registerId }, { key: '_wcpos_session', value: sessionId }],
  }));
});

it('BP3 counts an earlier part refund and gives the rest what is left', async () => {
  expect((await buildPart(2, 2400, halfBack, earlierHalf())).body).toMatchObject({ amount: '24.00',
    line_items: [{ quantity: 2, refund_total: '20.00', refund_tax: [{ id: 9, refund_total: '4.00' }] }] });
});

it('BP4 refuses more than is left', async () => {
  const refused = expect(buildPart(2.1, 2400, halfBack, earlierHalf())).rejects;
  await refused.toMatchObject({ field: 'lines', message: 'Select each item once and enter a quantity still available for refund.' });
});

it('BP5 without the option refuses a part and an earlier part', async () => {
  await expect(build({ lines: [{ ...item, quantity: 0.5 }], totalMinor: 200 }, three)).rejects.toMatchObject({ field: 'lines',
    message: 'Select each item once and enter a whole quantity still available for refund.' });
  await expect(build({ totalMinor: 400 }, { ...three, refunds: halfBack.refunds }, earlierHalf())).rejects.toMatchObject({ field: 'refunds' });
});

it.each([
  ['sends', 1.5, '39.99', 3399],
  ['refuses', 1.4, '39.32', 3332],
] as const)('BP6 %s a last refund one minor unit short with %s of the second line', async (verdict, quantity, total, totalMinor) => {
  const raw = { ...halfBack, total, line_items: [...half.line_items, { ...untaxed, id: 42, quantity: 1.5 }] };
  const lines = [{ ...item, quantity: 2 }, { ...second, quantity }];
  const sent = build({ lines, totalMinor }, raw, earlierHalf(), 'USD', undefined, true);
  if (verdict === 'refuses') await expect(sent).rejects.toMatchObject({ field: 'totalMinor' });
  else expect((await sent).body).toMatchObject({ amount: '33.99', line_items: [{ refund_total: '19.99' }, { quantity: 1.5, refund_total: '10.00' }] });
});

it.each([0.5, NaN, '-0.5'])('BP7 refuses an unreadable earlier quantity %s', async quantity => {
  await expect(buildPart(0.5, 600, halfBack, earlierHalf(quantity))).rejects.toMatchObject({ field: 'refunds' });
});

it('BP8 prices a part in whole yen', async () => {
  const raw = { ...order, currency: 'JPY', total: '1100', line_items: [{ ...line, quantity: 1.5, total: '1000', total_tax: '100', taxes: [{ id: 9, total: '100' }] }] };
  expect((await buildPart(0.5, 366, raw, undefined, 'JPY')).body).toMatchObject({ amount: '366',
    line_items: [{ quantity: 0.5, refund_total: '333', refund_tax: [{ id: 9, refund_total: '33' }] }] });
});

// The money limit of a line (#3422). The order holds a second line of 50.00, so the order's own remainder does not help.
const rope = { ...untaxed, name: 'Rope', quantity: 2.5, total: '24.980000' };
const paint = { ...untaxed, id: 42, name: 'Paint', total: '50.000000' };
const taxed = { ...line, name: 'Rope' };
const taxedThree = { ...taxed, quantity: 3 };
type Given = readonly [quantity: number, total: unknown, total_tax?: unknown, id?: unknown];
type LimitCase = { sold?: object; given?: readonly Given[]; lines?: Array<[id: string, quantity: number]>; quantity?: number; totalMinor: number;
  part?: boolean; currency?: string; other?: object; total?: string; shipping?: string; together?: boolean };

/** Each `given` entry is an earlier refund of its own with one refund line; with `together` they are the lines of one refund. */
function limited({ sold = rope, given = [], quantity = 1, lines = [['41', quantity]], totalMinor, part = true, currency, other = paint, total, shipping, together }: LimitCase) {
  // With shipping the line stands alone, and the shipping is the room left on the order.
  const line_items = (shipping ? [sold] : [sold, other]) as Array<{ total: string; total_tax: string }>;
  const each = given.map(([units, net, tax = '0.000000', id = 41], i) => ({ id: 50 + i, parent_id: 11,
    amount: Math.abs((Number(net) || 0) + (Number(tax) || 0)).toFixed(6),
    line_items: [{ id: 80 + i, quantity: units, total: net, total_tax: tax, meta_data: [{ key: '_refunded_item_id', value: id }] }] }));
  const rows = together ? [{ ...each[0], amount: each.reduce((sum, row) => sum + Number(row.amount), 0).toFixed(6), line_items: each.flatMap(row => row.line_items) }] : each;
  const count = Math.ceil(rows.length / 100) || 1;
  const pages = Array.from({ length: count }, (_, i) => Response.json(rows.slice(i * 100, (i + 1) * 100), { headers: { 'X-WP-TotalPages': String(count) } }));
  const raw = { ...order, currency: currency ?? 'USD', line_items, refunds: rows.map(({ id, amount }) => ({ id, total: `-${amount}` })),
    total: total ?? line_items.reduce((sum, row) => sum + Number(row.total) + Number(row.total_tax), Number(shipping ?? 0)).toFixed(6), ...(shipping ? { shipping_total: shipping } : {}) };
  return build({ lines: lines.map(([orderLineId, count]) => ({ orderLineId, quantity: count, restock: true })), totalMinor },
    raw, pages, currency, undefined, part);
}
const overLimit = (left: string | null, name: string) => ({ name: 'WooRefundBuildError', field: 'lines',
  message: left === null ? `The store has already refunded all the money for ${name}.`
    : `The store has already refunded part of the money for ${name}. ${left} is left for it. Refund the rest in your store.` });

/** The third entry is the money left for the line, worked out by hand; null when nothing is left. */
const refusedRows: Array<[string, LimitCase, string | null, string?]> = [
  ['M1 an amount without a quantity, then the whole line', { given: [[-0, '-5.000000']], quantity: 2.5, totalMinor: 2498 }, '19.98 USD'],
  ['M1 the same for a line without a name', { sold: { ...rope, name: '' }, given: [[-0, '-5.000000']], quantity: 2.5, totalMinor: 2498 }, '19.98 USD', 'this item'],
  ['M20 the same with no other item, only shipping', { shipping: '10.000000', given: [[-0, '-5.000000']], quantity: 2.5, totalMinor: 2498 }, '19.98 USD'],
  ['M2 a quantity the store cut from 1.5 to 1, then the other 1.5', { given: [[-1, '-14.990000']], quantity: 1.5, totalMinor: 1499 }, '9.99 USD'],
  ['M4 three amounts on a line that reads 2, without the option', { sold: { ...rope, quantity: 2 }, part: false,
    given: [[-0, '-5.000000'], [-0, '-5.000000'], [-0, '-5.000000']], quantity: 2, totalMinor: 2498 }, '9.98 USD'],
  ['M9 an amount with tax, then the whole line', { sold: taxed, part: false, given: [[-0, '-4.000000', '-0.800000']], totalMinor: 1200 }, '7.20 USD'],
  ['M11 one minor unit above the allowance', { sold: taxedThree, part: false,
    given: [[-1, '-3.350000', '-0.670000'], [-1, '-3.360000', '-0.670000']], totalMinor: 400 }, '3.95 USD'],
  ['M11 one minor unit above, where an amount alone allows nothing', { given: [[-0, '-10.000000']], quantity: 1.5, totalMinor: 1499 }, '14.98 USD'],
  ['M13 only the second line is over', { given: [[-0, '-10.000000', '0.000000', 42]], lines: [['41', 0.5], ['42', 1]], totalMinor: 5500 }, '40.00 USD', '"Paint"'],
  ['M14 (W5) whole yen', { sold: { ...rope, quantity: 1, total: '1000.000000' }, other: { ...paint, total: '5000.000000' }, currency: 'JPY',
    given: [[-0, '-400.000000']], totalMinor: 1000 }, '600 JPY'],
  ['M15 (W6) one fils over', { sold: { ...rope, quantity: 1, total: '1.200000' }, currency: 'KWD', given: [[-0, '-0.001000']], totalMinor: 1200 }, '1.199 KWD'],
  ['W3 exactly nothing left', { given: [[-0, '-24.980000']], quantity: 2.5, totalMinor: 2498 }, null],
  ['W4 more given back than the line cost', { given: [[-0, '-30.000000']], quantity: 2.5, totalMinor: 2498 }, null],
  ['W7 one minor unit left', { given: [[-0, '-24.970000']], quantity: 2.5, totalMinor: 2498 }, '0.01 USD'],
  ['M22 the same as M1 with the item id as text', { given: [[-0, '-5.000000', '0.000000', '41']], quantity: 2.5, totalMinor: 2498 }, '19.98 USD'],
  ['M23 one refund with Paint first, then Rope', { together: true, given: [[-0, '-1.000000', '0.000000', 42], [-0, '-5.000000']],
    quantity: 2.5, totalMinor: 2498 }, '19.98 USD'],
  ['M24 an amount on the second page of refunds', { given: [...Array.from({ length: 100 }, (): Given => [-0, '-0.010000', '0.000000', 42]), [-0, '-5.000000']],
    quantity: 2.5, totalMinor: 2498 }, '19.98 USD'],
  ['M25 returned units of the other line give no allowance', { other: { ...paint, quantity: 4 },
    given: [[-1, '-12.500000', '0.000000', 42], [-1, '-12.500000', '0.000000', 42], [-1, '-12.500000', '0.000000', 42], [-0, '-0.010000']],
    quantity: 2.5, totalMinor: 2498 }, '24.97 USD'],
  ['M27 a line with no net, only tax', { sold: { ...taxed, quantity: 1, total: '0.000000', total_tax: '0.010000', taxes: [{ id: 9, total: '0.010000' }] },
    part: false, given: [[-0, '0.000000', '-0.010000']], totalMinor: 1 }, null],
];
it.each(refusedRows)('%s is refused', async (_, row, left, name = '"Rope"') => {
  await expect(limited(row)).rejects.toMatchObject(overLimit(left, name));
});

const twoRates = { ...taxedThree, taxes: [{ id: 9, total: '1.500000' }, { id: 3, total: '0.500000' }] };
const last = [{ id: 41, quantity: 1, refund_total: '3.33', refund_tax: [{ id: 9, refund_total: '0.67' }] }];
const whole = [{ id: 41, quantity: 2.5, refund_total: '24.98', refund_tax: [] }];
const builtRows: Array<[string, LimitCase, string, object[]]> = [
  ['M3 the quantity left after a cut, with the right money left', { given: [[-1, '-14.990000']], totalMinor: 999 }, '9.99',
    [{ id: 41, quantity: 1, refund_total: '9.99', refund_tax: [] }]],
  ['M5 a part after an amount', { given: [[-0, '-5.000000']], quantity: 0.5, totalMinor: 500 }, '5.00',
    [{ id: 41, quantity: 0.5, refund_total: '5.00', refund_tax: [] }]],
  ['M6 the rest after a part, 24.98 in all', { given: [[-0.5, '-5.000000']], quantity: 2, totalMinor: 1998 }, '19.98',
    [{ id: 41, quantity: 2, refund_total: '19.98', refund_tax: [] }]],
  ['M7 the last whole unit', { sold: taxedThree, part: false,
    given: [[-1, '-3.330000', '-0.670000'], [-1, '-3.330000', '-0.670000']], totalMinor: 400 }, '4.00', last],
  ['M8 the last unit after two that were a cent dearer', { sold: taxedThree, part: false,
    given: [[-1, '-3.340000', '-0.670000'], [-1, '-3.340000', '-0.670000']], totalMinor: 400 }, '4.00', last],
  ['M10 exactly at the allowance', { sold: taxedThree, part: false,
    given: [[-1, '-3.350000', '-0.670000'], [-1, '-3.350000', '-0.670000']], totalMinor: 400 }, '4.00', last],
  ['M10 exactly at the allowance of two rates', { sold: twoRates, part: false,
    given: [[-1, '-3.360000', '-0.670000'], [-1, '-3.360000', '-0.670000']], totalMinor: 400 }, '4.00',
    [{ id: 41, quantity: 1, refund_total: '3.33', refund_tax: [{ id: 9, refund_total: '0.50' }, { id: 3, refund_total: '0.17' }] }]],
  ['M10 exactly at the sold money, where an amount alone allows nothing', { given: [[-0, '-9.990000']], quantity: 1.5, totalMinor: 1499 }, '14.99',
    [{ id: 41, quantity: 1.5, refund_total: '14.99', refund_tax: [] }]],
  ['M12 money given back for the other line only', { given: [[-0, '-30.000000', '0.000000', 42]], quantity: 2.5, totalMinor: 2498 }, '24.98', whole],
  ['M16 a refund line with no quantity and no money', { given: [[-0, '0.000000']], quantity: 2.5, totalMinor: 2498 }, '24.98', whole],
  ['M17 an amount for an unknown line', { given: [[-0, '-5.000000', '0.000000', 99]], quantity: 2.5, totalMinor: 2498 }, '24.98', whole],
  ['M17 an amount without a line id', { given: [[-0, '-5.000000', '0.000000', null]], quantity: 2.5, totalMinor: 2498 }, '24.98', whole],
  ['M19 a line sold for less than 0', { sold: { ...rope, quantity: 1, total: '-5.000000' }, total: '60.000000', given: [[-0, '-1.000000']],
    lines: [['41', 1], ['42', 1]], totalMinor: 4500 }, '45.00',
    [{ id: 41, quantity: 1, refund_total: '-5.00', refund_tax: [] }, { id: 42, quantity: 1, refund_total: '50.00', refund_tax: [] }]],
  ['M21 a free line that got an amount, next to a paid line', { sold: { ...rope, quantity: 1, total: '0.000000' }, total: '60.000000', given: [[-0, '-5.000000']],
    lines: [['41', 1], ['42', 1]], totalMinor: 5000 }, '50.00',
    [{ id: 41, quantity: 1, refund_total: '0.00', refund_tax: [] }, { id: 42, quantity: 1, refund_total: '50.00', refund_tax: [] }]],
  ['M26 exactly at the allowance of three', { sold: { ...rope, quantity: 4, total: '10.000000' }, part: false,
    given: [[-1, '-2.510000'], [-1, '-2.510000'], [-1, '-2.510000']], totalMinor: 250 }, '2.50',
    [{ id: 41, quantity: 1, refund_total: '2.50', refund_tax: [] }]],
];
it.each(builtRows)('%s is built', async (_, row, amount, line_items) => {
  const { body } = await limited(row) as unknown as { body: { amount: string; line_items: object[] } };
  expect(body.amount).toBe(amount);
  expect(body.line_items).toStrictEqual(line_items);
});

it.each([-0, -0.5].flatMap(quantity => [null, '', '?', -5].flatMap(money => [
  { quantity, total: money, total_tax: '0.000000' }, { quantity, total: '-5.000000', total_tax: money }])))(
  'M18 refuses an earlier refund line of $quantity with total $total and tax $total_tax', async ({ quantity, total, total_tax }) => {
    await expect(limited({ given: [[quantity, total, total_tax]], quantity: 0.5, totalMinor: quantity ? 499 : 500 })).rejects.toMatchObject({
      name: 'WooRefundBuildError', field: 'refunds', message: 'The store could not show all earlier refunds for this order.' });
  });

it.each(['total', 'total_tax'])('M18 refuses an earlier refund line without %s', async key => {
  const row = { ...previous(50, 41, 0), line_items: [{ ...previous(50, 41, 0).line_items[0], [key]: undefined }] };
  await expect(build({ totalMinor: 400 }, { ...three, refunds: [summaries[0]] }, [Response.json([row])])).rejects.toMatchObject({ field: 'refunds' });
});

// An exchange: three mugs sold, a cap handed back in the same sale.
const exchange = { ...order, total: '40.000000', line_items: [{ ...untaxed, name: 'Mug', quantity: 3, total: '45.000000' },
  { ...untaxed, id: 42, name: 'Cap', quantity: -1, total: '-5.000000' }] };
it('N12 refunds a sold item of an order with a returned one', async () => {
  const { body } = await build({ totalMinor: 1500 }, exchange) as unknown as { body: { amount: string; line_items: object[] } };
  expect(body.amount).toBe('15.00');
  expect(body.line_items).toStrictEqual([{ id: 41, quantity: 1, refund_total: '15.00', refund_tax: [] }]);
});

it.each([
  ['N13 refuses the returned item', [second], 500, 'lines', 'Select each item once and enter a whole quantity still available for refund.'],
  ['N13 refuses the returned item next to a sold one', [item, second], 1500, 'lines', 'Select each item once and enter a whole quantity still available for refund.'],
  ['N14 refuses more than the order holds', [{ ...item, quantity: 3 }], 4500, 'totalMinor', 'The refund exceeds the amount left on the order.'],
])('%s', async (_, lines, totalMinor, field, message) => {
  await expect(build({ lines, totalMinor }, exchange)).rejects.toMatchObject({ name: 'WooRefundBuildError', field, message });
});

it.each([[1, 1499, '14.99'], [2, 1498, '14.98']])('a returned item worth %i minor units: only a refund of %i, all that is left, is built', async (cents, totalMinor, amount) => {
  const small = { ...order, total: (totalMinor / 100).toFixed(6), line_items: [{ ...untaxed, name: 'Mug', quantity: 1, total: '15.000000' },
    { ...untaxed, id: 42, name: 'Cap', quantity: -1, total: `-0.0${cents}0000` }] };
  await expect(build({ totalMinor }, small)).resolves.toMatchObject({ totalMinor, body: { amount, line_items: [{ refund_total: amount }] } });
  for (const other of [totalMinor - 1, totalMinor + 1]) {
    await expect(build({ totalMinor: other }, small)).rejects.toMatchObject({ name: 'WooRefundBuildError', field: 'totalMinor' });
  }
});

// A net that ends on half a cent (#3427).
const halfCent = { ...untaxed, total: '5.015000', total_tax: '0.000000' };
it('W1 refunds an untaxed line of 5.015 in full', async () => {
  const { body } = await build({ totalMinor: 502 }, { ...order, total: '5.02', line_items: [halfCent] });
  expect(body).toMatchObject({ amount: '5.02', line_items: [{ id: 41, quantity: 1, refund_total: '5.02', refund_tax: [] }] });
});

it('W2 refunds a taxed line of 5.015 in full with its own tax', async () => {
  const sold = { ...halfCent, total_tax: '1.003000', taxes: [{ id: 9, total: '1.003000' }] };
  const { body } = await build({ totalMinor: 602 }, { ...order, total: '6.02', line_items: [sold] });
  expect(body).toMatchObject({ amount: '6.02', line_items: [{ refund_total: '5.02', refund_tax: [{ id: 9, refund_total: '1.00' }] }] });
});

it('W3 refuses two lines of 5.015 on an order of 10.03, as before', async () => {
  const raw = { ...order, total: '10.03', line_items: [halfCent, { ...halfCent, id: 42 }] };
  await expect(build({ lines: [item, second], totalMinor: 1004 }, raw)).rejects.toMatchObject({
    name: 'WooRefundBuildError', field: 'totalMinor', message: 'The refund exceeds the amount left on the order.' });
});
