import { describe, expect, it } from 'vitest';
import { salesFigures, type SalesFigures } from './sales-figures';
import { salesSummaryTable, type SalesSummaryLabels } from './sales-summary';
import type { ReportLine, ReportOrder } from './types';

const period = { range: { from: '2026-11-10', to: '2026-11-10' }, timezone: 'UTC' };
const at = '2026-11-10T10:00:00.000Z';
const line = (overrides: Partial<ReportLine> = {}): ReportLine => ({
  key: 'p1', name: 'Coffee', quantity: 1, netMinor: 1000, taxMinor: 0, ...overrides,
});
const order = (overrides: Partial<ReportOrder> = {}): ReportOrder => ({
  id: 'o1', at, totalMinor: 1000, taxMinor: 0, discountMinor: 0,
  lines: [line()], payments: [], taxes: [], refunds: [], ...overrides,
});
const options = { currency: 'NZD', formatMoney: (minor: number) => `money(${minor})` };

describe('salesSummaryTable', () => {
  const refund = { id: 'r', orderId: 'o1', at, amountMinor: 1000 };
  const correction = { ...refund, id: 'c', kind: 'correction' as const, amountMinor: -1000 };

  it('14 prints a positive Refunded line with count zero for T3 and for finished totals without rows', () => {
    const dated = salesFigures({ ...period, orders: [order({ totalMinor: 10000 })], refunds: [correction] });
    const amountMinor = -1000;
    const count = 0;
    const finished: SalesFigures = {
      range: period.range, products: [], categories: [], brands: [], taxes: [], cashiers: [], series: [],
      payments: { rows: [], takenMinor: 0 }, whereSold: { channel: [] },
      refunds: { count, orders: count, amountMinor },
      totals: {
        grossMinor: 10000, netMinor: 10000, taxMinor: 0, discountMinor: 0, roundingMinor: 0, items: 1,
        orderCount: 1, averageMinor: 10000, refundBasis: 'dated', embeddedRefundsMinor: 0,
        refundsMinor: amountMinor, grossAfterRefundsMinor: 10000 - amountMinor,
        margin: { costedNetMinor: 0, costMinor: 0, profitMinor: 0, marginPct: null, missingLines: 1, missingQuantity: 1 },
      },
    };
    for (const figures of [dated, finished]) {
      const rows = salesSummaryTable(figures, options).groups![0].rows;
      expect(rows.find(row => row.key === 'refunded')).toEqual({
        key: 'refunded', cells: ['Refunded', '0', 'money(1000)'], raw: ['Refunded', 0, 10],
      });
    }
  });

  it('15 T2 prints a fully reversed refund with count one and positive zero', () => {
    const figures = salesFigures({ ...period, orders: [order({ totalMinor: 10000 })], refunds: [refund, correction] });
    const row = salesSummaryTable(figures, options).groups![0].rows.find(item => item.key === 'refunded');
    expect(row?.cells).toEqual(['Refunded', '1', 'money(0)']);
    expect(row?.raw).toEqual(['Refunded', 1, 0]);
    expect(Object.is(row?.raw[2], -0)).toBe(false);
  });

  it('16 T8 omits Refunded on an empty dated basis and prints it on the embedded basis', () => {
    const orders = [order({ refunds: [{ id: 'r', amountMinor: 1000 }] })];
    const dated = salesSummaryTable(salesFigures({ ...period, orders, refunds: [] }), options);
    expect(dated.groups![0].rows.find(row => row.key === 'refunded')).toBeUndefined();
    const embedded = salesSummaryTable(salesFigures({ ...period, orders }), options);
    expect(embedded.groups![0].rows.find(row => row.key === 'refunded')?.raw).toEqual(['Refunded on these sales', 1, -10]);
  });

  const invalid = { ...refund, id: 'bad', amountMinor: -1000 };
  const salesRows = (figures: SalesFigures, labels?: { refundsNotCounted: string }) =>
    salesSummaryTable(figures, { ...options, labels }).groups![0].rows;

  it('P1 names an uncounted refund on its own row, with no Refunded row and no amount', () => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], refunds: [invalid] }));
    expect(rows.map((row) => row.key)).toEqual(['orders', 'net', 'tax', 'refunds_not_counted', 'discounts']);
    expect(rows[3]).toEqual({ key: 'refunds_not_counted', cells: ['Refunds not counted', '1', ''], raw: ['Refunds not counted', 1, ''] });
  });

  it('P2 prints the uncounted row after Refunded, whose amount leaves the bad row out', () => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], refunds: [refund, invalid] }));
    expect(rows.map((row) => row.key)).toEqual(['orders', 'net', 'tax', 'refunded', 'refunds_not_counted', 'discounts']);
    expect(rows[3].raw).toEqual(['Refunded', 1, -10]);
    expect(rows[4].raw).toEqual(['Refunds not counted', 1, '']);
  });

  it('P3 has no uncounted row when every refund counts', () => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], refunds: [refund], unreadableRefunds: 0 }));
    expect(rows.map((row) => row.key)).toEqual(['orders', 'net', 'tax', 'refunded', 'discounts']);
  });

  it('P4 uses the host label for the uncounted row', () => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], refunds: [], unreadableRefunds: 2 }), { refundsNotCounted: 'Unread' });
    expect(rows[3].cells).toEqual(['Unread', '2', '']);
  });

  it.each([
    ['LO4 an unscoped refund alone', { unscopedRefunds: 1 }, 1],
    ['LO5 unscoped and unreadable refunds together', { unscopedRefunds: 2, unreadableRefunds: 3 }, 5],
    ['LO6 unreadable orders alone, whose refunds are counted or in the other two', { unreadableRefundOrders: 2 }, undefined],
  ])('%s: the row Refunds not counted', (_, counts, count) => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], refunds: [], ...counts }));
    expect(rows.find((row) => row.key === 'refunds_not_counted')?.raw).toEqual(count && ['Refunds not counted', count, '']);
  });

  it('V13 names unreadable refunds on the embedded basis', () => {
    const rows = salesRows(salesFigures({ ...period, orders: [order()], unreadableRefunds: 2 }));
    expect(rows.find((row) => row.key === 'refunds_not_counted')?.raw).toEqual(['Refunds not counted', 2, '']);
  });

  it('prints a dated refund as a negative row with its count', () => {
    const orders = [order({ refunds: [{ id: 'old', amountMinor: 100 }] })];
    const refunds = [
      { id: 'r1', orderId: 'o1', at, amountMinor: 250 },
      { id: 'r2', orderId: 'o1', at, amountMinor: 75 },
    ];
    const table = salesSummaryTable(salesFigures({ ...period, orders, refunds }), options);
    const rows = table.groups![0].rows;
    expect(rows.map((row) => row.key)).toEqual(['orders', 'net', 'tax', 'refunded', 'discounts']);
    expect(rows[3]).toEqual({ key: 'refunded', cells: ['Refunded', '2', 'money(-325)'], raw: ['Refunded', 2, -3.25] });
    expect(table.totalRaw).toEqual(['Total sales', '', 10]);
  });

  it('leaves Refunded out when nothing was refunded', () => {
    const orders = [order({ refunds: [{ id: 'old', amountMinor: 200 }] })];
    const table = salesSummaryTable(salesFigures({ ...period, orders, refunds: [] }), options);
    expect(table.groups![0].rows.map((row) => row.key)).toEqual(['orders', 'net', 'tax', 'discounts']);
  });

  it('prints embedded refunds as refunded on these sales, with their count', () => {
    const orders = [order({ refunds: [{ id: 'r1', amountMinor: 450 }] })];
    const table = salesSummaryTable(salesFigures({ ...period, orders }), options);
    expect(table.groups![0].rows[3]).toEqual({
      key: 'refunded', cells: ['Refunded on these sales', '1', 'money(-450)'], raw: ['Refunded on these sales', 1, -4.5],
    });
  });

  const embeddedFigures = (...amounts: number[][]) => salesFigures({ ...period, orders: amounts.map((refunds, i) =>
    order({ id: `o${i}`, refunds: refunds.map((amountMinor, j) => ({ id: `r${i}-${j}`, amountMinor })) })) });
  const refundedRow = (figures: SalesFigures, labels?: Partial<SalesSummaryLabels>) =>
    salesSummaryTable(figures, { ...options, labels }).groups![0].rows.find((row) => row.key === 'refunded');

  it.each([
    ['R1 one refund', [[1000]], 1, 1000],
    ['R1 one refund with cents', [[1037]], 1, 1037],
    ['R2 two refunds on one order and one on another', [[1037, 250], [475]], 3, 1762],
  ])('%s: the embedded row has its own label and the number of refunds', (_, amounts, count, minor) => {
    expect(refundedRow(embeddedFigures(...amounts))).toEqual({
      key: 'refunded', cells: ['Refunded on these sales', String(count), `money(${-minor})`], raw: ['Refunded on these sales', count, -minor / 100],
    });
  });

  it('R3 prints an embedded refund of 0 with its count and a positive zero', () => {
    const row = refundedRow(embeddedFigures([0]));
    expect(row?.cells).toEqual(['Refunded on these sales', '1', 'money(0)']);
    expect(row?.raw).toEqual(['Refunded on these sales', 1, 0]);
    expect(Object.is(row?.raw[2], -0)).toBe(false);
    expect(refundedRow(embeddedFigures([0, 1037]))?.raw).toEqual(['Refunded on these sales', 2, -10.37]);
  });

  it('R4 has no Refunded row when no sale was refunded', () => {
    expect(refundedRow(embeddedFigures([], []))).toBeUndefined();
    expect(refundedRow(embeddedFigures([], [1037]))).toBeDefined();
  });

  it.each([1000, 1037])('R5 leaves the count blank for figures without the embedded rows (%i)', (minor) => {
    const { embedded: _embedded, ...refunds } = embeddedFigures([minor]).refunds;
    expect(refundedRow({ ...embeddedFigures([minor]), refunds })).toEqual({
      key: 'refunded', cells: ['Refunded on these sales', '', `money(${-minor})`], raw: ['Refunded on these sales', '', -minor / 100],
    });
  });

  it('R6 keeps the host word when only refunded is translated', () => {
    const row = refundedRow(embeddedFigures([1037]), { refunded: 'Remboursé' });
    expect([row?.cells[0], row?.raw[0]]).toEqual(['Remboursé', 'Remboursé']);
  });

  it('R7 prefers the host label for refunds on these sales', () => {
    const row = refundedRow(embeddedFigures([1037]), { refunded: 'Remboursé', refundedOnSales: 'Remboursé sur ces ventes' });
    expect([row?.cells[0], row?.raw[0]]).toEqual(['Remboursé sur ces ventes', 'Remboursé sur ces ventes']);
  });

  it('builds the Sales group from the totals', () => {
    const orders = [order({ totalMinor: 1150, taxMinor: 150, discountMinor: 25, lines: [line({ taxMinor: 150 })] })];
    const table = salesSummaryTable(salesFigures({ ...period, orders }), options);
    const total = ['Total sales', '', 'money(1150)'];
    const totalRaw = ['Total sales', '', 11.5];
    expect(table).toMatchObject({
      head: ['', 'Count', 'Amount'], keys: ['label', 'count', 'amount'],
      types: ['text', 'number', 'money'], align: ['left', 'right', 'right'], rows: [], total, totalRaw,
    });
    expect(table.groups![0]).toEqual({
      key: 'sales', label: 'Sales', total, totalRaw, rows: [
        { key: 'orders', cells: ['Orders', '1', ''], raw: ['Orders', 1, ''] },
        { key: 'net', cells: ['Net sales', '', 'money(1000)'], raw: ['Net sales', '', 10] },
        { key: 'tax', cells: ['Tax', '', 'money(150)'], raw: ['Tax', '', 1.5] },
        { key: 'discounts', cells: ['Discounts', '', 'money(25)'], raw: ['Discounts', '', 0.25] },
      ],
    });
  });

  it('lists each payment method and totals Taken without unpaid', () => {
    const orders = [
      order({ needsPayment: true, payments: [{ method: 'cash', amountMinor: 200 }, { method: 'card', amountMinor: 500 }] }),
      order({ id: 'o2', payments: [{ method: 'card', amountMinor: 1000 }] }),
    ];
    const table = salesSummaryTable(salesFigures({ ...period, orders }), options);
    expect(table.groups![1]).toEqual({
      key: 'payments', label: 'Payment methods', total: ['Taken', '', 'money(1700)'], totalRaw: ['Taken', '', 17],
      rows: [
        { key: 'card', cells: ['card', '2', 'money(1500)'], raw: ['card', 2, 15] },
        { key: 'unpaid', cells: ['Unpaid', '1', 'money(300)'], raw: ['Unpaid', 1, 3] },
        { key: 'cash', cells: ['cash', '1', 'money(200)'], raw: ['cash', 1, 2] },
      ],
    });
  });

  it('labels a payment method with its label or its raw id', () => {
    const orders = [
      order({ needsPayment: true, payments: [
        { method: 'cash', label: 'Notes and coins', amountMinor: 300 },
        { method: 'card', label: '', amountMinor: 250 },
        { method: 'bank_transfer', amountMinor: 200 },
        { method: '_gift--card  ePOS_', amountMinor: 150 },
      ] }),
      order({ id: 'o2' }),
    ];
    const table = salesSummaryTable(salesFigures({ ...period, orders }), options);
    expect(table.groups![1].rows.map((row) => row.cells[0])).toEqual([
      'Unknown', 'Notes and coins', 'card', 'bank_transfer', '_gift--card  ePOS_', 'Unpaid',
    ]);
  });

  it('leaves the Taxes group out when there are no taxes', () => {
    const table = salesSummaryTable(salesFigures({ ...period, orders: [order()] }), options);
    expect(table.groups!.map((group) => group.key)).toEqual(['sales', 'payments']);
  });

  it('lists taxes with the Tax fallback and Tax collected total', () => {
    const orders = [order({ taxMinor: 125, taxes: [
      { label: '', ratePpm: 50000, taxMinor: 25, netMinor: 500 },
      { label: 'GST', ratePpm: 100000, taxMinor: 100, netMinor: 1000 },
    ] })];
    const figures = salesFigures({ ...period, orders });
    const table = salesSummaryTable(figures, options);
    expect(table.groups![2]).toEqual({
      key: 'taxes', label: 'Taxes', total: ['Tax collected', '', 'money(125)'], totalRaw: ['Tax collected', '', 1.25],
      rows: [
        { key: figures.taxes[0].key, cells: ['GST', '', 'money(100)'], raw: ['GST', '', 1] },
        { key: figures.taxes[1].key, cells: ['Tax', '', 'money(25)'], raw: ['Tax', '', 0.25] },
      ],
    });
  });

  it('totals Tax collected from the tax rows', () => {
    const orders = [order({ taxMinor: 130, taxes: [
      { label: 'GST', ratePpm: 100000, taxMinor: 100, netMinor: 1000 },
      { label: '', ratePpm: 50000, taxMinor: 25, netMinor: 500 },
    ] })];
    const table = salesSummaryTable(salesFigures({ ...period, orders }), options);
    expect(table.groups![2].total).toEqual(['Tax collected', '', 'money(125)']);
    expect(table.groups![2].totalRaw).toEqual(['Tax collected', '', 1.25]);
    expect(table.groups![0].rows.find((row) => row.key === 'tax')?.cells).toEqual(['Tax', '', 'money(130)']);
  });

  it('writes raw money in major units for the currency', () => {
    const figures = salesFigures({ ...period, orders: [order({ totalMinor: 1234 })] });
    const jpy = salesSummaryTable(figures, { ...options, currency: 'JPY' });
    const nzd = salesSummaryTable(figures, options);
    expect(jpy.totalRaw[2]).toBe(1234);
    expect(jpy.groups![0].rows[1].raw[2]).toBe(1234);
    expect(nzd.totalRaw[2]).toBe(12.34);
    expect(nzd.groups![0].rows[1].raw[2]).toBe(12.34);
  });

  it('uses host labels over the English defaults', () => {
    const figures = salesFigures({ ...period, orders: [order()] });
    const labels = { count: 'Qty', sales: 'Revenue', totalSales: 'Gross', unknown: 'Other' };
    const table = salesSummaryTable(figures, { ...options, labels });
    expect(table.head).toEqual(['', 'Qty', 'Amount']);
    expect(table.groups![0].label).toBe('Revenue');
    expect(table.groups![0].rows[0].cells[0]).toBe('Orders');
    expect(table.total[0]).toBe('Gross');
    expect(table.groups![0].totalRaw[0]).toBe('Gross');
    expect(table.groups![1].label).toBe('Payment methods');
    expect(table.groups![1].rows[0].cells[0]).toBe('Other');
  });
});
