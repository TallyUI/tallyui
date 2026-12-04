import { describe, expect, it } from 'vitest';
import { createClosureContext } from '../register/closure-document';
import fixture from './__fixtures__/report-sales.json';
import { buildReportDocument, type ReportTable } from './report-document';

const payments: ReportTable = {
  head: ['Method', 'Orders', 'Amount', 'Share'], keys: ['method', 'orders', 'amount', 'share'],
  types: ['text', 'number', 'money', 'number'], align: ['left', 'right', 'right', 'right'],
  rows: [{ key: '_cash', cells: ['Cash', '1', '£10.00', '100%'], raw: ['Cash', 1, 10, 100] }],
  total: ['Total', '1', '£10.00', ''], totalRaw: ['Total', 1, 10, ''],
};
const orders: ReportTable = {
  head: ['Order', 'Time', 'Cashier', 'Paid by', 'Total', 'Counted'], keys: ['order', 'time', 'cashier', 'paid_by', 'total', 'counted'],
  types: ['text', 'text', 'text', 'text', 'money', 'text'], align: ['left', 'left', 'left', 'left', 'right', 'left'],
  rows: [{ key: 'one', cells: ['#42', '', '', 'Cash', '£10.00', 'Yes'], raw: ['#42', '', '', 'Cash', 10, 'yes'] }],
  total: ['Counted', '', '', '', '£10.00', ''], totalRaw: ['Counted', '', '', '', 10, ''],
};
const grouped: ReportTable = { ...payments, rows: [], groups: [
  { key: '_cash', label: 'Cash', rows: payments.rows, total: payments.total, totalRaw: payments.totalRaw },
  { key: 'empty', label: 'Empty', rows: [], total: payments.total, totalRaw: payments.totalRaw },
] };
const context = createClosureContext({ currency: 'GBP', store: fixture.store, timezone: 'America/New_York',
  locale: 'en-GB', printedAt: '2026-07-15T13:00:00Z', labels: fixture.i18n });
const document = (table = payments, key = 'payments', reportContext = context) => buildReportDocument(table, {
  key, title: 'Sales', label: 'Today · Front', storeId: 1, registerId: 'front', registerName: 'Front',
  from: '2026-07-15T04:00:00Z', to: '2026-07-16T03:59:59Z', generatedAt: context.printedAt,
}, reportContext);

it('software.name comes from the context; default TallyUI', () => {
  expect(document().software.name).toBe('TallyUI');
  expect(document(payments, 'payments', { ...context, softwareName: 'WCPOS' }).software.name).toBe('WCPOS');
});

