import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order/order-builder';
import type { Payment } from '../order/types';
import { finalizeOrder } from '../pos-order/finalize';
import { encodeEscPos } from '../print/escpos/encode';
import {
  DEFAULT_RECEIPT_HTML_TEMPLATE, DEFAULT_RECEIPT_TEMPLATES, receiptTemplateData, renderLogiclessTemplate, renderReceiptTemplate,
} from '../receipt-template';
import { buildReceiptData } from './build-receipt-data';
import { changeLeftMinor } from './cash-tender';
import { buildReceiptDataFromPosOrder, buildReceiptDataFromStoreOrder } from './reprint';
import type { ReceiptData } from './types';

const config = { storeName: 'Shop' };
const formatMoney = (minor: number) => (minor / 100).toFixed(2);
type Leg = Omit<Payment, 'id'>;
type Row = [string, string];

function sale(legs: Leg[]) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1700, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment(leg);
  return builder.getSnapshot();
}

function expectRows(receipt: ReceiptData, expected: Row[]) {
  const data = receiptTemplateData(receipt, { formatMoney });
  const parser = new DOMParser();
  for (const paper of ['58mm', '80mm'] as const) {
    const xml = renderReceiptTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], data);
    const doc = parser.parseFromString(xml, 'application/xml');
    const rows = Array.from(doc.querySelectorAll('row'), (row) => Array.from(row.children, (col) => col.textContent));
    expect(rows.slice(rows.findIndex(([label]) => label === 'Total') + 1), paper).toStrictEqual(expected);
  }
  const html = parser.parseFromString(renderLogiclessTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, data), 'text/html');
  const payments = Array.from(html.querySelectorAll('table:last-of-type tr'), (tr) => {
    const cells = tr.querySelectorAll('td');
    const indent = cells[0].style.paddingLeft === '24px' ? '  ' : '';
    return [indent + cells[0].textContent, cells[1].textContent];
  });
  expect(payments).toStrictEqual(expected);
  for (const columns of [32, 48]) {
    const text = String.fromCharCode(...encodeEscPos(receipt, { columns, formatMoney }));
    const block = text.split('='.repeat(columns) + '\n')[1].split('\x1b')[0];
    expect(block).toBe(expected.map(([label, amount]) => label.padEnd(columns - amount.length) + amount + '\n').join(''));
  }
}

const cash = (amountMinor: number) => ({ method: 'cash', amountMinor });
const card = (amountMinor: number) => ({ method: 'external', amountMinor });
const recorded = (amountMinor: number, tenderedMinor: number, changeMinor: number) =>
  ({ ...cash(amountMinor), tenderedMinor, changeMinor });
const tender = (paidMinor: number, tenderedMinor: number, changeMinor: number) => ({ paidMinor, tenderedMinor, changeMinor });
const a1: Row[] = [['Cash', '17.00'], ['  Tendered', '20.00'], ['  Change', '3.00']];
const cases: {
  id: string; legs: Leg[]; tenders: ReceiptData['payments'][number]['tender'][]; left: number; rows: Row[];
}[] = [
  { id: 'A1', legs: [recorded(1700, 2000, 300)], tenders: [tender(1700, 2000, 300)], left: 0, rows: a1 },
  { id: 'A2', legs: [recorded(1700, 1700, 0)], tenders: [tender(1700, 1700, 0)], left: 0,
    rows: [['Cash', '17.00'], ['  Tendered', '17.00']] },
  { id: 'A3', legs: [cash(2000)], tenders: [tender(1700, 2000, 300)], left: 0, rows: a1 },
  { id: 'A4', legs: [recorded(500, 2000, 1500), cash(1200)], tenders: [tender(500, 2000, 1500), tender(1200, 1200, 0)], left: 0,
    rows: [['Cash', '5.00'], ['  Tendered', '20.00'], ['  Change', '15.00'], ['Cash', '12.00'], ['  Tendered', '12.00']] },
  { id: 'A5', legs: [card(1000), cash(1000)], tenders: [undefined, tender(700, 1000, 300)], left: 0,
    rows: [['Card terminal', '10.00'], ['Cash', '7.00'], ['  Tendered', '10.00'], ['  Change', '3.00']] },
  { id: 'A6', legs: [card(2000), cash(100)], tenders: [undefined, tender(0, 100, 100)], left: 300,
    rows: [['Card terminal', '20.00'], ['Cash', '0.00'], ['  Tendered', '1.00'], ['  Change', '1.00'], ['Change', '3.00']] },
  { id: 'A7', legs: [cash(1000), cash(1000)], tenders: [tender(1000, 1000, 0), tender(700, 1000, 300)], left: 0,
    rows: [['Cash', '10.00'], ['  Tendered', '10.00'], ['Cash', '7.00'], ['  Tendered', '10.00'], ['  Change', '3.00']] },
];

