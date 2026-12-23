import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptTemplate } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { buildReceiptData } from '../receipt/build-receipt-data';
import { DEFAULT_RECEIPT_HTML_TEMPLATE, receiptTemplateData, renderLogiclessTemplate, renderStoreReceiptTemplate, type ReceiptTemplateData } from './index';

afterEach(() => vi.unstubAllGlobals());

function text(html: string): string {
  return (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ');
}

/** Each two-cell table row as [label, value], in document order. */
function rows(html: string): string[][] {
  return Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tr'))
    .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim()))
    .filter((cells) => cells.length === 2);
}

function render(data: ReceiptTemplateData): string {
  return renderLogiclessTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, data);
}

const full: ReceiptTemplateData = {
  store: { name: 'Corner Cafe', addressLines: [{ line: '1 High St' }, { line: 'Springfield' }] },
  document: { title: 'Receipt', isReprint: true, reprintCount: 2 },
  order: { number: 'ord-1001', date: '10 Nov 2026, 09:30' },
  cashier: 'Sam',
  cashierLabel: 'Cashier',
  register: 'Front till',
  customer: 'Ada Lovelace',
  customerTaxIds: [{ label: 'VAT', value: 'GB123456789' }],
  lines: [
    {
      name: 'Flat white', options: [{ text: 'Size: Large' }], detail: '2 × €3.50', amount: '€7.00',
      discounts: [{ label: 'Staff 10% off', amount: '−€0.70' }],
    },
    { name: 'Croissant', options: [], detail: '1 × €2.50', amount: '€2.50', discounts: [] },
  ],
  subtotal: '€9.51',
  lineDiscount: '−€0.72',
  orderDiscount: '−€0.53',
  charges: [{ label: 'Delivery', amount: '€1.24' }],
  taxes: [{ label: 'incl. VAT 20%', amount: '€1.55' }],
  total: '€11.06',
  payments: [
    { method: 'Cash', amount: '€10.00', reference: '' },
    { method: 'Card terminal', amount: '€1.17', reference: 'AUTH-77' },
  ],
  change: '€0.11',
  paidBack: [{ label: 'Cash returned', amount: '€0.89' }],
  note: 'Leave at the door',
  qrPayload: 'QR-SECRET-PAYLOAD',
};

const FULL_ROWS: string[][] = [
  ['Order', 'ord-1001'], ['Date', '10 Nov 2026, 09:30'], ['Cashier', 'Sam'], ['Register', 'Front till'],
  ['Customer', 'Ada Lovelace'], ['VAT', 'GB123456789'], ['2 × €3.50', '€7.00'],
  ['Staff 10% off', '−€0.70'], ['1 × €2.50', '€2.50'], ['Subtotal', '€9.51'], ['Line discounts', '−€0.72'],
  ['Order discount', '−€0.53'], ['Delivery', '€1.24'], ['incl. VAT 20%', '€1.55'], ['Total', '€11.06'],
  ['Cash', '€10.00'], ['Card terminal AUTH-77', '€1.17'], ['Change', '€0.11'], ['Cash returned', '€0.89'],
];

