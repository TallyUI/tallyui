import { expect, it } from 'vitest';
import type { OrderRefundPayload } from '@tallyui/core';
import { wooRefundQuote, wooRefundToStore } from '../index';
import type { WooRefundData } from './refund-wire';

// #3587: the store takes a refund of a plain amount. It names no item, so the till would offer the item again as if nothing was refunded.
const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const date = 'Tue, 22 Dec 2026 09:59:00 GMT';

/** A row of money: net, then tax. */
type Money = readonly [net: string, tax?: string];
/** An earlier refund as the store shows it: `amount` above 0, the rows with the sign written here (the store writes the opposite of the order's).
 * `items`, `shipping` and `fees` name the order's row by id; null names none. `items` has the quantity too. */
type Given = {
  amount: string; items?: Array<[id: number | null, quantity: number, ...Money]>;
  shipping?: Array<[id: number | null, ...Money]> | 'absent'; fees?: Array<[id: number | null, ...Money]> | 'absent';
};
/** Items get the ids 41, 42 and so on, shipping 60, fees 70 and so on. */
type Shop = { items: Money[]; shipping?: Money; fees?: Array<[name: string, net: string, marked?: true]>; total: string; given: Given[]; currency?: string };

function connect({ items, shipping, fees = [], total, given, currency = 'USD' }: Shop) {
  const rates = (tax: string) => (Number(tax) ? [{ id: 9, total: tax, subtotal: tax }] : []);
  const named = (id: number | null) => ({ meta_data: id === null ? [] : [{ key: '_refunded_item_id', value: String(id) }] });
  const order = { id: 11, currency, date_created_gmt: '2026-12-20T10:00:00', total, total_tax: '0', discount_total: '0', discount_tax: '0',
    payment_method: 'pos_card', payment_method_title: 'Card', refunds: given.map((_, i) => ({ id: 50 + i, total: '0' })),
    line_items: items.map(([net, tax = '0'], i) => ({ id: 41 + i, name: 'Mug', quantity: 1, subtotal: net, subtotal_tax: tax, total: net, total_tax: tax, taxes: rates(tax) })),
    shipping_lines: shipping ? [{ id: 60, method_title: 'Courier', total: shipping[0], total_tax: shipping[1] ?? '0' }] : [],
    fee_lines: fees.map(([name, net, marked], i) => ({ id: 70 + i, name, tax_status: 'none', total: net, total_tax: '0',
      ...(marked ? { meta_data: [{ key: '_woocommerce_pos_data', value: '{"rounding":true}' }] } : {}) })) };
  const row = (id: number | null, net: string, tax = '0') => ({ total: net, total_tax: tax, ...named(id) });
  const refunds = given.map(({ amount, items: back = [], shipping: sent = [], fees: charged = [] }, i) => ({ id: 50 + i, parent_id: 11, amount,
    line_items: back.map(([id, quantity, net, tax = '0'], n) => ({ id: 80 + n, quantity: quantity ? -quantity : 0, taxes: rates(tax), ...row(id, net, tax) })),
    ...(sent === 'absent' ? {} : { shipping_lines: sent.map(([id, net, tax], n) => ({ id: 85 + n, ...row(id, net, tax) })) }),
    ...(charged === 'absent' ? {} : { fee_lines: charged.map(([id, net, tax], n) => ({ id: 90 + n, ...row(id, net, tax) })) }) }));
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const call = `${init?.method} ${url}`;
    if (call === `GET ${baseUrl}/orders?include=11&per_page=1&dp=6`) return Response.json([order], { headers: { Date: date } });
    if (call === `GET ${baseUrl}/refunds?parent=11&per_page=100&dp=6&page=1`) return Response.json(refunds);
    throw Error(`Unexpected request ${call}`);
  };
  return { connectorId: 'woocommerce', baseUrl, headers: {}, fetch };
}

