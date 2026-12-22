import { expect, it } from 'vitest';
import { couponPricingBasis, createOrderBuilder } from '../order/order-builder';
import { finalizeOrder } from '../pos-order/finalize';
import { encodeEscPos } from '../print/escpos/encode';
import {
  DEFAULT_RECEIPT_HTML_TEMPLATE, DEFAULT_RECEIPT_TEMPLATES, receiptTemplateData, renderLogiclessTemplate,
  renderReceiptTemplate, wcposReceiptContext, wcposReceiptData, wcposSourceFromPosOrder, wcposSourceFromSentOrder,
} from '../receipt-template';
import { buildReceiptData } from './build-receipt-data';
import { buildReceiptDataFromPosOrder, buildReceiptDataFromStoreOrder } from './reprint';
import type { ReceiptData } from './types';

const config = { storeName: 'Shop' };
const formatMoney = (minor: number) => (minor / 100).toFixed(2);
const saving = { regularUnitPriceMinor: 1000, savedMinor: 400 };
const fractional = { regularUnitPriceMinor: 11, savedMinor: 2 };
const cases = [
  { id: 'S1', lines: [saving], total: 400 },
  { id: 'S2', lines: [saving], total: 400 },
  { id: 'S3', lines: [undefined], total: undefined },
  { id: 'S4', lines: [undefined], total: 100 },
  { id: 'S5', lines: [saving], total: 650 },
  { id: 'S6', lines: [saving, undefined], total: undefined },
  { id: 'S7', lines: [saving, undefined], total: 400 },
  { id: 'S8', lines: [undefined], total: undefined },
  { id: 'S9', lines: [saving, undefined], total: 400 },
  { id: 'S10', lines: [undefined], total: undefined },
  { id: 'S14', lines: [saving], total: 500 },
  { id: 'S15', lines: [fractional, fractional], total: 3 },
  { id: 'S16', lines: [undefined], total: undefined },
];

function sale(id: string, discountConverted = false) {
  const pricesIncludeTax = id !== 'S2';
  const builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax, getTaxRatePpm: () => 200000 } });
  const decimal = id === 'S15' || id === 'S16';
  const amount = decimal ? 10 : id === 'S10' ? 1200 : id === 'S3' || id === 'S4' ? 1000 : 800;
  const item = {
    productId: 'p', name: 'Item', regularUnitPriceMinor: decimal ? 11 : 1000,
    unitPrice: { amount, currency: 'EUR', taxInclusive: id === 'S8' ? false : pricesIncludeTax },
    quantity: id === 'S15' ? 1.5 : id === 'S16' ? 0.4 : 2,
  };
  const line = builder.addLine(item);
  if (id === 'S4' || id === 'S5' || discountConverted) builder.applyLineDiscount(line, { type: 'fixed', value: 100, label: 'Discount' });
  if (id === 'S5') builder.applyOrderDiscount({ type: 'percentage', value: 10 });
  if (id === 'S6' || id === 'S7') builder.addLine({ productId: 'wrap', name: 'Wrap',
    unitPrice: { amount: 200, currency: 'EUR' }, ...(id === 'S7' && { custom: true }) });
  if (id === 'S9' || id === 'S15') builder.addLine({ ...item, productId: 'q' });
  if (id === 'S14') builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: line, amountMinor: 100 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = builder.getSnapshot();
  if (id === 'S9') return { ...order, lineItems: [order.lineItems[0], { ...order.lineItems[1], quantity: -1 }] };
  return order;
}