describe('DEFAULT_RECEIPT_HTML_TEMPLATE', () => {
  it('prints only the supplied refund parts immediately after pay-back', () => {
    const owed = { label: 'Refund owed to Card', amount: '€4.00' };
    const pending = { label: 'Refund not confirmed', amount: '€6.00' };
    expect(rows(render(full))).toStrictEqual(FULL_ROWS);
    expect(rows(render({ ...full, refundParts: [owed] }))).toStrictEqual([...FULL_ROWS, [owed.label, owed.amount]]);
    expect(rows(render({ ...full, refundParts: [owed, pending] })))
      .toStrictEqual([...FULL_ROWS, [owed.label, owed.amount], [pending.label, pending.amount]]);
  });

  it('SH1 prints every string of the data except the QR payload', () => {
    function strings(value: unknown): string[] {
      if (typeof value === 'string') return value ? [value] : [];
      if (typeof value !== 'object' || value === null) return [];
      return Object.entries(value).flatMap(([key, child]) => key === 'qrPayload' ? [] : strings(child));
    }
    const printed = text(render(full));
    for (const value of strings(full)) expect(printed).toContain(value.replace(/\s+/g, ' '));
    expect(printed).not.toContain('QR-SECRET-PAYLOAD');
  });

  it("SH2 prints the thermal body's labels", () => {
    const printed = text(render(full));
    for (const label of [
      'Cashier', 'Register', 'Customer', 'Copy 2', 'Line discounts',
      'Order discount', 'Thank you', 'Card terminal AUTH-77',
    ]) expect(printed).toContain(label);
  });

  it('SH3 hides rows whose value is empty', () => {
    const data = {
      ...full, cashier: '', register: '', customer: '', lineDiscount: '', orderDiscount: '', change: '',
      note: '', customerTaxIds: [], document: { ...full.document, isReprint: false },
    };
    delete data.paidBack;
    const printed = text(render(data));
    for (const label of [
      'Cashier', 'Register', 'Customer', 'Line discounts', 'Order discount', 'Change', 'Copy', 'Refund due', 'Cash returned',
    ]) expect(printed).not.toContain(label);
    expect(printed).toContain('Subtotal');
    expect(printed).toContain('Total');
  });

  it('SH-B1 a blank order number prints no Order row, and Date still prints', () => {
    const html = render({ ...full, order: { ...full.order, number: '' } });
    const printedRows = rows(html);
    expect(printedRows.some(([label]) => label === 'Order')).toBe(false);
    expect(printedRows).toContainEqual(['Date', '10 Nov 2026, 09:30']);
    expect(html).not.toContain('undefined');
  });

  it('SH-B2 an unpaid bill prints title, lines and totals, with no order number or payment block', () => {
    const bill = {
      ...full, order: { ...full.order, number: '' }, payments: [], change: '',
      document: { ...full.document, title: 'Bill — not paid', isReprint: false },
    };
    delete bill.paidBack;
    const html = render(bill);
    const printed = text(html);
    for (const value of ['Bill — not paid', 'Flat white', 'Croissant', 'Subtotal', 'Total']) expect(printed).toContain(value);
    expect(rows(html).some(([label]) => label === 'Order')).toBe(false);
    for (const label of ['Change', 'Refund due', 'Cash returned']) expect(printed).not.toContain(label);
  });

  it('SH4 prints Refund due only without paidBack', () => {
    const data = { ...full, refundDue: '€3.00' };
    expect(rows(render(data)).map(([label]) => label)).not.toContain('Refund due');
    delete data.paidBack;
    const printed = rows(render(data));
    expect(printed).toContainEqual(['Refund due', '€3.00']);
    expect(printed.map(([label]) => label)).not.toContain('Cash returned');
  });

  it('SH5 escapes the data', () => {
    const name = '<img src=x onerror=alert(1)>Shop & Co';
    const html = render({ ...full, store: { ...full.store, name } });
    expect(new DOMParser().parseFromString(html, 'text/html').body.querySelector('img')).toBeNull();
    expect(text(html)).toContain(name);
  });

  it('SH6 prints a sale through renderStoreReceiptTemplate', () => {
    const template: ReceiptTemplate = {
      id: 'standard', kind: 'receipt', title: 'Standard', engine: 'html', dataModel: 'tallyui', body: DEFAULT_RECEIPT_HTML_TEMPLATE,
    };
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 100000, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Mug', sku: 'MUG', unitPrice: { amount: 1000, currency: 'USD' }, quantity: 2 });
    builder.addPayment({ method: 'cash', amountMinor: 2500 });
    const html = renderStoreReceiptTemplate(template, { kind: 'sent', order: builder.getSnapshot() }, {
      config: { storeName: 'Corner Shop' }, pricesIncludeTax: false,
    });
    expect(text(html)).toContain('Corner Shop');
    expect(text(html)).toContain('Mug');
    const printed = rows(html);
    for (const row of [['Subtotal', '$20.00'], ['Total', '$22.00'], ['Cash', '$22.00'], ['Tendered', '$25.00'], ['Change', '$3.00']]) {
      expect(printed).toContainEqual(row);
    }
  });

  it('SH7 is a logicless HTML body', () => {
    expect(DEFAULT_RECEIPT_HTML_TEMPLATE.startsWith('<article')).toBe(true);
    for (const tag of ['<receipt', '<qrcode', '{{{']) expect(DEFAULT_RECEIPT_HTML_TEMPLATE).not.toContain(tag);
  });

  it("SH8 prints each label beside its own value, in the thermal body's order", () => {
    expect(rows(render(full))).toEqual(FULL_ROWS);
  });

  it('SH9 survives the React Native (xmldom) sanitizer path', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('DOMParser', undefined);
    const html = render(full);
    vi.unstubAllGlobals();
    expect(rows(html)).toEqual(FULL_ROWS);
    for (const fragment of ['colspan="2"', '<article', '<hr', 'white-space: nowrap']) expect(html).toContain(fragment);
  });
});

