import { describe, expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder } from '../pos-order/finalize';
import { reportOrderFromPosOrder, reportOrderFromStoreOrder } from './adapters';
import { comparisonRange, daysOf, inRange, marginOf, medianMinor, salesFigures } from './sales-figures';
import type { DatePreset } from './presets';
import type { ReportLine, ReportOrder, ReportRefund } from './types';

const range = { from: '2026-11-10', to: '2026-11-10' };
const line = (overrides: Partial<ReportLine> = {}): ReportLine => ({
  key: 'p1', name: 'Coffee', quantity: 1, netMinor: 1000, taxMinor: 0, ...overrides,
});
const order = (overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id: 'o1', at: '2026-11-10T10:00:00.000Z', totalMinor: 1000, taxMinor: 0, discountMinor: 0,
  lines: [], payments: [], taxes: [], refunds: [], ...overrides,
});

describe('Where sold by channel', () => {
  const period = { range, timezone: 'UTC' };
  const storeOrder = {
    id: 'C', reference: 'C', placedAt: order().at, status: 'completed', currency: 'EUR', pricesIncludeTax: true,
    customer: null, lines: [], fees: [], shipping: [], coupons: [], taxLines: [], payments: [], refunds: [],
    discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1000,
  };

  it('splits gross and order count between WCPOS and online orders', () => {
    const orders = [
      reportOrderFromStoreOrder({ ...storeOrder, id: 'A', totalMinor: 3000, createdVia: 'woocommerce-pos' }),
      reportOrderFromStoreOrder({ ...storeOrder, id: 'B', createdVia: 'checkout' }),
      reportOrderFromStoreOrder(storeOrder),
    ];
    const { channel } = salesFigures({ ...period, orders }).whereSold;
    expect(channel).toEqual([
      { key: 'store', amountMinor: 3000, orders: 1, share: 0.6 },
      { key: 'online', amountMinor: 2000, orders: 2, share: 0.4 },
    ]);
    expect(channel.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1);
  });

  it('counts a till order as in store', () => {
    expect(salesFigures({ ...period, orders: [roundedSale(1852, 0, false)] }).whereSold.channel)
      .toEqual([{ key: 'store', amountMinor: 1850, orders: 1, share: 1 }]);
  });

  it('returns only the online row for admin orders', () => {
    const orders = ['A', 'B'].map((id) => reportOrderFromStoreOrder({ ...storeOrder, id, totalMinor: 500, createdVia: 'admin' }));
    expect(salesFigures({ ...period, orders }).whereSold.channel).toEqual([{ key: 'online', amountMinor: 1000, orders: 2, share: 1 }]);
  });

  it('keeps store first when amounts tie, even if the online order came first', () => {
    const orders = [order(), order({ id: 'store', inStore: true })];
    expect(salesFigures({ ...period, orders }).whereSold.channel.map((row) => row.key)).toEqual(['store', 'online']);
  });

  it('omits both rows for an empty period', () => {
    expect(salesFigures({ ...period, orders: [] }).whereSold.channel).toEqual([]);
  });

  it("gives a zero share, not NaN, when the period's gross is zero", () => {
    const orders = [order({ inStore: true, totalMinor: 0 })];
    const { whereSold } = salesFigures({ ...period, orders });
    expect(whereSold.channel).toEqual([{ key: 'store', amountMinor: 0, orders: 1, share: 0 }]);
  });

  it('does not subtract embedded or dated refunds from channel gross', () => {
    const sale = order({ inStore: true, totalMinor: 2000, refunds: [{ id: 'embedded', amountMinor: 500 }] });
    const refunds = [{ id: 'dated', orderId: sale.id, at: sale.at, amountMinor: 300 }];
    const { whereSold, totals } = salesFigures({ ...period, orders: [sale], refunds });
    expect(whereSold.channel).toEqual([{ key: 'store', amountMinor: 2000, orders: 1, share: 1 }]);
    expect(whereSold.channel.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(totals.grossMinor);
  });

  it('only counts orders in range and omits whereSold from the comparison', () => {
    const compare = { from: '2026-11-09', to: '2026-11-09' };
    const orders = [order({ id: 'store', at: '2026-11-09T10:00:00Z', inStore: true }), order()];
    const { whereSold, comparison } = salesFigures({ ...period, orders, compare });
    expect(whereSold.channel).toEqual([{ key: 'online', amountMinor: 1000, orders: 1, share: 1 }]);
    expect(comparison).not.toHaveProperty('whereSold');
  });
});

describe('Cashiers', () => {
  const period = { range, timezone: 'UTC' };

  it('C1 groups two cashiers by gross descending, with shares summing to one', () => {
    const orders = [order({ cashierId: 'first' }), order({ id: 'o2', cashierId: 'second' }),
      order({ id: 'o3', cashierId: 'second', totalMinor: 2000 })];
    const { cashiers } = salesFigures({ ...period, orders });
    expect(cashiers).toEqual([
      { key: 'second', amountMinor: 3000, orders: 2, share: 0.75 },
      { key: 'first', amountMinor: 1000, orders: 1, share: 0.25 },
    ]);
    expect(cashiers.reduce((sum, row) => sum + row.share, 0)).toBe(1);
  });

  it('C2 groups online and till orders without a cashier under the empty key', () => {
    const orders = [order(), roundedSale(1852, 0, false)];
    expect(salesFigures({ ...period, orders }).cashiers).toEqual([{ key: '', amountMinor: 2850, orders: 2, share: 1 }]);
  });

  it('C3 includes tax and does not subtract dated or embedded refunds from gross', () => {
    const sale = order({ cashierId: 'till', totalMinor: 2000, taxMinor: 200, refunds: [{ id: 'embedded', amountMinor: 300 }] });
    const input = { ...period, orders: [sale] };
    const refunds = [{ id: 'dated', orderId: sale.id, at: sale.at, amountMinor: 500 }];
    for (const { cashiers, totals } of [salesFigures({ ...input, refunds }), salesFigures(input)]) {
      expect(cashiers).toEqual([{ key: 'till', amountMinor: 2000, orders: 1, share: 1 }]);
      expect(cashiers.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(totals.grossMinor);
    }
  });

  it('C4 gives zero share when gross is zero', () => {
    const orders = [order({ cashierId: 'till', totalMinor: 0 })];
    expect(salesFigures({ ...period, orders }).cashiers).toEqual([{ key: 'till', amountMinor: 0, orders: 1, share: 0 }]);
  });

  it('C5 counts only in-range orders and omits cashiers from comparison', () => {
    const compare = { from: '2026-11-09', to: '2026-11-09' };
    const orders = [order({ cashierId: 'today' }), order({ id: 'earlier', at: '2026-11-09T10:00:00Z', cashierId: 'prior' })];
    const { cashiers, comparison } = salesFigures({ ...period, orders, compare });
    expect(cashiers).toEqual([{ key: 'today', amountMinor: 1000, orders: 1, share: 1 }]);
    expect(comparison?.totals.orderCount).toBe(1);
    expect(comparison).not.toHaveProperty('cashiers');
  });

  it('C6 sorts equal amounts by key ascending', () => {
    const orders = [order({ cashierId: 'alpha' }), order({ id: 'o2', cashierId: 'Zulu' })];
    expect(salesFigures({ ...period, orders }).cashiers.map((row) => row.key)).toEqual(['Zulu', 'alpha']);
  });

  it('C7 returns no rows for an empty period', () => {
    expect(salesFigures({ ...period, orders: [] }).cashiers).toEqual([]);
  });
});

describe('Brands', () => {
  const acme = { id: 'b1', name: 'Acme' };
  const input = { range, timezone: 'UTC', orders: [
    order({ totalMinor: 2400, lines: [
      line({ key: 'p1', brand: acme, quantity: 2, netMinor: 1000, costMinor: 600 }),
      line({ key: 'p3', netMinor: 700 }),
      line({ key: 'p6', brand: { id: 'y', name: 'Yew' }, netMinor: 700 }),
    ] }),
    order({ id: 'o2', totalMinor: 1900, lines: [
      line({ key: 'p2', brand: acme, netMinor: 500 }),
      line({ key: 'p4', brand: { id: 'zed', name: 'Zed' }, quantity: 3, netMinor: 700 }),
      line({ key: 'p5', brand: { id: 'a', name: 'Alpha' }, quantity: 3, netMinor: 700 }),
    ] }),
  ] };

  it('groups branded lines across orders and sorts by net, quantity, then name', () => {
    expect(salesFigures(input).brands.map(({ key, name, quantity, netMinor }) => ({ key, name, quantity, netMinor }))).toEqual([
      { key: 'b1', name: 'Acme', quantity: 3, netMinor: 1500 },
      { key: 'a', name: 'Alpha', quantity: 3, netMinor: 700 },
      { key: 'zed', name: 'Zed', quantity: 3, netMinor: 700 },
      { key: 'y', name: 'Yew', quantity: 1, netMinor: 700 },
    ]);
  });

  it('computes brand margin from costed lines and counts missing costs', () => {
    expect(salesFigures(input).brands.find(row => row.key === 'b1')?.margin).toMatchObject({
      costMinor: 600, costedNetMinor: 1000, missingLines: 1, marginPct: 0.4,
    });
  });

  it('returns no brands for unbranded lines or an empty period', () => {
    expect(salesFigures({ ...input, orders: [order({ lines: [line()] })] }).brands).toEqual([]);
    expect(salesFigures({ ...input, orders: [] }).brands).toEqual([]);
  });

  it('excludes branded lines outside the report range', () => {
    const outside = order({ at: '2026-11-09T10:00:00Z', lines: [line({ brand: acme })] });
    expect(salesFigures({ ...input, orders: [outside] }).brands).toEqual([]);
  });

  it('keeps all lines in categories, including unbranded lines', () => {
    expect(salesFigures(input).categories).toMatchObject([{ key: '', quantity: 11, netMinor: 4300 }]);
  });
});

describe('hourly bucket (#1232)', () => {
  const day = { from: '2026-11-11', to: '2026-11-11' };
  const timezone = 'Pacific/Auckland';
  const orders = [
    order({ id: 'a', at: '2026-11-10T11:30:00Z', totalMinor: 100 }),
    order({ id: 'b', at: '2026-11-10T20:15:00Z', totalMinor: 200 }),
    order({ id: 'c', at: '2026-11-10T20:45:00Z', totalMinor: 300 }),
    order({ id: 'd', at: '2026-11-11T10:59:00Z', totalMinor: 400 }),
  ];

  it('omits hourly from both periods by default', () => {
    const result = salesFigures({ orders, timezone, range: day, compare: range });
    expect('hourly' in result).toBe(false);
    expect('hourly' in result.comparison!).toBe(false);
  });

  it('omits hourly for a two-day range', () => {
    const result = salesFigures({ orders, timezone, range: { from: range.from, to: day.to }, bucket: 'hour' });
    expect('hourly' in result).toBe(false);
  });

  it('places orders in 24 store-local hours, including midnight', () => {
    const { hourly, totals } = salesFigures({ orders, timezone, range: day, bucket: 'hour' });
    const expected = Array.from({ length: 24 }, (_, hour) => ({ hour, grossMinor: 0, orderCount: 0, refundsMinor: 0 }));
    expected[0] = { hour: 0, grossMinor: 100, orderCount: 1, refundsMinor: 0 };
    expected[9] = { hour: 9, grossMinor: 500, orderCount: 2, refundsMinor: 0 };
    expected[23] = { hour: 23, grossMinor: 400, orderCount: 1, refundsMinor: 0 };
    expect(hourly).toEqual(expected);
    expect(hourly!.reduce((sum, point) => sum + point.grossMinor, 0)).toBe(totals.grossMinor);
  });

  it('places a dated refund by its own hour rather than the order hour', () => {
    const refunds = [{ id: 'r1', orderId: 'a', at: '2026-11-11T01:15:00', amountMinor: 50 }];
    const { hourly } = salesFigures({ orders, refunds, timezone, range: day, bucket: 'hour' });
    expect(hourly?.map((point) => point.refundsMinor)).toEqual(Array.from({ length: 24 }, (_, hour) => hour === 14 ? 50 : 0));
  });

  it('places comparison orders in the comparison day’s hourly points', () => {
    const { comparison } = salesFigures({ orders: [...orders, order()], timezone, range: day, compare: range, bucket: 'hour' });
    expect(comparison?.hourly).toHaveLength(24);
    expect(comparison?.hourly?.filter((point) => point.orderCount)).toEqual([
      { hour: 23, grossMinor: 1000, orderCount: 1, refundsMinor: 0 },
    ]);
  });

  it('counts both occurrences of 02:30 in the same hour when daylight time ends', () => {
    const { hourly } = salesFigures({ timezone, range: { from: '2026-04-05', to: '2026-04-05' }, bucket: 'hour', orders: [
      order({ at: '2026-04-04T13:30:00Z' }), order({ id: 'o2', at: '2026-04-04T14:30:00Z' }),
    ] });
    expect(hourly).toHaveLength(24);
    expect(hourly?.[2]).toEqual({ hour: 2, grossMinor: 2000, orderCount: 2, refundsMinor: 0 });
  });

  it('leaves the skipped hour at zero when daylight time starts', () => {
    const { hourly } = salesFigures({ timezone, range: { from: '2026-09-27', to: '2026-09-27' }, bucket: 'hour', orders: [
      order({ at: '2026-09-26T13:30:00Z' }), order({ id: 'o2', at: '2026-09-26T14:30:00Z' }),
    ] });
    expect(hourly).toHaveLength(24);
    expect(hourly?.[1].orderCount).toBe(1);
    expect(hourly?.[2].orderCount).toBe(0);
    expect(hourly?.[3].orderCount).toBe(1);
  });

  it('agrees with the daily series for gross, orders and refunds in both periods', () => {
    const refunds = [
      { id: 'r1', orderId: 'a', at: '2026-11-11T01:00:00Z', amountMinor: 50 },
      { id: 'r2', orderId: 'o1', at: '2026-11-10T10:30:00Z', amountMinor: 75 },
    ];
    const result = salesFigures({ orders: [...orders, order()], refunds, timezone, range: day, compare: range, bucket: 'hour' });
    for (const period of [result, result.comparison!]) {
      for (const field of ['grossMinor', 'orderCount', 'refundsMinor'] as const) {
        expect(period.hourly!.reduce((sum, point) => sum + point[field], 0)).toBe(period.series[0][field]);
      }
    }
  });

  it('sets no comparison hourly unless the report is one day too', () => {
    const result = salesFigures({ orders, timezone, range: { from: range.from, to: day.to }, compare: range, bucket: 'hour' });
    expect('hourly' in result).toBe(false);
    expect('hourly' in result.comparison!).toBe(false);
  });

  it('leaves the comparison without hourly when only the report is one day', () => {
    const compare = { from: '2026-11-04', to: range.to };
    const result = salesFigures({ orders, timezone, range: day, compare, bucket: 'hour' });
    expect(result.hourly).toHaveLength(24);
    expect('hourly' in result.comparison!).toBe(false);
  });

  it('places orders by the device zone when timezone is device', () => {
    const at = '2026-11-11T12:00:00Z';
    const instant = new Date(at);
    const expected = instant.getHours();
    const month = String(instant.getMonth() + 1).padStart(2, '0');
    const date = `${instant.getFullYear()}-${month}-${String(instant.getDate()).padStart(2, '0')}`;
    const { hourly } = salesFigures({ orders: [order({ at })], timezone: 'device', range: { from: date, to: date }, bucket: 'hour' });
    expect(hourly?.[expected].orderCount).toBe(1);
  });
});

it('counts a split sale once per method by its payments', () => {
  const result = salesFigures({ range, timezone: 'UTC', orders: [
    order({ payments: [{ method: 'cash', amountMinor: 400 }, { method: 'external', amountMinor: 600 }] }),
    order({ id: 'o2', totalMinor: 500, payments: [{ method: 'cash', amountMinor: 300 }, { method: 'cash', amountMinor: 200 }] }),
  ] });
  expect(result.payments).toEqual({ rows: [
    { method: 'cash', label: '', amountMinor: 900, orders: 2 },
    { method: 'external', label: '', amountMinor: 600, orders: 1 },
  ], takenMinor: 1500 });
});

it('names an unpaid or unknown remainder, and Taken leaves out the unpaid', () => {
  const result = salesFigures({ range, timezone: 'UTC', orders: [
    order({ totalMinor: 800, needsPayment: true }), order({ id: 'o2', totalMinor: 300 }),
  ] });
  expect(result.payments).toEqual({ rows: [
    { method: 'unpaid', label: '', amountMinor: 800, orders: 1 },
    { method: 'unknown', label: '', amountMinor: 300, orders: 1 },
  ], takenMinor: 300 });
});

describe('refunds on the period’s sales', () => {
  const period = { range, timezone: 'UTC' };
  const sale = order({ id: 'A', reference: '1042', totalMinor: 10000, refunds: [
    { id: 'r1', amountMinor: 1000 }, { id: 'r2', amountMinor: 500 },
  ] });

  it('P1 keeps each refund in order and counts only the period’s refunded orders', () => {
    const { refunds } = salesFigures({ ...period, orders: [
      sale, order({ id: 'B', totalMinor: 5000, refunds: [{ id: 'r3', amountMinor: 500 }] }),
      order({ id: 'C', totalMinor: 5000 }), { ...sale, id: 'D', at: '2026-11-09T10:00:00Z' },
    ] });
    expect(refunds.embedded).toStrictEqual({ count: 3, orders: 2, rows: [
      { id: 'r1', orderId: 'A', orderReference: '1042', amountMinor: 1000 },
      { id: 'r2', orderId: 'A', orderReference: '1042', amountMinor: 500 },
      { id: 'r3', orderId: 'B', amountMinor: 500 },
    ] });
    expect(refunds.amountMinor).toBe(0);
  });

  it('P2 omits embedded for both empty and populated dated lists', () => {
    for (const refunds of [[], [{ id: 'r', orderId: sale.id, at: sale.at, amountMinor: 700 }]]) {
      expect(salesFigures({ ...period, orders: [sale], refunds }).refunds).not.toHaveProperty('embedded');
    }
  });

  it.each([['P3', -500, 500], ['P4', 0, 0]] as const)('%s counts the row and its order for %i', (_, amountMinor, amount) => {
    const orders = [order({ refunds: [{ id: 'r', amountMinor }] })];
    expect(salesFigures({ ...period, orders }).refunds.embedded).toStrictEqual({
      count: 1, orders: 1, rows: [{ id: 'r', orderId: 'o1', amountMinor: amount }],
    });
  });
});

it('counts a refund on the day it was made, not on its order\'s day', () => {
  const orders = [order({ at: '2026-11-02T10:00:00.000Z' })];
  const refunds: ReportRefund[] = [{ id: 'r1', orderId: 'o1', at: '2026-11-04T09:00:00.000Z', amountMinor: 250 }];
  const input = { orders, refunds, timezone: 'UTC' };
  const saleDay = salesFigures({ ...input, range: { from: '2026-11-02', to: '2026-11-02' } });
  expect(saleDay.totals).toMatchObject({ grossMinor: 1000, refundsMinor: 0 });
  const refundDay = salesFigures({ ...input, range: { from: '2026-11-04', to: '2026-11-04' } });
  expect(refundDay.totals).toMatchObject({ grossMinor: 0, orderCount: 0, refundsMinor: 250 });
  expect(refundDay.refunds).toEqual({ count: 1, amountMinor: 250, orders: 1, rows: refunds });
  expect(salesFigures({ ...input, range: { from: '2026-11-02', to: '2026-11-04' } }).series).toEqual([
    { day: '2026-11-02', grossMinor: 1000, orderCount: 1, refundsMinor: 0 },
    { day: '2026-11-03', grossMinor: 0, orderCount: 0, refundsMinor: 0 },
    { day: '2026-11-04', grossMinor: 0, orderCount: 0, refundsMinor: 250 },
  ]);
});

it('splits days at the store\'s midnight, not UTC\'s', () => {
  const orders = [
    order({ at: '2026-11-09T12:59:00.000Z', totalMinor: 1000 }),
    order({ id: 'o2', at: '2026-11-09T13:01:00.000Z', totalMinor: 500 }),
  ];
  const timezone = 'Australia/Sydney';
  expect(salesFigures({ orders, timezone, range: { from: '2026-11-09', to: '2026-11-09' } }).totals)
    .toMatchObject({ grossMinor: 1000, orderCount: 1 });
  expect(salesFigures({ orders, timezone, range }).totals).toMatchObject({ grossMinor: 500, orderCount: 1 });
  expect(salesFigures({ orders, timezone, range: { from: '2026-11-09', to: '2026-11-10' } }).series).toEqual([
    { day: '2026-11-09', grossMinor: 1000, orderCount: 1, refundsMinor: 0 },
    { day: '2026-11-10', grossMinor: 500, orderCount: 1, refundsMinor: 0 },
  ]);
  expect(inRange(orders[0].at, range, timezone)).toBe(false);
  expect(inRange(orders[1].at, range, timezone)).toBe(true);
  expect(salesFigures({ orders: [], timezone, range, refunds: [
    { id: 'r1', orderId: 'old', at: orders[0].at, amountMinor: 100 },
    { id: 'r2', orderId: 'old', at: orders[1].at, amountMinor: 200 },
  ] }).series).toEqual([{ day: '2026-11-10', grossMinor: 0, orderCount: 0, refundsMinor: 200 }]);
});

it('gives no margin for a missing cost, never 0', () => {
  for (const missing of [line(), line({ costMinor: null }), line({ costMinor: NaN }), line({ costMinor: Infinity })]) {
    expect(marginOf([missing])).toEqual({
      costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 1, missingQuantity: 1,
    });
  }
  expect(marginOf([line({ costMinor: 600 }), line({ netMinor: 500 })])).toEqual({
    costedNetMinor: 1000, costMinor: 600, profitMinor: 400, marginPct: 0.4, missingLines: 1, missingQuantity: 1,
  });
  expect(marginOf([line({ netMinor: 500, costMinor: 0 })]).marginPct).toBe(1);
  expect(marginOf([line({ netMinor: 0, costMinor: 0 })]).marginPct).toBeNull();
  expect(marginOf([line({ quantity: -2 }), line({ quantity: Infinity })]).missingQuantity).toBe(2);
  expect(salesFigures({ orders: [order({ lines: [line()] })], range, timezone: 'UTC' }).products[0].margin.marginPct).toBeNull();
});

it('computes the comparison range on the same orders', () => {
  const orders = [order({ at: '2026-11-09T10:00:00.000Z', totalMinor: 700 }), order({ id: 'o2' })];
  const refunds = [{ id: 'r1', orderId: 'o1', at: orders[0].at, amountMinor: 200 }];
  const result = salesFigures({ orders, refunds, range, compare: comparisonRange(range, 'previous'), timezone: 'UTC' });
  expect(result.totals.grossMinor).toBe(1000);
  expect(result.comparison?.range).toEqual({ from: '2026-11-09', to: '2026-11-09' });
  expect(result.comparison?.totals).toMatchObject({ grossMinor: 700, refundsMinor: 200 });
  expect(result.comparison?.series).toEqual([{ day: '2026-11-09', grossMinor: 700, orderCount: 1, refundsMinor: 200 }]);
  expect('comparison' in salesFigures({ orders, range, timezone: 'UTC' })).toBe(false);
});

it('shifts comparison ranges by day, week and month', () => {
  expect(comparisonRange(range, 'previous')).toEqual({ from: '2026-11-09', to: '2026-11-09' });
  expect(comparisonRange({ from: '2026-11-03', to: '2026-11-09' }, 'previous')).toEqual({ from: '2026-10-27', to: '2026-11-02' });
  expect(comparisonRange({ from: '2026-10-01', to: '2026-10-31' }, 'previous')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  expect(comparisonRange(range, 'week')).toEqual({ from: '2026-11-03', to: '2026-11-03' });
  expect(comparisonRange({ from: '2024-03-01', to: '2024-03-31' }, 'previous')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  expect(comparisonRange({ from: '2026-01-01', to: '2026-01-31' }, 'previous')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
});

// [from, to] → [from, to] of the comparison, as `YYYY-MM-DD` pairs.
const compared = (pairs: [string, string, string, string][], mode: 'previous' | 'week', preset?: DatePreset) => {
  for (const [from, to, expectedFrom, expectedTo] of pairs) {
    expect(comparisonRange({ from, to }, mode, preset), `${from}…${to}`).toEqual({ from: expectedFrom, to: expectedTo });
  }
};

it('compares a running week with the same weekdays of the week before', () => {
  compared([
    ['2026-11-09', '2026-11-11', '2026-11-02', '2026-11-04'],
    ['2026-11-09', '2026-11-15', '2026-11-02', '2026-11-08'],
    ['2026-11-09', '2026-11-09', '2026-11-02', '2026-11-02'],
    ['2024-02-26', '2024-02-29', '2024-02-19', '2024-02-22'],
  ], 'previous', 'thisWeek');
});

it('compares a running month with the same days of the month before', () => {
  compared([
    ['2026-11-01', '2026-11-10', '2026-10-01', '2026-10-10'],
    ['2026-11-01', '2026-11-01', '2026-10-01', '2026-10-01'],
    ['2026-04-01', '2026-04-03', '2026-03-01', '2026-03-03'],
    ['2026-10-01', '2026-10-31', '2026-09-01', '2026-09-30'],
    ['2024-03-01', '2024-03-31', '2024-02-01', '2024-02-29'],
    ['2024-02-01', '2024-02-29', '2024-01-01', '2024-01-31'],
    ['2026-03-01', '2026-03-30', '2026-02-01', '2026-03-02'],
  ], 'previous', 'thisMonth');
  compared([['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30']], 'previous', 'lastMonth');
});

it('compares a custom range by its length', () => {
  compared([
    ['2026-11-04', '2026-11-06', '2026-10-28', '2026-10-30'],
    ['2026-01-15', '2026-02-28', '2025-12-15', '2026-01-28'],
    ['2026-01-02', '2026-03-01', '2025-12-02', '2026-01-29'],
    ['2024-03-31', '2024-04-10', '2024-02-29', '2024-03-10'],
    ['2026-09-01', '2026-09-30', '2026-08-01', '2026-08-31'],
  ], 'previous');
});

it('compares today and yesterday with the day before or the same weekday last week', () => {
  compared([['2026-11-10', '2026-11-10', '2026-11-09', '2026-11-09'], ['2024-03-01', '2024-03-01', '2024-02-29', '2024-02-29']], 'previous', 'today');
  compared([['2026-11-10', '2026-11-10', '2026-11-03', '2026-11-03']], 'week', 'today');
  compared([['2026-11-09', '2026-11-09', '2026-11-08', '2026-11-08']], 'previous', 'yesterday');
  compared([['2026-11-09', '2026-11-09', '2026-11-02', '2026-11-02']], 'week', 'yesterday');
});

it('groups products, categories and taxes', () => {
  const tax = { ratePpm: 100000, code: 'vat', label: 'VAT', taxMinor: 100, netMinor: 1000 };
  const result = salesFigures({ range, timezone: 'UTC', orders: [
    order({ lines: [line({ category: { id: 'c1', name: 'Drinks' }, costMinor: 600 }),
      line({ key: 'p2', name: 'Bag', quantity: 2, netMinor: 200 })], taxes: [tax,
      { ratePpm: 50000, label: 'Reduced', taxMinor: 10, netMinor: 200 }] }),
    order({ id: 'o2', lines: [line({ name: 'Renamed', quantity: 2, netMinor: 500, costMinor: 300 })], taxes: [
      { ...tax, label: 'New label', taxMinor: 50, netMinor: 500 },
      { ratePpm: 50000, label: 'Reduced', taxMinor: 5, netMinor: null },
    ] }),
  ] });
  expect(result.products.map(({ key, name, quantity, netMinor }) => ({ key, name, quantity, netMinor }))).toEqual([
    { key: 'p1', name: 'Coffee', quantity: 3, netMinor: 1500 }, { key: 'p2', name: 'Bag', quantity: 2, netMinor: 200 },
  ]);
  expect(result.products[0].margin).toMatchObject({ costMinor: 900, costedNetMinor: 1500, marginPct: 0.4 });
  expect(result.categories.map(({ key, name, quantity, netMinor }) => ({ key, name, quantity, netMinor }))).toEqual([
    { key: 'c1', name: 'Drinks', quantity: 1, netMinor: 1000 }, { key: '', name: '', quantity: 4, netMinor: 700 },
  ]);
  expect(result.categories[1].margin).toMatchObject({ costMinor: 300, costedNetMinor: 500, missingLines: 1, missingQuantity: 2 });
  expect(result.taxes).toEqual([
    { key: JSON.stringify([100000, 'vat']), ...tax, taxMinor: 150, netMinor: 1500 },
    { key: JSON.stringify([50000, 'Reduced']), ratePpm: 50000, label: 'Reduced', taxMinor: 15, netMinor: null },
  ]);
});

it('counts a non-finite quantity as zero items', () => {
  const result = salesFigures({ range, timezone: 'UTC', orders: [order({
    lines: [line({ quantity: NaN }), line({ quantity: 0 }), line({ quantity: 2 })],
  })] });
  expect(result.totals.items).toBe(2);
  expect(result.products[0].quantity).toBe(2);
  expect(result.categories[0].quantity).toBe(2);
});

it('lists inclusive calendar days and returns zeros for an empty period', () => {
  expect(daysOf({ from: '2024-02-28', to: '2024-03-01' })).toEqual(['2024-02-28', '2024-02-29', '2024-03-01']);
  expect(daysOf({ from: '2026-11-11', to: '2026-11-10' })).toEqual([]);
  const result = salesFigures({ orders: [], range, timezone: 'UTC' });
  expect(result.totals).toEqual({
    grossMinor: 0, netMinor: 0, taxMinor: 0, discountMinor: 0, refundsMinor: 0, embeddedRefundsMinor: 0, roundingMinor: 0,
    orderCount: 0, averageMinor: 0, medianMinor: 0, largestMinor: null, items: 0, refundBasis: 'embedded', grossAfterRefundsMinor: 0,
    margin: { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 0, missingQuantity: 0 },
  });
  expect(result.series).toEqual([{ day: range.from, grossMinor: 0, orderCount: 0, refundsMinor: 0 }]);
  expect(result.payments).toEqual({ rows: [], takenMinor: 0 });
});

it('keeps gross separate from dated and embedded refunds', () => {
  const result = salesFigures({ range, timezone: 'UTC', orders: [
    order({ totalMinor: 1000, taxMinor: 100, discountMinor: 50, lines: [line({ netMinor: 900, costMinor: 600 })],
      refunds: [{ id: 'embedded', amountMinor: -200 }] }),
    order({ id: 'o2', totalMinor: 501, taxMinor: 50, discountMinor: 25 }),
    order({ id: 'excluded', at: '2026-11-11T00:00:00.000Z', refunds: [{ id: 'other', amountMinor: 999 }] }),
  ], refunds: [
    { id: 'r1', orderId: 'o1', at: '2026-11-10T10:00:00.000Z', amountMinor: 100 },
    { id: 'r2', orderId: 'o1', at: '2026-11-10T11:00:00.000Z', amountMinor: 150 },
  ] });
  expect(result.totals).toEqual({
    grossMinor: 1501, netMinor: 1351, taxMinor: 150, discountMinor: 75, refundsMinor: 250, embeddedRefundsMinor: 200, roundingMinor: 0,
    orderCount: 2, averageMinor: 751, medianMinor: 751, largestMinor: 1000, items: 1, refundBasis: 'dated', grossAfterRefundsMinor: 1251,
    margin: { costedNetMinor: 900, costMinor: 600, profitMinor: 300, marginPct: 1 / 3, missingLines: 0, missingQuantity: 0 },
  });
  expect(result.refunds).toEqual({ count: 2, amountMinor: 250, orders: 1, rows: [
    { id: 'r1', orderId: 'o1', at: '2026-11-10T10:00:00.000Z', amountMinor: 100 },
    { id: 'r2', orderId: 'o1', at: '2026-11-10T11:00:00.000Z', amountMinor: 150 },
  ] });
});

it('keeps the first non-empty payment label and sorts ties by method', () => {
  const result = salesFigures({ range, timezone: 'UTC', orders: [order({ totalMinor: 600, payments: [
    { method: 'external', label: 'Card', amountMinor: 300 }, { method: 'cash', label: '', amountMinor: 100 },
    { method: 'cash', label: 'Cash', amountMinor: 100 }, { method: 'cash', label: 'Changed', amountMinor: 100 },
  ] })] });
  expect(result.payments.rows).toEqual([
    { method: 'cash', label: 'Cash', amountMinor: 300, orders: 1 },
    { method: 'external', label: 'Card', amountMinor: 300, orders: 1 },
  ]);
});

it('sorts product and category ties by quantity then name', () => {
  const lines = [
    line({ key: 'z', name: 'Zebra', quantity: 1 }), line({ key: 'b', name: 'Bag', quantity: 2 }),
    line({ key: 'a', name: 'Apple', quantity: 2 }),
  ].map((item) => ({ ...item, category: { id: item.key, name: item.name } }));
  const result = salesFigures({ range, timezone: 'UTC', orders: [order({ lines })] });
  expect(result.products.map((row) => row.key)).toEqual(['a', 'b', 'z']);
  expect(result.categories.map((row) => row.key)).toEqual(['a', 'b', 'z']);
});

const spread = (totals: number[]) => salesFigures({ range, timezone: 'UTC', orders: totals.map((totalMinor, index) => order({ id: `o${index}`, totalMinor })) }).totals;

it('median is the middle order total for an odd count', () => {
  expect(spread([500, 100, 300])).toMatchObject({ medianMinor: 300, largestMinor: 500 });
});

it('median of an even count is the mean of the two middle totals, rounded', () => {
  expect(spread([100, 201, 300, 400])).toMatchObject({ medianMinor: 251, largestMinor: 400 });
});

it('no orders: median 0, largest null', () => {
  expect(spread([])).toMatchObject({ medianMinor: 0, largestMinor: null });
});

it('medianMinor: none is 0, odd is the middle, even rounds the mean', () => {
  expect(medianMinor([])).toBe(0);
  expect(medianMinor([900, 100, 500])).toBe(500);
  expect(medianMinor([100, 400, 201, 900])).toBe(301);
  expect(medianMinor([1, 2])).toBe(2);
});

/** ADR-094: one line taken in cash with a -2 rounding entry (the cashRounding capability on). */
function roundedSale(unitMinor: number, ratePpm: number, pricesIncludeTax: boolean) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => ratePpm, pricesIncludeTax } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: unitMinor, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: unitMinor - 2, tenderedMinor: unitMinor - 2, changeMinor: 0 }, { minor: -2 });
  return reportOrderFromPosOrder(finalizeOrder(builder.getSnapshot(), {
    capabilities: { orderCreate: 12, cashRounding: true }, now: new Date('2026-11-10T10:00:00.000Z'),
  }));
}

// Front desk, 22 Nov, Q3: net = gross - tax - rounding, so net is the product rows' net.
it('salesFigures reports roundingMinor -2 and net sales equal to the product rows', () => {
  const { totals, products } = salesFigures({ range, timezone: 'UTC', orders: [roundedSale(102, 0, false)] });
  expect(totals).toMatchObject({ roundingMinor: -2, grossMinor: 100, netMinor: 102, taxMinor: 0 });
  expect(totals.netMinor).toBe(products.reduce((sum, row) => sum + row.netMinor, 0));
  expect(totals.grossMinor).toBe(totals.netMinor + totals.taxMinor + totals.roundingMinor);
});

it('a taxed rounded sale: gross 10.00 = net 9.11 + tax 0.91 + rounding -0.02', () => {
  const { totals } = salesFigures({ range, timezone: 'UTC', orders: [roundedSale(1002, 100_000, true)] });
  expect(totals).toMatchObject({ grossMinor: 1000, netMinor: 911, taxMinor: 91, roundingMinor: -2 });
  expect(totals.netMinor + totals.taxMinor + totals.roundingMinor).toBe(totals.grossMinor);
});

describe('one refund figure per report (ADR-081 decision 7)', () => {
  const refunded = order({ totalMinor: 2000, refunds: [{ id: 'r1', amountMinor: 300 }] });
  const dated: ReportRefund[] = [{ id: 'r1', orderId: 'o1', at: '2026-11-10T12:00:00.000Z', amountMinor: 300 }];

  it('F1 subtracts a refund carried both dated and embedded once, by the dated basis', () => {
    const { totals } = salesFigures({ range, timezone: 'UTC', orders: [refunded], refunds: dated });
    expect(totals).toMatchObject({ refundsMinor: 300, embeddedRefundsMinor: 300, refundBasis: 'dated', grossAfterRefundsMinor: 1700 });
  });

  it('F2 uses the embedded basis when no dated refunds are given', () => {
    const { totals } = salesFigures({ range, timezone: 'UTC', orders: [refunded] });
    expect(totals).toMatchObject({ refundsMinor: 0, refundBasis: 'embedded', grossAfterRefundsMinor: 1700 });
  });

  it('F3 keeps the dated basis for an empty list and leaves the embedded refund unsubtracted', () => {
    const { totals } = salesFigures({ range, timezone: 'UTC', orders: [refunded], refunds: [] });
    expect(totals).toMatchObject({ refundBasis: 'dated', grossAfterRefundsMinor: 2000, embeddedRefundsMinor: 300 });
  });

  it('F4 takes a taxed refund off gross only', () => {
    const taxed = order({ totalMinor: 1150, taxMinor: 150, lines: [line({ netMinor: 1000, taxMinor: 150 })],
      taxes: [{ ratePpm: 150_000, label: 'VAT', taxMinor: 150, netMinor: 1000 }] });
    const result = salesFigures({ range, timezone: 'UTC', orders: [taxed], refunds: [{ ...dated[0], amountMinor: 1150 }] });
    expect(result.totals).toMatchObject({ grossMinor: 1150, grossAfterRefundsMinor: 0, netMinor: 1000, taxMinor: 150 });
    expect(result.products[0].netMinor).toBe(1000);
    expect(result.taxes[0]).toMatchObject({ taxMinor: 150, netMinor: 1000 });
  });

  it('F5 places a refund on its store day across UTC midnight', () => {
    const { totals, refunds } = salesFigures({ range, timezone: 'America/New_York', orders: [], refunds: [
      { id: 'late', orderId: 'o1', at: '2026-11-11T04:30:00.000Z', amountMinor: 100 },
      { id: 'next', orderId: 'o1', at: '2026-11-11T05:30:00.000Z', amountMinor: 40 },
    ] });
    expect(totals).toMatchObject({ refundsMinor: 100, grossAfterRefundsMinor: -100 });
    expect(refunds.count).toBe(1);
  });

  it("F6 gives the comparison period its own basis and figure", () => {
    const { comparison } = salesFigures({ range, compare: { from: '2026-11-09', to: '2026-11-09' }, timezone: 'UTC',
      orders: [order({ at: '2026-11-09T10:00:00.000Z' })],
      refunds: [{ ...dated[0], at: '2026-11-09T11:00:00.000Z', amountMinor: 200 }] });
    expect(comparison?.totals).toMatchObject({ refundBasis: 'dated', grossMinor: 1000, refundsMinor: 200, grossAfterRefundsMinor: 800 });
  });
});

describe('refunds.rows (the Refunds panel)', () => {
  it('P1 holds exactly the in-range refunds, in input order', () => {
    const input: ReportRefund[] = [
      { id: 'later', orderId: 'o1', at: '2026-11-10T15:00:00.000Z', amountMinor: 300, reason: 'Damaged' },
      { id: 'outside', orderId: 'o1', at: '2026-11-09T12:00:00.000Z', amountMinor: 500 },
      { id: 'earlier', orderId: 'o2', at: '2026-11-10T09:00:00.000Z', amountMinor: 100 },
    ];
    const { refunds } = salesFigures({ range, timezone: 'UTC', orders: [order()], refunds: input });
    expect(refunds.rows).toEqual([input[0], input[2]]);
  });

  it('P2 is [] on the embedded basis (refunds undefined)', () => {
    const { refunds } = salesFigures({ range, timezone: 'UTC', orders: [order({ refunds: [{ id: 'e', amountMinor: 200 }] })] });
    expect(refunds.rows).toEqual([]);
  });
});

describe('dated refund corrections', () => {
  const sale = order({ totalMinor: 10000 });
  const refund = { id: 'r', orderId: sale.id, at: sale.at, amountMinor: 1000 };
  const correction: ReportRefund = { ...refund, id: 'c', kind: 'correction', amountMinor: -1000 };
  const invalid = { ...refund, id: 'bad', orderId: 'other', amountMinor: -1000 };
  const period = { range, timezone: 'UTC', orders: [sale] };

  it.each([
    ['T1', [refund], 1, 1, 1000, 9000],
    ['T2', [refund, correction], 1, 1, 0, 10000],
    ['T3', [correction], 0, 0, -1000, 11000],
    ['T4', [refund, { ...correction, amountMinor: -400 }], 1, 1, 600, 9400],
    ['T5', [refund, { ...refund, id: 'r2', orderId: 'o2' }, correction], 2, 2, 1000, 9000],
    ['T8', [], 0, 0, 0, 10000],
  ] as const)('1 %s sums signed amounts and counts only refunds and their orders', (_, rows, count, orders, amountMinor, grossAfterRefundsMinor) => {
    const result = salesFigures({ ...period, refunds: rows });
    expect(result.refunds).toEqual({ count, orders, amountMinor, rows });
    expect(result.totals).toMatchObject({ refundsMinor: amountMinor, grossAfterRefundsMinor });
  });

  it.each([
    ['T6', [refund, invalid], 1, 1000],
    ['T7', [invalid], 0, 0],
  ] as const)('2 %s keeps an uncounted row in order but out of every figure', (_, rows, count, amountMinor) => {
    const result = salesFigures({ ...period, refunds: rows, bucket: 'hour' });
    expect(result.refunds).toEqual({ count, orders: count, amountMinor, rows });
    expect(result.totals).toMatchObject({ refundsMinor: amountMinor, grossAfterRefundsMinor: 10000 - amountMinor, uncountedRefunds: 1 });
    expect(result.series[0].refundsMinor).toBe(amountMinor);
    expect(result.hourly?.[10].refundsMinor).toBe(amountMinor);
  });

  const day2 = { from: '2026-11-11', to: '2026-11-11' };
  const later = { ...correction, at: '2026-11-11T14:00:00Z' };
  const days = { range: day2, compare: range, timezone: 'UTC', orders: [sale, order({ id: 'o2', at: later.at, totalMinor: 10000 })],
    refunds: [refund, later] };

  it('3 T9 keeps the correction in day two and the refund in the comparison', () => {
    const result = salesFigures(days);
    expect(result.refunds).toMatchObject({ count: 0, orders: 0, amountMinor: -1000 });
    expect(result.totals).toMatchObject({ refundsMinor: -1000, grossAfterRefundsMinor: 11000 });
    expect(result.comparison?.totals).toMatchObject({ refundsMinor: 1000, grossAfterRefundsMinor: 9000 });
    expect(salesFigures({ ...days, range }).refunds).toMatchObject({ count: 1, orders: 1, amountMinor: 1000 });
  });

  it('4 places the signed correction on its own day and hour', () => {
    const both = salesFigures({ ...days, range: { from: range.from, to: day2.to } });
    expect(both.series.map(point => point.refundsMinor)).toEqual([1000, -1000]);
    const result = salesFigures({ ...days, bucket: 'hour' });
    expect(result.hourly?.map(point => point.refundsMinor)).toEqual(Array.from({ length: 24 }, (_, i) => i === 14 ? -1000 : 0));
    expect(result.comparison?.hourly?.[10].refundsMinor).toBe(1000);
  });

  it('5 omits uncountedRefunds when all rows count and tracks the comparison separately', () => {
    const clean = salesFigures(days);
    expect(clean.totals).not.toHaveProperty('uncountedRefunds');
    expect(clean.comparison?.totals).not.toHaveProperty('uncountedRefunds');
    const result = salesFigures({ ...days, refunds: [invalid, { ...correction, amountMinor: 1 }, { ...later, amountMinor: 10.5 }] });
    expect(result.totals.uncountedRefunds).toBe(1);
    expect(result.comparison?.totals.uncountedRefunds).toBe(2);
  });

  it('F1 adds unreadableRefunds to uncountedRefunds and changes no other field', () => {
    const input = { ...period, refunds: [], bucket: 'hour' as const };
    const without = salesFigures(input);
    expect(salesFigures({ ...input, unreadableRefunds: 2 }))
      .toStrictEqual({ ...without, totals: { ...without.totals, uncountedRefunds: 2 } });
  });

  it.each([0, undefined, -1, 1.5, NaN])('F2 ignores unreadableRefunds %s', (unreadableRefunds) => {
    expect(salesFigures({ ...period, refunds: [], unreadableRefunds }).totals).not.toHaveProperty('uncountedRefunds');
  });

  it('F3 adds unreadableRefunds to the report period, never to the comparison', () => {
    const clean = salesFigures({ ...days, unreadableRefunds: 2 });
    expect(clean.totals.uncountedRefunds).toBe(2);
    expect(clean.comparison?.totals).not.toHaveProperty('uncountedRefunds');
    const dated = salesFigures({ ...days, refunds: [invalid], unreadableRefunds: 2 });
    expect(dated.totals.uncountedRefunds).toBe(2);
    expect(dated.comparison?.totals.uncountedRefunds).toBe(1);
  });

  it('LO1 names unscoped refunds and unreadable orders in their own counts and changes no other field', () => {
    const input = { ...period, refunds: [], bucket: 'hour' as const, unreadableRefunds: 1 };
    const without = salesFigures(input);
    expect(salesFigures({ ...input, unscopedRefunds: 2, unreadableRefundOrders: 3 }))
      .toStrictEqual({ ...without, totals: { ...without.totals, unscopedRefunds: 2, unreadableRefundOrders: 3 } });
  });

  it.each([0, undefined, -1, 1.5, NaN, Infinity])('LO2 ignores unscopedRefunds and unreadableRefundOrders %s', (count) => {
    const { totals } = salesFigures({ ...period, refunds: [], unscopedRefunds: count, unreadableRefundOrders: count });
    expect(totals).not.toHaveProperty('unscopedRefunds');
    expect(totals).not.toHaveProperty('unreadableRefundOrders');
  });

  it('LO3 names them for the report period, never for the comparison', () => {
    const { totals, comparison } = salesFigures({ ...days, unscopedRefunds: 2, unreadableRefundOrders: 3 });
    expect([totals.unscopedRefunds, totals.unreadableRefundOrders]).toEqual([2, 3]);
    expect(comparison?.totals).not.toHaveProperty('unscopedRefunds');
    expect(comparison?.totals).not.toHaveProperty('unreadableRefundOrders');
  });
});
