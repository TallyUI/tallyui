import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptData } from '../receipt/types';
import {
  DEFAULT_RECEIPT_HTML_TEMPLATE, DEFAULT_RECEIPT_TEMPLATES, parseXml, receiptTemplateData, renderLogiclessTemplate, renderReceiptHtml,
  renderReceiptTemplate, renderThermalPreview, sanitizeHtml,
} from './index';

afterEach(() => vi.unstubAllGlobals());

const fixture: ReceiptData = {
  schemaVersion: '1.4.0',
  software: { name: 'TallyUI', plugin_version: '', app_version: '3.12.0', app_build: '', platform: 'web' },
  currency: 'EUR',
  header: { storeName: 'Corner Cafe', orderNumber: 'ord-1001', date: '2026-11-10T09:30:00.000Z', cashier: 'Sam' },
  register: { id: 'front', name: 'Front till' },
  fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
  lineItems: [
    {
      name: 'Espresso', sku: 'ESP', quantity: 2, unitPriceMinor: 450, attributes: { Size: 'Large' },
      displayAmountMinor: 900, displayDiscounts: [{ label: 'Happy hour', amountMinor: 100 }], lineTotalMinor: 760,
    },
    {
      name: 'Muffin', sku: 'MUF', quantity: 1, unitPriceMinor: 300,
      displayAmountMinor: 300, displayDiscounts: [], lineTotalMinor: 290,
    },
  ],
  fees: [],
  shipping: [],
  discounts: [],
  orderDiscountMinor: 50,
  totals: {
    taxInclusive: false, subtotalMinor: 1200, discountMinor: 150,
    taxLines: [{ label: 'VAT 10%', ratePpm: 100000, amountMinor: 105 }], taxMinor: 105, totalMinor: 1155,
  },
  payments: [{ method: 'cash', amountMinor: 2000 }],
  changeDueMinor: 845,
  footer: {},
};

const options = {
  formatMoney: (m: number, c: string) => `${c} ${(m / 100).toFixed(2)}`,
  formatDate: (iso: string) => iso.slice(0, 10),
};

function rows(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('[style*="display: flex"]')).map((row) =>
    Array.from(row.children).map((child) => (child.textContent ?? '').trim()).join(' | '));
}