type Chosen = { ids?: number[]; roundingMinor?: number };
const select = ({ ids = [41], roundingMinor }: Chosen) => ({ orderId: '11', shippingMinor: 0, adjustmentMinor: 0,
  lines: ids.map((id) => ({ orderLineId: String(id), quantity: 1, restock: true })), ...(roundingMinor === undefined ? {} : { cashRoundingMinor: roundingMinor }) });
const quote = (shop: Shop, chosen: Chosen = {}) => wooRefundQuote(connect(shop), select(chosen), { currency: shop.currency ?? 'USD' });
async function send(shop: Shop, totalMinor: number, chosen: Chosen = {}) {
  const payload: OrderRefundPayload = { ...select(chosen), clientRefundId: '019965af-0000-7000-8000-000000000003', createdAt: '2026-12-22T10:00:00Z',
    registerId: '019965af-0000-7000-8000-000000000001', sessionId: '019965af-0000-7000-8000-000000000002', totalMinor, destination: 'original_method', reason: 'Damaged' };
  return await wooRefundToStore(connect(shop), payload, { currency: shop.currency ?? 'USD' }) as unknown as WooRefundData;
}

/** The issue's order: an item for 10.00 and shipping for 10.00. */
const sold = { items: [['10.000000']] as Money[], shipping: ['10.000000'] as Money, total: '20.000000' };
const plain = (amount: string): Given => ({ amount });
const taxed = { items: [['10.000000', '2.000000']] as Money[], shipping: ['10.000000', '2.000000'] as Money, total: '24.000000' };

it('UM1: a plain 10.00 was refunded for the item; the till says so and still offers the item, never more than was paid', async () => {
  const shop: Shop = { ...sold, given: [plain('10.00')] };
  expect(await quote(shop)).toStrictEqual({ totalMinor: 1000, unnamedRefundedMinor: 1000,
    lines: [{ orderLineId: '41', quantity: 1, netMinor: 1000, taxMinor: 0, stockOnly: false }] });
  const wire = await send(shop, 1000);
  expect(wire.body.amount).toBe('10.00');
  expect(JSON.stringify(wire)).not.toContain('unnamed'); // The cashier is told; nothing of it goes to the store.
  // Nothing is left on the order after that one.
  await expect(send({ ...shop, given: [plain('10.00'), plain('10.00')] }, 1000)).rejects.toMatchObject({ name: 'WooRefundBuildError' });
});

it('UM2: two items after a plain 15.00 on an order of 20.00: 5.00 is offered, 15.00 is named, and more is refused', async () => {
  const shop: Shop = { items: [['10.000000'], ['10.000000']], total: '20.000000', given: [plain('15.00')] }, both = { ids: [41, 42] };
  expect(await quote(shop, both)).toMatchObject({ totalMinor: 500, unnamedRefundedMinor: 1500, lines: [{ loweredBy: 'order' }, { loweredBy: 'order' }] });
  expect((await send(shop, 500, both)).body.amount).toBe('5.00');
  for (const more of [501, 2000]) await expect(send(shop, more, both)).rejects.toMatchObject({ name: 'WooRefundBuildError' });
});