describe('receipt paper gaps (#2051, #2052, #2053)', () => {
  const twoRates = [{ label: 'VAT 10%', amount: '€2.40' }, { label: 'VAT 5%', amount: '€0.60' }];

  it('SH-G3a prints Total tax immediately above the rate rows, which are indented as its breakdown', () => {
    const html = render({ ...full, taxTotal: { label: 'Total tax', amount: '€3.00' }, taxes: twoRates });
    const printed = rows(html);
    const at = printed.findIndex(([label]) => label === 'Total tax');
    expect(printed[at]).toEqual(['Total tax', '€3.00']);
    expect(printed.slice(at + 1, at + 3)).toEqual([['VAT 10%', '€2.40'], ['VAT 5%', '€0.60']]);
    expect(html).toContain('<td>Total tax</td>');
    for (const label of ['VAT 10%', 'VAT 5%']) expect(html).toContain(`<td style="padding-left: 12px;">${label}</td>`);
  });

  it('SH-G3d inclusive paper prints incl. Tax, then both rates indented', () => {
    const inclusive = [{ label: 'incl. VAT 10%', amount: '€2.40' }, { label: 'incl. VAT 5%', amount: '€0.60' }];
    const html = render({ ...full, taxTotal: { label: 'incl. Tax', amount: '€3.00' }, taxes: inclusive });
    const printed = rows(html);
    const at = printed.findIndex(([label]) => label === 'incl. Tax');
    expect(printed.slice(at, at + 3)).toEqual([['incl. Tax', '€3.00'], ['incl. VAT 10%', '€2.40'], ['incl. VAT 5%', '€0.60']]);
    expect(html).toContain('<td>incl. Tax</td>');
    for (const { label } of inclusive) expect(html).toContain(`<td style="padding-left: 12px;">${label}</td>`);
  });

  it('SH-G3b prints Total tax with no rate rows', () => {
    const printed = rows(render({ ...full, taxTotal: { label: 'Total tax', amount: '€3.00' }, taxes: [] }));
    const at = printed.findIndex(([label]) => label === 'Total tax');
    expect(printed[at]).toEqual(['Total tax', '€3.00']);
    expect(printed[at + 1]).toEqual(['Total', '€11.06']);
  });

  it('SH-G3c without taxTotal, the render is byte-identical to the pre-#2053 template', () => {
    const original = '{{#taxes}}<tr><td>{{label}}</td><td style="text-align: right; white-space: nowrap;">{{amount}}</td></tr>{{/taxes}}';
    const before = DEFAULT_RECEIPT_HTML_TEMPLATE.replace(/\{\{#taxTotal\}\}[\s\S]*\{\{\/taxTotal\}\}/, original);
    expect(before).not.toBe(DEFAULT_RECEIPT_HTML_TEMPLATE);
    expect(before).toContain(`{{/charges}}\n      ${original}\n      <tr style="font-weight: bold;">`); // the sections added no whitespace around themselves
    expect(render(full)).toBe(renderLogiclessTemplate(before, full));
    expect(render(full)).not.toContain('padding-left: 12px;">incl. VAT 20%');
  });

  it('SH-G3e an exempt receipt prints its one row without padding', () => {
    const html = render({ ...full, taxes: [{ label: 'Tax exempt', amount: '€0.00' }] });
    expect(rows(html)).toContainEqual(['Tax exempt', '€0.00']);
    expect(html).toContain('<td>Tax exempt</td>');
    expect(html).not.toContain('padding-left: 12px;">Tax exempt');
  });

  it("SH-G1 prints the store's order code, not the local id", () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Mug', unitPrice: { amount: 1000, currency: 'USD' } });
    builder.addPayment({ method: 'cash', amountMinor: 1000 });
    const order = builder.getSnapshot();
    const html = render(receiptTemplateData(buildReceiptData(order, { storeName: 'Shop', orderNumber: 'DEMO-12' })));
    expect(rows(html)).toContainEqual(['Order', 'DEMO-12']);
    expect(html).not.toContain(order.id);
  });

  it('SH-G2 prints a stripe leg as Stripe', () => {
    const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
    builder.addLine({ productId: 'p1', name: 'Mug', unitPrice: { amount: 1000, currency: 'USD' } });
    const receipt = buildReceiptData(builder.getSnapshot(), { storeName: 'Shop' });
    const printed = rows(render(receiptTemplateData({ ...receipt, payments: [{ method: 'stripe', amountMinor: 1000 }] })));
    expect(printed).toContainEqual(['Stripe', '$10.00']);
    expect(printed.map(([label]) => label)).not.toContain('stripe');
  });
});