describe('receipt templates', () => {
  it('prepends the awaiting-store line only on an unconfirmed receipt', () => {
    const html = renderReceiptHtml(fixture, options);
    expect(html).not.toContain('data-receipt-awaiting-store');
    expect(renderReceiptHtml({ ...fixture, awaitingStore: true }, options))
      .toBe(`<div data-receipt-awaiting-store="">Awaiting store · not yet confirmed</div>${html}`);
  });

  it("T4: the customer's tax IDs print right under the customer", () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const z9 = { type: 'zz_unknown', value: 'Z9' };
    const header = { ...fixture.header, customer: 'Alice', customerTaxIds: [{ ...gb, label: 'VAT No.' }, { ...z9, label: 'Tax ID' }] };
    const rendered = rows(renderReceiptHtml({ ...fixture, header }, options));
    const start = rendered.indexOf('Customer | Alice');
    expect(rendered.slice(start, start + 3)).toStrictEqual(['Customer | Alice', 'VAT No. | GB123456789', 'Tax ID | Z9']);
    expect(receiptTemplateData(fixture).customerTaxIds).toStrictEqual([]);
  });

  it('T4b: a long tax ID value wraps in HTML instead of being cut off', () => {
    const value = 'A'.repeat(64);
    const customerTaxIds = [{ type: 'gb_vat', label: 'VAT No.', value }];
    const header = { ...fixture.header, customer: 'Alice', customerTaxIds };
    const html = renderReceiptHtml({ ...fixture, header }, options);
    expect(html).toContain(`<span style="flex: 1; text-align: right; overflow: hidden">${value}</span>`);
    expect(html).not.toMatch(/<span style="[^"]*white-space: pre;[^"]*">A{64}<\/span>/);
  });

  it('K5: the standard HTML receipt leaves out item SKUs', () => {
    const html = renderReceiptTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, receiptTemplateData(fixture, options));
    expect(html).toContain('Espresso');
    expect(html).not.toContain('SKU:');
    expect(html).not.toContain('ESP');
    expect(html).not.toContain('MUF');
  });

  it('renders the key lines of an 80 mm receipt', () => {
    const html = renderReceiptHtml(fixture, options);
    for (const text of ['width: 48ch', 'Corner Cafe', 'Receipt', 'Espresso', 'Size: Large', 'Muffin', 'Thank you']) {
      expect(html).toContain(text);
    }
    const renderedRows = rows(html);
    for (const row of [
      'Order | ord-1001', 'Date | 2026-11-10', 'Cashier | Sam', 'Register | Front till',
      '2 × EUR 4.50 | EUR 9.00', 'Happy hour | −EUR 1.00', '1 × EUR 3.00 | EUR 3.00',
      'Subtotal | EUR 12.00', 'Line discounts | −EUR 1.00', 'Order discount | −EUR 0.50',
      'VAT 10% | EUR 1.05', 'Total | EUR 11.55', 'Cash | EUR 20.00', 'Change | EUR 8.45',
    ]) {
      expect(renderedRows).toContain(row);
    }
    expect(renderedRows.some((row) => row.startsWith('Customer'))).toBe(false);
  });

  it('renders the 58 mm template at 32 characters', () => {
    const html = renderReceiptHtml(fixture, { ...options, paper: '58mm' });
    expect(html).toContain('width: 32ch');
    expect(rows(html)).toContain('Total | EUR 11.55');
    expect(html).toContain('height: 4.2em');
  });

  it('both thermal templates drop the Order row when the order number is blank, and keep it otherwise', () => {
    const blank = { ...fixture, header: { ...fixture.header, orderNumber: '' } };
    for (const paper of ['58mm', '80mm'] as const) {
      const numberedRows = rows(renderReceiptHtml(fixture, { ...options, paper }));
      expect(numberedRows.filter((row) => row.startsWith('Order |'))).toEqual(['Order | ord-1001']);
      const blankRows = rows(renderReceiptHtml(blank, { ...options, paper }));
      expect(blankRows.some((row) => row.startsWith('Order |'))).toBe(false);
      expect(blankRows).toContain('Date | 2026-11-10');
      expect(blankRows).toContain('Order discount | −EUR 0.50');
    }
  });

  it('template data and both default templates show Refund due on a reopened sale paid beyond its new total, and no Change', () => {
    const reopened: ReceiptData = {
      ...fixture, payments: [{ method: 'external', amountMinor: 1955 }], changeDueMinor: 0, refundDueMinor: 800,
    };
    const data = receiptTemplateData(reopened, options);
    expect(data.refundDue).toBe('EUR 8.00');
    expect(data.change).toBe('');
    for (const paper of ['58mm', '80mm'] as const) {
      const renderedRows = rows(renderReceiptHtml(reopened, { ...options, paper }));
      expect(renderedRows).toContain('Refund due | EUR 8.00');
      expect(renderedRows.some((row) => row.startsWith('Change'))).toBe(false);
    }
    expect(receiptTemplateData(fixture, options)).not.toHaveProperty('refundDue');
  });

  it('prints a missing field as empty, never undefined', () => {
    expect(renderThermalPreview('<receipt><text>[{{customer.name}}]</text></receipt>', {})).toContain('[]');
    const withoutCashier: ReceiptData = {
      ...fixture, header: { ...fixture.header }, register: { ...fixture.register, name: '' },
    };
    delete withoutCashier.header.cashier;
    const html = renderReceiptHtml(withoutCashier, options);
    expect(html).not.toContain('undefined');
    expect(rows(html).some((row) => row.startsWith('Cashier') || row.startsWith('Register'))).toBe(false);
  });

  it('escapes data in a logicless template', () => {
    const html = renderLogiclessTemplate('<p>{{name}}</p>', { name: '<script>x</script>' });
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script');
  });

  it('strips a script and an on* attribute', () => {
    const html = sanitizeHtml(
      '<p onclick="steal()">Hi</p><script>alert(1)</script><img src="javascript:alert(1)">',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<p>Hi</p>');
  });

  it('renders a QR payload as a pending placeholder', () => {
    const html = renderReceiptHtml({ ...fixture, fiscal: { ...fixture.fiscal, qr_payload: 'QR-DATA' } }, options);
    expect(html).toContain('data-barcode-kind="qrcode"');
    expect(html).toContain('data-barcode-pending="true"');
    expect(html).toContain('QR-DATA');
  });

  it('rejects XML that is not a receipt', () => {
    expect(() => parseXml('<ticket />')).toThrow(/Expected <receipt> root element/);
    expect(() => parseXml('<receipt><text>')).toThrow(/XML parse error/);
  });

  it('sanitizes with DOMPurify when a browser DOM is present', () => {
    const html = sanitizeHtml(
      '<p>a</p><a href="javascript:alert(1)">x</a><iframe src="https://x"></iframe>' +
      '<form><button formaction="javascript:alert(1)">b</button></form>',
    );
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('<a>x</a>');
    expect(html).toContain('<button>b</button>');
  });

  it('walks the DOM when DOMParser has no window (SSR)', () => {
    vi.stubGlobal('window', undefined);
    const html = sanitizeHtml(
      '<p onclick="steal()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<p>Hi</p>');
  });

  it('parses and sanitizes with xmldom when there is no DOMParser (React Native)', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('DOMParser', undefined);
    expect(parseXml('<receipt paper-width="32"><text>Hi</text></receipt>')).toEqual({
      type: 'receipt', paperWidth: 32, children: [{ type: 'text', children: [{ type: 'raw-text', value: 'Hi' }] }],
    });
    expect(() => parseXml('<receipt><text>')).toThrow(/XML parse error/);
    const html = sanitizeHtml('<p onclick="steal()">Hi</p><script>alert(1)</script>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('xmlns');
    expect(html).toContain('Hi');
    expect(html).toContain('<p');
    const receipt = renderReceiptHtml(fixture, options);
    expect(receipt).toContain('width: 48ch');
    expect(receipt).toContain('Total');
    expect(receipt).not.toContain('<script');
  });
});