// Every order below has its item 41 to refund. `unnamed` undefined: the quote does not have the field at all.
it.each<[name: string, shop: Omit<Shop, 'given'>, given: Given[], unnamed: number | undefined, minor?: number]>([
  ['UM3 no earlier refund', sold, [], undefined],
  ['UM4 shipping named', sold, [{ amount: '10.00', shipping: [[60, '-10.000000']] }], undefined],
  ['UM5 shipping named, with its tax', taxed, [{ amount: '12.00', shipping: [[60, '-10.000000', '-2.000000']] }], undefined, 1200],
  ['UM6 shipping named, without its tax', taxed, [{ amount: '12.00', shipping: [[60, '-10.000000']] }], 200, 1200],
  ['UM7 another fee named', { ...sold, fees: [['Gift wrap', '3.000000']], total: '23.000000' }, [{ amount: '3.00', fees: [[70, '-3.000000']] }], undefined],
  ['UM8 a deposit below 0 taken back with an item', { items: [['10.000000'], ['8.000000']], fees: [['Deposit', '-3.000000']], total: '15.000000' },
    [{ amount: '5.00', items: [[42, 1, '-8.000000']], fees: [[70, '3.000000']] }], undefined],
  ['UM73 a deposit below 0 taken back with an item, and 2.00 for nothing named', { items: [['10.000000'], ['8.000000']], fees: [['Deposit', '-3.000000']], total: '15.000000' },
    [{ amount: '7.00', items: [[42, 1, '-8.000000']], fees: [[70, '3.000000']] }], 200, 800],
  ['UM9 part named', sold, [{ amount: '8.00', shipping: [[60, '-5.000000']] }], 300],
  ['UM10 two plain amounts', sold, [plain('3.00'), plain('2.00')], 500],
  ['UM11 one named and one plain', sold, [{ amount: '4.00', shipping: [[60, '-4.000000']] }, plain('3.00')], 300],
  ['UM12 rows above the amount do not lower another refund', sold, [{ amount: '4.00', shipping: [[60, '-4.020000']] }, plain('5.00')], 500],
  ['UM13 rows above the amount alone', sold, [{ amount: '4.00', shipping: [[60, '-4.020000']] }], undefined],
  ['UM14 half a cent apart', sold, [{ amount: '5.00', shipping: [[60, '-4.995000']] }], undefined],
  ['UM15 half a cent apart, twice', sold, [{ amount: '4.00', shipping: [[60, '-3.995000']] }, { amount: '4.00', shipping: [[60, '-3.995000']] }], undefined],
  ['UM16 the amount is the sum of rounded figures', taxed, [{ amount: '1.24', shipping: [[60, '-1.115000', '-0.115000']] }], undefined, 1200],
  ['UM17 one cent more than the row', sold, [{ amount: '5.01', shipping: [[60, '-5.000000']] }], 1],
  ['UM18 money on a row that names no item', sold, [{ amount: '4.00', items: [[null, 0, '-4.000000']] }], 400],
  ['UM19 money on a row whose item is not on the order', sold, [{ amount: '4.00', items: [[99, 0, '-4.000000']] }], 400],
  ['UM20 a row without an item beside a named one', sold, [{ amount: '9.00', items: [[null, 0, '-4.000000']], shipping: [[60, '-5.000000']] }], 400],
  ['UM21 a refund without lists of shipping and fees', sold, [{ amount: '6.00', shipping: 'absent', fees: 'absent' }], 600],
  ['UM22 a shipping row whose money cannot be read', sold, [{ amount: '6.00', shipping: [[60, 'x']] }], 600],
  ['UM23 a shipping row the order does not have', sold, [{ amount: '6.00', shipping: [[61, '-6.000000']] }], 600],
  ['UM24 a fee row that names no fee', sold, [{ amount: '6.00', fees: [[null, '-6.000000']] }], 600],
  ['UM25 yen', { items: [['1000']], shipping: ['1000'], total: '2000', currency: 'JPY' }, [{ amount: '700', shipping: [[60, '-200']] }], 500],
  ['UM26 dinar', { items: [['1.000000']], shipping: ['1.000000'], total: '2.000000', currency: 'KWD' }, [plain('0.505')], 505],
  ['UM27 the whole item is all that is left', { ...sold, shipping: ['4.000000'], total: '14.000000' }, [plain('4.00')], 400],
])('%s', async (_, shop, given, unnamed, minor = 1000) => {
  const { lines, ...rest } = await quote({ ...shop, given });
  expect(rest).toStrictEqual({ totalMinor: minor, ...(unnamed === undefined ? {} : { unnamedRefundedMinor: unnamed }) });
  expect(lines).toHaveLength(1);
  expect((await send({ ...shop, given }, minor)).totalMinor).toBe(minor);
});