function expectPrint(receipt: ReceiptData, id: string) {
  const data = receiptTemplateData(receipt, { formatMoney });
  const detail = id === 'S4' ? '2 × 10.00' : '2 × 8.00';
  const amount = id === 'S4' ? '20.00' : '16.00';
  const notes = id === 'S4' ? [] : ['Regular price: 10.00', 'Savings: −4.00'];
  const promo = id === 'S4' || id === 'S5';
  const total = id === 'S4' ? '19.00' : id === 'S5' ? '13.50' : id === 'S6' ? '18.00' : '16.00';
  const saved = id === 'S4' ? '1.00' : id === 'S5' ? '6.50' : id === 'S6' ? undefined : '4.00';
  const parser = new DOMParser();
  for (const paper of ['58mm', '80mm', 'html'] as const) {
    const html = paper === 'html';
    const doc = html ? parser.parseFromString(renderLogiclessTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, data), 'text/html')
      : parser.parseFromString(renderReceiptTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], data), 'application/xml');
    const rows = Array.from(doc.querySelectorAll(html ? 'tr' : 'row, text'), (node) =>
      node.children.length ? Array.from(node.children, (cell) => cell.textContent) : [node.textContent]);
    const indent = html ? '' : '  ';
    const expected = [[indent + detail, amount], ...notes.map((note) => [indent + note]), ...(promo ? [[indent + 'Discount', '−1.00']] : [])];
    const start = rows.findIndex(([label]) => label === indent + detail);
    expect(rows.slice(start, start + expected.length), paper).toStrictEqual(expected);
    expect(rows.filter(([label]) => label?.trim().startsWith('Savings:') || label?.trim().startsWith('Regular price:')))
      .toStrictEqual(notes.map((note) => [indent + note]));
    const end = rows.findIndex(([label]) => label === 'Total');
    expect(rows[end]).toStrictEqual(['Total', total]);
    if (saved) expect(rows[end + 1], paper).toStrictEqual(['Total saved', saved]);
    else expect(rows.flat()).not.toContain('Total saved');
  }
  for (const columns of [32, 48]) {
    const text = String.fromCharCode(...encodeEscPos(receipt, { columns, formatMoney }));
    const pair = (label: string, value: string) => label.padEnd(columns - value.length) + value + '\n';
    expect(text).toContain(pair('  ' + detail.replace('×', 'x'), amount)
      + notes.map((note) => '  ' + note.replace('−', '-') + '\n').join('') + (promo ? pair('  Discount', '-1.00') : ''));
    if (!notes.length) {
      expect(text).not.toContain('Regular price:');
      expect(text).not.toContain('Savings:');
    }
    expect(text).toContain(pair('Total', total) + '\x1bE\x00' + (saved ? pair('Total saved', saved) : '') + '='.repeat(columns));
    if (!saved) expect(text).not.toContain('Total saved');
  }
}

function expectSavings(receipt: ReceiptData, { id, lines, total }: typeof cases[number]) {
  expect(receipt.lineItems.map((line) => line.savings), id).toStrictEqual(lines);
  expect(receipt.totals.totalSavedMinor, id).toBe(total);
  const data = receiptTemplateData(receipt, { formatMoney });
  lines.forEach((saving, i) => {
    if (saving) expect(data.lines[i].savings).toStrictEqual({
      regularPrice: formatMoney(saving.regularUnitPriceMinor), saved: `−${formatMoney(saving.savedMinor)}`,
    });
    else {
      expect(receipt.lineItems[i]).not.toHaveProperty('savings');
      expect(data.lines[i]).not.toHaveProperty('savings');
    }
  });
  if (total) expect(data.totalSaved).toBe(formatMoney(total));
  else {
    expect(receipt.totals).not.toHaveProperty('totalSavedMinor');
    expect(data).not.toHaveProperty('totalSaved');
  }
  if (['S1', 'S4', 'S5', 'S6'].includes(id)) expectPrint(receipt, id);
}

