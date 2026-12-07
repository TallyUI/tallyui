import { describe, expect, it } from 'vitest';
import type { ReceiptTemplate } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { DEFAULT_RECEIPT_HTML_TEMPLATE, renderLogiclessTemplate, renderStoreReceiptTemplate, type ReceiptTemplateData } from './index';

function text(html: string): string {
  return (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ');
}

function render(data: ReceiptTemplateData): string {
  return renderLogiclessTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, data);
}

const full: ReceiptTemplateData = {
  store: { name: 'Corner Cafe', addressLines: [{ line: '1 High St' }, { line: 'Springfield' }] },
  document: { title: 'Receipt', isReprint: true, reprintCount: 2 },
  order: { number: 'ord-1001', date: '10 Nov 2026, 09:30' },
  cashier: 'Sam',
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
  subtotal: '€9.50',
  lineDiscount: '−€0.70',
  orderDiscount: '−€0.50',
  charges: [{ label: 'Delivery', amount: '€1.20' }],
  taxes: [{ label: 'incl. VAT 20%', amount: '€1.58' }],
  total: '€9.50',
  payments: [
    { method: 'Cash', amount: '€10.00', reference: '' },
    { method: 'Card terminal', amount: '€1.00', reference: 'AUTH-77' },
  ],
  change: '€0.50',
  paidBack: [{ label: 'Cash returned', amount: '€1.00' }],
  note: 'Leave at the door',
  qrPayload: 'QR-SECRET-PAYLOAD',
};

describe('DEFAULT_RECEIPT_HTML_TEMPLATE', () => {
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
      'Order', 'Date', 'Cashier', 'Register', 'Customer', 'Copy 2', 'Subtotal', 'Line discounts',
      'Order discount', 'Total', 'Change', 'Thank you', 'Card terminal AUTH-77',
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

  it('SH4 prints Refund due only without paidBack', () => {
    const data = { ...full, refundDue: '€3.00' };
    expect(text(render(data))).not.toContain('Refund due');
    delete data.paidBack;
    const printed = text(render(data));
    expect(printed).toContain('Refund due');
    expect(printed).toContain('€3.00');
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
    builder.addPayment({ method: 'cash', amountMinor: 2200 });
    const printed = text(renderStoreReceiptTemplate(template, { kind: 'sent', order: builder.getSnapshot() }, {
      config: { storeName: 'Corner Shop' }, pricesIncludeTax: false,
    }));
    for (const value of ['Corner Shop', 'Mug', 'Subtotal', '$20.00', 'Total', '$22.00', 'Cash']) {
      expect(printed).toContain(value);
    }
  });

  it('SH7 is a logicless HTML body', () => {
    expect(DEFAULT_RECEIPT_HTML_TEMPLATE.startsWith('<article')).toBe(true);
    for (const tag of ['<receipt', '<qrcode', '{{{']) expect(DEFAULT_RECEIPT_HTML_TEMPLATE).not.toContain(tag);
  });
});