it.each(cases)('$id prints the applied cash and its tender details', ({ id, legs, tenders, left, rows }) => {
  const order = sale(legs);
  const receipts = [buildReceiptData(order, config)];
  if (id !== 'A6') receipts.push(buildReceiptDataFromPosOrder(finalizeOrder(order), config));
  for (const receipt of receipts) {
    expect(receipt.payments.map((p) => p.tender)).toStrictEqual(tenders);
    for (const p of receipt.payments) if (p.method === 'external') expect(p).not.toHaveProperty('tender');
    expect(changeLeftMinor(receipt)).toBe(left);
    expect(receiptTemplateData(receipt, { formatMoney }).changeInLegs).toStrictEqual({ left: left ? '3.00' : '' });
    expectRows(receipt, rows);
  }
});

function expectNoTender(receipt: ReceiptData) {
  for (const p of receipt.payments) expect(p).not.toHaveProperty('tender');
  const data = receiptTemplateData(receipt);
  for (const p of data.payments) expect(p).not.toHaveProperty('tender');
  expect(data).not.toHaveProperty('changeInLegs');
}

it('A8 keeps the cash handed over and the separate pay-back', () => {
  const order = { ...sale([{ ...recorded(2000, 2000, 0), reopened: true, sessionId: 's' }]), reopenedFor: 'unknown_variant' as const };
  const stored = finalizeOrder(order);
  for (const receipt of [buildReceiptData(order, config, stored), buildReceiptDataFromPosOrder(stored, config)]) {
    expectNoTender(receipt);
    expectRows(receipt, [['Cash', '20.00'], ['Cash returned', '3.00']]);
  }
});

it('A9 keeps the card terminal row', () => {
  const order = sale([card(1700)]);
  for (const receipt of [buildReceiptData(order, config), buildReceiptDataFromPosOrder(finalizeOrder(order), config)]) {
    expectNoTender(receipt);
    expectRows(receipt, [['Card terminal', '17.00']]);
  }
});

it('A10 leaves store order cash alone', () => {
  expectNoTender(buildReceiptDataFromStoreOrder({
    id: '1', reference: '1', status: 'completed', placedAt: '2026-10-06T04:54:03.000Z', currency: 'EUR',
    pricesIncludeTax: false, customer: null, lines: [], fees: [], shipping: [], coupons: [], taxLines: [],
    discountMinor: 0, discountTaxMinor: 0, taxMinor: 0, totalMinor: 1700,
    payments: [{ method: 'pos_cash', title: 'Cash', kind: 'cash', amountMinor: 1700 }], refunds: [],
  }, config));
});

it('A11 does not reconstruct missing tender on a stored cash leg', () => {
  const stored = finalizeOrder(sale([cash(1700)]));
  expectNoTender(buildReceiptDataFromPosOrder({ ...stored, payments: [{ id: 'old', method: 'cash', amountMinor: 1700 }] }, config));
});

it.each([
  { legs: [recorded(1700, 2000, 200)] },
  { legs: [recorded(0, 0, 0), card(1700)] },
])('A12 leaves inconsistent or zero tender alone ($legs)', ({ legs }) => {
  const order = sale(legs);
  expectNoTender(buildReceiptData(order, config));
  expectNoTender(buildReceiptDataFromPosOrder(finalizeOrder(order), config));
});

it('B1 keeps the full tender and change in a host template', () => {
  const receipt = buildReceiptData(sale(cases[0].legs), config);
  const template = '{{#payments}}{{method}}={{amount}};{{/payments}}{{#change}}change={{change}}{{/change}}';
  expect(renderReceiptTemplate(template, receiptTemplateData(receipt, { formatMoney }))).toBe('Cash=20.00;change=3.00');
});

it.each(cases)('B2 $id reconciles the handed-over amounts less change to the sale total', ({ legs }) => {
  const receipt = buildReceiptData(sale(legs), config);
  expect(receipt.payments.reduce((sum, p) => sum + p.amountMinor, 0) - receipt.changeDueMinor).toBe(receipt.totals.totalMinor);
});