describe('#3285: thermal receipt text and paper width', () => {
  const template = '<receipt><text>{{name}}</text></receipt>';
  const forbidden = [
    ['vertical tab', '\v'], ['NUL', '\0'], ['escape', '\u001b'], ['U+FFFE', '\ufffe'],
  ];

  it.each(forbidden)('T1: jsdom removes %s from a value', (_, char) => {
    const html = renderThermalPreview(template, { name: `Esp${char}resso` });
    expect(html).toContain('<div>Espresso</div>');
    expect(html).not.toContain(char);
  });

  it.each(forbidden)('T2: xmldom removes %s from a value', (_, char) => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('DOMParser', undefined);
    const html = renderThermalPreview(template, { name: `Esp${char}resso` });
    expect(html).toContain('<div>Espresso</div>');
    expect(html).not.toContain(char);
  });

  it('T4: the default thermal template keeps both sides of a vertical tab in an option name', () => {
    const line = { ...fixture.lineItems[0], attributes: { 'Si\vze': 'Large' } };
    const data = receiptTemplateData({ ...fixture, lineItems: [line] }, options);
    const html = renderThermalPreview(DEFAULT_RECEIPT_TEMPLATES['80mm'], data);
    expect(html).toContain('Size: Large');
    expect(html).not.toContain('\v');
  });

  it('T5: passes XML whitespace, accented text, currency and an emoji unchanged to the parser', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
    try {
      const name = 'Tea\t\n\rCafé € 🍵';
      const html = renderThermalPreview(template, { name });
      expect(parse).toHaveBeenCalledWith(`<receipt><text>${name}</text></receipt>`, 'text/xml');
      expect(html).toContain('Café € 🍵');
    } finally {
      parse.mockRestore();
    }
  });

  it.each(['\ud800', '\udfff'])('T6: removes a lone surrogate (%#) and keeps the surrounding text', (char) => {
    expect(renderThermalPreview(template, { name: `Esp${char}resso` })).toContain('<div>Espresso</div>');
  });

  it.each(['DOMPurify', 'DOM walk', 'xmldom'])('T7: %s keeps the paper width as the first attribute', (sanitizer) => {
    if (sanitizer !== 'DOMPurify') vi.stubGlobal('window', undefined);
    if (sanitizer === 'xmldom') vi.stubGlobal('DOMParser', undefined);
    expect(renderReceiptHtml(fixture, { ...options, paper: '80mm' })).toMatch(/^<div data-receipt-chars="48" style="/);
    expect(renderReceiptHtml(fixture, { ...options, paper: '58mm' })).toMatch(/^<div data-receipt-chars="32" style="/);
  });
});

describe('#2055: the cashier row on a till session', () => {
  const till: ReceiptData = { ...fixture, header: { ...fixture.header, cashier: 'Front till', cashierKind: 'till' } };
  const htmlRow = (label: string, value: string) =>
    `<tr><td>${label}</td><td style="text-align: right; white-space: nowrap;">${value}</td></tr>`;
  const thermalRow = (width: number, label: string, value: string) =>
    `<row><col width="${width}">${label}</col><col width="*" align="right">${value}</col></row>`;
  const widths = { '58mm': 10, '80mm': 12 } as const;

  it('both default templates label the row Till on a till receipt, never Cashier', () => {
    for (const paper of ['58mm', '80mm'] as const) {
      const renderedRows = rows(renderReceiptHtml(till, { ...options, paper }));
      expect(renderedRows).toContain('Till | Front till');
      expect(renderedRows.some((row) => row.startsWith('Cashier'))).toBe(false);
      const thermal = renderReceiptTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], receiptTemplateData(till, options));
      expect(thermal).toContain(thermalRow(widths[paper], 'Till', 'Front till'));
      expect(thermal).not.toContain('Cashier');
    }
    const html = renderReceiptTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, receiptTemplateData(till, options));
    expect(html).toContain(htmlRow('Till', 'Front till'));
    expect(html).not.toContain('Cashier');
    expect(renderLogiclessTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, receiptTemplateData(till, options))).not.toContain('Cashier');
  });

  it('a staff receipt prints the same Cashier row as before, in the HTML and both thermal templates', () => {
    const data = receiptTemplateData(fixture, options);
    expect(renderReceiptTemplate(DEFAULT_RECEIPT_HTML_TEMPLATE, data)).toContain(htmlRow('Cashier', 'Sam'));
    for (const paper of ['58mm', '80mm'] as const) {
      expect(renderReceiptTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], data)).toContain(thermalRow(widths[paper], 'Cashier', 'Sam'));
      expect(rows(renderReceiptHtml(fixture, { ...options, paper }))).toContain('Cashier | Sam');
    }
  });
});