it.each(cases)('$id prints only known savings', (row) => {
  const order = sale(row.id);
  const receipt = buildReceiptData(order, config);
  expectSavings(receipt, row);
  if (row.id === 'S5') expect(receipt.totals.discountMinor).toBe(250);
  if (row.id === 'S8') expectSavings(buildReceiptData(sale(row.id, true), config), row);
  if (['S1', 'S2', 'S3', 'S4', 'S5', 'S7', 'S14', 'S15', 'S16'].includes(row.id)) {
    const { store, options } = wcposReceiptContext(config, order);
    const view = wcposReceiptData(wcposSourceFromSentOrder(order, config), store, options);
    const minor = (value: number | null) => value ? Math.round(value * 100) : undefined;
    expect(receipt.lineItems.map((line) => line.savings?.savedMinor)).toStrictEqual(view.lines.map((line) => minor(line.line_savings)));
    expect(receipt.totals.totalSavedMinor).toBe(minor(view.totals.total_saved));
  }
});

it('S11 reprints S1 to S8 from the stored order', () => {
  for (const row of cases.slice(0, 8)) {
    for (const discount of row.id === 'S8' ? [false, true] : [false]) {
      const stored = finalizeOrder(sale(row.id, discount), { capabilities: { orderCreate: 6 } });
      expectSavings(buildReceiptDataFromPosOrder(stored, config), row);
    }
  }
});

it('S12 reprints S1 and S4 without stored display figures', () => {
  for (const row of [cases[0], cases[3]]) {
    const stored = finalizeOrder(sale(row.id), { capabilities: { orderCreate: 6 } });
    delete stored.display;
    expectSavings(buildReceiptDataFromPosOrder(stored, config), row);
  }
});

it('S13 omits savings on a discounted order from the store', () => {
  const receipt = buildReceiptDataFromStoreOrder({
    id: '1', reference: '1', status: 'completed', placedAt: '2026-10-06T04:54:03.000Z', currency: 'EUR',
    pricesIncludeTax: false, customer: null, fees: [], shipping: [], coupons: [], taxLines: [],
    lines: [{ id: '1', name: 'Item', quantity: 2, subtotalMinor: 1600, subtotalTaxMinor: 0, totalMinor: 1500, taxMinor: 0 }],
    discountMinor: 100, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1500, payments: [], refunds: [],
  }, config);
  expectSavings(receipt, { id: 'S13', lines: [undefined], total: undefined });
});

const halfCent = { regularUnitPriceMinor: 1050, savedMinor: 15 };
it.each([
  { id: 'S17', regular: 1050, charged: [1000], quantity: 0.29, lines: [halfCent], total: 15 },
  { id: 'S18', regular: 1050, charged: [1000, 1000], quantity: 0.29, lines: [halfCent, halfCent], total: 29 },
  { id: 'S19', regular: 1500, charged: [999], quantity: 1.5,
    lines: [{ regularUnitPriceMinor: 1500, savedMinor: 752 }], total: 752 },
  { id: 'S20', regular: 1000, charged: [1200, 750], quantity: 2,
    lines: [undefined, { regularUnitPriceMinor: 1000, savedMinor: 500 }], total: 500 },
])('$id prints and reprints savings rounded separately for each line and the total', (row) => {
  const builder = createOrderBuilder({ currency: 'EUR', allowDecimalQuantity: true,
    taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
  row.charged.forEach((amount, index) => {
    builder.addLine({ productId: `p${index}`, name: 'Item', regularUnitPriceMinor: row.regular,
      unitPrice: { amount, currency: 'EUR', taxInclusive: true }, quantity: row.quantity });
  });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = builder.getSnapshot();
  const stored = finalizeOrder(order, { capabilities: { orderCreate: 16, decimalQuantity: 1 } });
  expectSavings(buildReceiptData(order, config), row);
  expectSavings(buildReceiptDataFromPosOrder(stored, config), row);

  if (row.id === 'S19') {
    expect(order.totalMinor).toBe(1499);
    const { store, options } = wcposReceiptContext(config, order);
    for (const source of [wcposSourceFromSentOrder(order, config), wcposSourceFromPosOrder(stored, config)]) {
      expect(source.lines[0].subtotalMinor).toBe(order.totalMinor);
      expect(wcposReceiptData(source, store, options).lines[0].line_subtotal).toBe(14.99);
    }
  }
});