it('pins the software, register and partial fields', () => {
  expect(document()).toMatchObject({
    software: { name: 'TallyUI', plugin_version: '' },
    register: { id: 'front', name: 'Front' },
    report: { subtitle: '', is_partial: false, partial_reason: '' },
  });
});
it('a numeric row key gives the same row key text', () => {
  const numeric = document({ ...payments, rows: [{ ...payments.rows[0], key: 7 }] });
  const text = document({ ...payments, rows: [{ ...payments.rows[0], key: '7' }] });
  expect(numeric.report.rows[0].key).toBe(text.report.rows[0].key);
  expect(numeric.report.rows[0].key).toBe('row-7');
});
it('a spec gives this document: its columns, rows and totals', () => {
  const { report } = document();
  expect(report.columns).toEqual([
    { key: 'method', label: 'Method', type: 'text', align: 'left', is_first: true },
    { key: 'orders', label: 'Orders', type: 'number', align: 'right', is_first: false },
    { key: 'amount', label: 'Amount', type: 'money', align: 'right', is_first: false },
    { key: 'share', label: 'Share', type: 'number', align: 'right', is_first: false },
  ]);
  expect(report.rows.map(row => row.cells.map(cell => cell.formatted))).toEqual([['Cash', '1', '£10.00', '100%']]);
  expect(report.totals.cells.map(cell => cell.formatted)).toEqual(['Total', '1', '£10.00', '']);
  expect(report).toMatchObject({ key: 'payments', title: 'Sales', count: 1, has_rows: true, has_groups: false });
  expect(report.scope).toMatchObject({ label: 'Today · Front', store_id: 1, register_id: 'front' });
});
it("builds a document the plugin's validator accepts: column_count equals the columns and every cells array lists the column keys in order", () => {
  for (const doc of [document(), document(orders, 'orders')]) {
    const { report } = doc;
    expect(Object.keys(doc)).toEqual(expect.arrayContaining(['report', 'store', 'register', 'software', 'fiscal', 'i18n']));
    expect(report.column_count).toBe(report.columns.length);
    report.columns.forEach((column, index) => expect(column.is_first).toBe(index === 0));
    expect(report.group_by).toBeNull();
    for (const row of [...report.rows, report.totals]) {
      expect(row.cells.map(cell => cell.key)).toEqual(report.columns.map(column => column.key));
      row.cells.forEach((cell, index) => {
        expect(typeof cell.value).toBe('string');
        expect(cell).toMatchObject({ is_first: index === 0, label: report.columns[index].label, is_label: index === 0 });
      });
    }
  }
});
it("every panel's totals lists the column keys in order", () => {
  const otherKeys = [['product', 'qty', 'amount'], ['category', 'qty', 'amount', 'share'], ['cashier', 'orders', 'avg_order', 'amount'],
    ['channel', 'orders', 'amount', 'share'], ['register', 'orders', 'avg_order', 'amount'], ['rate', 'net', 'tax', 'gross'],
    ['order', 'time', 'reason', 'amount']];
  for (const table of [payments, orders, ...otherKeys.map((keys): ReportTable => ({
    head: keys, keys, types: keys.map(() => 'text'), align: keys.map(() => 'left'),
    rows: [{ key: '_one', cells: keys, raw: keys }], total: keys, totalRaw: keys,
  }))]) {
    const { report } = document(table);
    expect(report.totals.cells.map(cell => cell.key)).toEqual(report.columns.map(column => column.key));
    for (const row of report.rows) expect(row.key).toMatch(/^[^_]/);
  }
  expect(document(orders).report.totals.cells.map(cell => cell.value)).toEqual(['Counted', '', '', '', '10', '']);
});
it('pins the date bundles and grouped rows against the report fixture', () => {
  const { report } = document(grouped);
  for (const bundle of [report.generated_at, report.scope.from, report.scope.to])
    expect(Object.keys(bundle).sort()).toEqual(Object.keys(fixture.report.generated_at).sort());
  for (const group of report.groups) {
    expect(Object.keys(group).sort()).toEqual(Object.keys(fixture.report.groups[0]).sort());
    expect(Object.keys(group).sort()).toEqual(['key', 'label', 'rows', 'subtotal']);
    expect(group.key).toMatch(/^[^_]/);
    for (const row of [...group.rows, group.subtotal]) {
      expect(row.cells.map(cell => cell.key)).toEqual(grouped.keys);
      row.cells.forEach((cell, index) => {
        expect(typeof cell.value).toBe('string');
        expect(cell.is_first).toBe(index === 0);
      });
    }
  }
  expect(report.groups[0].rows[0].key).toMatch(/^[^_]/);
});
it('first column is_label; summary rows mark is_label only for text columns', () => {
  for (const first of ['text', 'money'] as const) {
    const { report } = document({ ...grouped, types: [first, ...payments.types.slice(1)] });
    expect(report.groups[0].rows[0].cells.map(cell => cell.is_label)).toEqual([true, false, false, false]);
    for (const row of [report.totals, report.groups[0].subtotal])
      expect(row.cells.map(cell => cell.is_label)).toEqual([first === 'text', false, false, false]);
  }
});
it('cell value is String(raw) and formatted is the cell text', () => {
  expect(document().report.rows[0].cells[2]).toMatchObject({ key: 'amount', value: '10', formatted: '£10.00' });
});
it('an empty table has has_rows false and count 0', () => {
  expect(document({ ...payments, rows: [] }).report).toMatchObject({ has_rows: false, count: 0 });
  expect(document({ ...payments, groups: [] }).report).toMatchObject({ has_rows: false, has_groups: true, count: 0 });
});
describe('pins grouped rows and subtotals against the report fixture', () => {
  it('a grouped table has empty rows, groups with subtotals, and counts group rows', () => {
    expect(document(grouped).report).toMatchObject({ rows: [], has_groups: true, has_rows: true, count: 1,
      groups: [{ key: 'group-_cash', subtotal: { cells: expect.any(Array) } }, { key: 'group-empty', rows: [] }],
    });
  });
});
describe("generated_at and the scope dates are the server's date bundles", () => {
  it('scope from/to and generated_at are formatClosureDate bundles in the context zone', () => {
    const { report } = document();
    expect(report.scope).toMatchObject({ mode: 'range', business_day: '2026-07-15',
      from: { date_ymd: '2026-07-15', time: '00:00' }, to: { date_ymd: '2026-07-15', time: '23:59' },
    });
    expect(report.generated_at.time).toBe('09:00');
  });
});
it('fiscal marks a report document', () => {
  for (const doc of [document(), document(orders, 'orders')]) {
    expect(doc.fiscal).toMatchObject({ document_type: 'report', is_report_document: true,
      is_sale_document: false, is_refund_document: false, is_closure_document: false });
  }
});

import { DEFAULT_REPORT_TEMPLATE, renderLogiclessTemplate } from '../receipt-template';

it('default report template renders title, every row and the totals from a buildReportDocument envelope', () => {
  const envelope = document(orders, 'orders');
  const html = renderLogiclessTemplate(DEFAULT_REPORT_TEMPLATE, envelope);
  expect(html).toContain('Sales');
  expect(html).toContain('Today · Front');
  for (const formatted of orders.rows[0].cells.filter(Boolean)) expect(html).toContain(`>${formatted}</td>`);
  expect(html).toContain('<strong>Counted</strong>');
  expect(html).toContain('TallyUI');
  expect(html).toContain(envelope.report.generated_at.datetime);
});

it('default report template prints group headings and subtotals', () => {
  const html = renderLogiclessTemplate(DEFAULT_REPORT_TEMPLATE, document(grouped, 'payments'));
  expect(html).toContain('>Cash</th>');
  expect(html).toContain('>Empty</th>');
  expect(html.split('</tbody>')[0]).toContain('<strong>£10.00</strong>');
  expect(html.match(/<td\b/g)?.length).toBeGreaterThan(grouped.groups![0].rows[0].cells.length);
  expect(html).toContain('>100%</td>');
});