it('UM28: money typed onto the item without a quantity is named: the line itself says it', async () => {
  const shop: Shop = { ...sold, given: [{ amount: '4.00', items: [[41, 0, '-4.000000']] }] };
  expect(await quote(shop)).toStrictEqual({ totalMinor: 600,
    lines: [{ orderLineId: '41', quantity: 1, netMinor: 600, taxMinor: 0, stockOnly: false, loweredBy: 'line', refundedMinor: 400 }] });
});

const rounded = { items: [['10.020000']] as Money[], shipping: ['5.000000'] as Money, fees: [['Rounding', '-0.020000']] as Shop['fees'], total: '15.000000' };
it.each<[string, Given, Chosen, number, number | undefined]>([
  ['UM29 a plain amount, then all that is left with the cash rounding', plain('5.00'), { roundingMinor: -2 }, 1000, 500],
  ['UM30 shipping named, then the rest with the cash rounding', { amount: '5.00', shipping: [[60, '-5.000000']] }, { roundingMinor: -2 }, 1000, undefined],
])('%s', async (_, given, chosen, minor, unnamed) => {
  const { lines: _lines, ...rest } = await quote({ ...rounded, given: [given] }, chosen);
  expect(rest).toStrictEqual({ totalMinor: minor, ...(unnamed === undefined ? {} : { unnamedRefundedMinor: unnamed }) });
});

it('UM31: goods refunded for 10.00 with the rounding fee beside them name all their money', async () => {
  const shop: Shop = { items: [['10.000000'], ['10.020000']], fees: [['Rounding', '-0.020000']], total: '20.000000',
    given: [{ amount: '10.00', items: [[42, 1, '-10.020000']], fees: [[70, '0.020000']] }] };
  expect(await quote(shop)).not.toHaveProperty('unnamedRefundedMinor');
});

// #3589: an amount was taken off the order (a deposit: a fee or an item sold below 0) and all the items come back. The refund keeps the full
// price of the items; the quote names the part of the deposit it leaves unsettled.
const pair: Money[] = [['4.000000'], ['6.000000']], both = [41, 42], five: Money = ['5.000000'];
const less = (...nets: string[]): Array<[string, string]> => nets.map((net) => ['Deposit', net]);
const deposit = { items: pair, shipping: five, fees: less('-3.000000'), total: '12.000000' };
it.each<[name: string, shop: Omit<Shop, 'given'>, given: Given[], chosen: Chosen, totalMinor: number, unsettled?: number, unnamed?: number]>([
  ['UM32 all items back, the deposit left', deposit, [], { ids: both }, 1000, 300],
  ['UM33 no other money covers the deposit, so the refund stops at what was paid', { ...deposit, shipping: undefined, total: '7.000000' }, [], { ids: both }, 700],
  ['UM34 shipping covers a part of the deposit', { ...deposit, shipping: ['1.000000'], total: '8.000000' }, [], { ids: both }, 800, 100],
  ['UM35 an item stays with the customer', deposit, [], { ids: [41] }, 400],
  ['UM36 the last item after an earlier one', deposit, [{ amount: '4.00', items: [[41, 1, '-4.000000']] }], { ids: [42] }, 600, 300],
  ['UM37 a part of the deposit was settled before', deposit, [{ amount: '3.00', items: [[41, 1, '-4.000000']], fees: [[70, '1.000000']] }], { ids: [42] }, 600, 200],
  ['UM38 all of the deposit was settled before', deposit, [{ amount: '1.00', items: [[41, 1, '-4.000000']], fees: [[70, '3.000000']] }], { ids: [42] }, 600],
  ['UM39 the deposit is an item, not chosen', { items: [...pair, ['-3.000000']], shipping: five, total: '12.000000' }, [], { ids: both }, 1000, 300],
  ['UM40 the deposit is an item, chosen too', { items: [...pair, ['-3.000000']], shipping: five, total: '12.000000' }, [], { ids: [41, 42, 43] }, 700],
  ['UM41 the deposit item has tax', { items: [['10.000000', '2.000000'], ['-3.000000', '-0.600000']], shipping: five, total: '13.400000' }, [], {}, 1200, 360],
  ['UM42 a cash rounding below 0 is no deposit', { items: [['10.000000']], shipping: five, fees: [['Rounding', '-0.020000']], total: '14.980000' }, [], {}, 1000],
  ['UM43 a deposit beside a cash rounding that goes back', { items: [['10.000000']], shipping: five, fees: [['Deposit', '-3.000000'], ['Rounding', '-0.020000']],
    total: '11.980000' }, [], { roundingMinor: -2 }, 998, 300],
  ['UM44 two deposits', { ...deposit, fees: less('-3.000000', '-1.000000'), total: '11.000000' }, [], { ids: both }, 1000, 400],
  ['UM45 more than one deposit was given back; the other is still open', { items: [['10.000000'], ['8.000000']], shipping: five, fees: less('-3.000000', '-1.000000'),
    total: '19.000000' }, [{ amount: '4.00', items: [[42, 1, '-8.000000']], fees: [[70, '4.000000']] }], {}, 1000, 100],
  ['UM46 a plain amount was refunded as well', { ...sold, fees: less('-3.000000'), total: '17.000000' }, [plain('5.00')], {}, 1000, 300, 500],
  ['UM47 a fee above 0 is no deposit', { ...sold, fees: [['Gift wrap', '3.000000']], total: '23.000000' }, [], {}, 1000],
  ['UM48 an earlier refund without a list of fees', deposit, [{ amount: '4.00', items: [[41, 1, '-4.000000']], fees: 'absent' }], { ids: [42] }, 600, 300],
  ['UM49 an earlier refund of a fee that cannot be read', deposit, [{ amount: '4.00', items: [[41, 1, '-4.000000']], fees: [[70, 'x']] }], { ids: [42] }, 600, 300, 0],
  ['UM51 a free item stays, everything that cost money comes back', { ...deposit, items: [...pair, ['0.000000']] }, [], { ids: both }, 1000, 300],
  ['UM52 an earlier refund took the first item back for less', deposit, [{ amount: '3.50', items: [[41, 1, '-3.500000']] }], { ids: [42] }, 600, 300],
  // What was taken off is open only as far as shipping and fees stay paid for. All that was paid is back in UM53 to UM56.
  ['UM53 three thirds of 10.00, nothing else on the order', { items: [['3.333333'], ['3.333333'], ['3.333333']], fees: less('-3.000000'), total: '7.000000' }, [],
    { ids: [41, 42, 43] }, 700],
  ['UM54 tax with parts of a cent on two items', { items: [['9.990000', '0.724275'], ['9.990000', '0.724275']], fees: less('-3.000000'), total: '18.430000' }, [],
    { ids: both }, 1843],
  ['UM55 a cash rounding above 0 that was not asked for', { items: [['9.980000']], fees: [['Deposit', '-3.000000'], ['Rounding', '0.020000']], total: '7.000000' }, [],
    {}, 700],
  ['UM56 the first item went back for less', { ...deposit, shipping: undefined, total: '7.000000' }, [{ amount: '3.50', items: [[41, 1, '-3.500000']] }],
    { ids: [42] }, 350],
  ['UM57 a cash rounding below 0 that was not asked for', { items: [['10.020000']], shipping: ['1.000000'], fees: [['Deposit', '-3.000000'], ['Rounding', '-0.020000']],
    total: '8.000000' }, [], {}, 800, 100],
  ['UM58 parts of a cent, shipping covers a part of the deposit', { items: [['3.336667'], ['3.336667'], ['3.336667']], shipping: ['1.000000'], fees: less('-3.000000'),
    total: '8.010000' }, [], { ids: [41, 42, 43] }, 801, 100],
  ['UM59 the first item went back for more', { ...deposit, shipping: ['1.000000'], total: '8.000000' }, [{ amount: '5.00', items: [[41, 1, '-5.000000']] }],
    { ids: [42] }, 300, 100],
  ['UM60 a gift card without a row paid a part', { items: [['10.000000']], shipping: five, fees: less('-3.000000'), total: '8.000000' }, [], {}, 800, 100],
  ['UM61 a plain amount covers the shipping', { ...sold, fees: less('-3.000000'), total: '17.000000' }, [plain('10.00')], {}, 700, undefined, 1000],
  ['UM62 a plain amount covers a part of the shipping', { items: [['10.000000']], shipping: five, fees: less('-3.000000'), total: '12.000000' }, [plain('4.00')],
    {}, 800, 100, 400],
  ['UM63 a part of the shipping went back', { items: [['10.000000']], shipping: five, fees: less('-3.000000'), total: '12.000000' },
    [{ amount: '3.00', shipping: [[60, '-3.000000']] }], {}, 900, 200],
  ['UM64 a fee stays paid for, not shipping', { items: [['10.000000']], fees: [['Deposit', '-3.000000'], ['Gift wrap', '2.000000']], total: '9.000000' }, [], {}, 900, 200],
  ['UM65 a cash rounding known by its mark only', { items: [['10.000000']], shipping: five, fees: [['Arrondi', '-0.020000', true]], total: '14.980000' }, [], {}, 1000],
  ['UM66 shipping below 0 is no deposit', { items: [['10.000000']], shipping: ['-2.000000'], fees: [['Gift wrap', '5.000000']], total: '13.000000' }, [], {}, 1000],
  ['UM67 two refunds each settled a part of one deposit', { items: [...pair, ['2.000000']], shipping: five, fees: less('-3.000000'), total: '14.000000' },
    [{ amount: '3.00', items: [[41, 1, '-4.000000']], fees: [[70, '1.000000']] }, { amount: '1.00', items: [[43, 1, '-2.000000']], fees: [[70, '1.000000']] }],
    { ids: [42] }, 600, 100],
  ['UM68 the money of an item is back without its quantity', deposit, [{ amount: '4.00', items: [[41, 0, '-4.000000']] }], { ids: [42] }, 600],
  ['UM69 a plain amount larger than the shipping', { items: [['10.000000']], shipping: five, fees: less('-3.000000'), total: '12.000000' }, [plain('6.00')], {}, 600, undefined, 600],
  ['UM70 shipping and a fee stay paid for together', { items: [['10.000000']], shipping: ['1.000000'], fees: [['Deposit', '-3.000000'], ['Gift wrap', '1.000000']], total: '9.000000' }, [], {}, 900, 200],
  ['UM71 the total is above the rows', { items: [['10.000000']], shipping: ['2.000000'], fees: less('-3.000000'), total: '10.000000' }, [], {}, 1000, 200],
  ['UM72 shipping given back with the sign turned round', { items: [['10.000000']], shipping: five, fees: less('-3.000000'), total: '12.000000' },
    [{ amount: '4.00', shipping: [[60, '4.000000']] }], {}, 800, 100, 0],
  ['UM50 yen', { items: [['1000']], shipping: ['500'], fees: less('-300'), total: '1200', currency: 'JPY' }, [], {}, 1000, 300],
])('%s', async (_, shop, given, chosen, totalMinor, unsettled, unnamed) => {
  const answer = await quote({ ...shop, given }, chosen);
  expect(answer.totalMinor).toBe(totalMinor);
  expect('unsettledDeductionMinor' in answer ? answer.unsettledDeductionMinor : undefined).toBe(unsettled);
  if (unnamed !== 0) expect('unnamedRefundedMinor' in answer ? answer.unnamedRefundedMinor : undefined).toBe(unnamed);
  const wire = await send({ ...shop, given }, totalMinor, chosen);
  expect(wire.body.amount).toBe(shop.currency === 'JPY' ? '1000' : (totalMinor / 100).toFixed(2));
  expect(JSON.stringify(wire)).not.toContain('unsettled');
});
