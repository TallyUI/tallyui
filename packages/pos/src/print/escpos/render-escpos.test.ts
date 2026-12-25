// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeThermalTemplate as entryEncode, renderEscpos as entryRender } from '../../index';
import type { ReceiptData } from '../../receipt/types';
import { DEFAULT_RECEIPT_TEMPLATES } from '../../receipt-template/default-templates';
import { parseXml } from '../../receipt-template/parse-xml';
import { renderHtml } from '../../receipt-template/render-html';
import { receiptTemplateData } from '../../receipt-template/template-data';
import { encodeEscPos } from './encode';
import { encodeThermalTemplate, renderEscpos, type RenderEscposOptions } from '../index';
import { resolveCodePage, type EscPosCodePage } from './code-page';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;
const fixture = readFileSync(new URL('./__fixtures__/thermal-every-node.xml', import.meta.url), 'utf8');
const render = (xml: string, options?: RenderEscposOptions) => renderEscpos(parseXml(xml), options);
/** Readable byte sequences: numbers as given, ASCII strings as their codes. */
const seq = (...parts: (number | string)[]): number[] =>
  parts.flatMap((part) => typeof part === 'number' ? [part] : Array.from(part, (char) => char.charCodeAt(0)));
const find = (bytes: Uint8Array, needle: number[], from = 0): number => {
  for (let i = from; i + needle.length <= bytes.length; i++) if (needle.every((b, j) => bytes[i + j] === b)) return i;
  return -1;
};
const count = (bytes: Uint8Array, needle: number[]): number => {
  let n = 0;
  for (let i = find(bytes, needle); i >= 0; i = find(bytes, needle, i + 1)) n++;
  return n;
};
const tail = (bytes: Uint8Array, n: number) => Array.from(bytes.slice(bytes.length - n));
const hex = (byte: number | undefined) => (byte ?? 0).toString(16).padStart(2, '0');

/**
 * Design Q8 "Strip rule": skips every command 13b may emit (and ESC 2/3/!/d, which it must not but may skip),
 * LF ends a line, printable ASCII is itself, 0x80-0xFF is the page's character; anything else throws.
 * Split on LF with the final (always empty) element dropped.
 */
function strip(bytes: Uint8Array, page: EscPosCodePage = resolveCodePage()): string[] {
  let text = '';
  for (let i = 0; i < bytes.length;) {
    const [b, c, m] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    if (b === ESC && (c === 0x40 || c === 0x32)) i += 2;
    else if (b === ESC && [0x4d, 0x74, 0x61, 0x45, 0x2d, 0x21, 0x33, 0x64].includes(c)) i += 3;
    else if (b === ESC && c === 0x70) i += 5;
    else if (b === GS && [0x21, 0x42, 0x68, 0x77, 0x48].includes(c)) i += 3;
    else if (b === GS && c === 0x56 && (m === 0x41 || m === 0x42)) i += 4;
    else if (b === GS && c === 0x6b && m <= 0x06) {
      const nul = bytes.indexOf(0, i + 3);
      if (nul < 0) throw new Error(`GS k function A without NUL at ${i}`);
      i = nul + 1;
    } else if (b === GS && c === 0x6b && m >= 0x41) i += 4 + bytes[i + 3];
    else if (b === GS && c === 0x28 && m === 0x6b) i += 5 + bytes[i + 3] + 256 * bytes[i + 4];
    else if (b === ESC || b === GS) throw new Error(`unknown command ${hex(b)} ${hex(c)} at ${i}`);
    else if (b === LF) { text += '\n'; i++; }
    else if (b >= 0x20 && b <= 0x7e) { text += String.fromCharCode(b); i++; }
    else if (b >= 0x80) { text += page.high[b - 0x80]; i++; }
    else throw new Error(`control byte ${hex(b)} at ${i}`);
  }
  const lines = text.split('\n');
  lines.pop();
  return lines;
}

/** Design Q8's expected lines; `·` marks a trailing space. */
const golden = (block: string) => block.split('\n').slice(1, -1).map((line) => line.replace(/·/g, ' '));
const GOLDEN_32 = golden(`
  Corner Cafe
     12 High Street, Leeds
--------------------------------
Plain bold, under, inv end
  Oat milk, extra hot, no foam,
  in a takeaway cup
                      Right side
Order                      #1001
--------------------------------
Flat White
  2 x 3.50                  7.00
  Loyalty discount··············
  for regular···················
  customers                -1.00
. . . . . . . . . . . . . . . .·
Total                       6.00
════════════════════════════════
Cash  tendered             10.00


Note one
Note two
          Thanks again
         4006381333932
          012345678905



`);
const GOLDEN_48 = golden(`
      Corner Cafe
             12 High Street, Leeds
------------------------------------------------
Plain bold, under, inv end
  Oat milk, extra hot, no foam, in a takeaway
  cup
                                      Right side
Order                                      #1001
------------------------------------------------
Flat White
  2 x 3.50                                  7.00
  Loyalty discount for regular··················
  customers                                -1.00
. . . . . . . . . . . . . . . . . . . . . . . .·
Total                                       6.00
════════════════════════════════════════════════
Cash  tendered                             10.00


Note one
Note two
                  Thanks again
                 4006381333932
                  012345678905



`);

describe('renderEscpos: the every-node fixture (design Q8)', () => {
  const at32 = () => render(fixture, { columns: 32 });

  it('G1 strips to the 32-column golden', () => {
    expect(GOLDEN_32).toHaveLength(28);
    expect(strip(at32())).toEqual(GOLDEN_32);
  });

  it('G2 strips to the 48-column golden', () => {
    expect(GOLDEN_48).toHaveLength(27);
    expect(strip(render(fixture, { columns: 48 }))).toEqual(GOLDEN_48);
  });

  it("G3 defaults columns to the template's paper-width (48)", () => {
    expect(render(fixture)).toEqual(render(fixture, { columns: 48 }));
  });

  it('B1 starts with init, Font A and cp437', () => {
    expect(Array.from(at32().slice(0, 8))).toEqual([ESC, 0x40, ESC, 0x4d, 0, ESC, 0x74, 0]);
  });

  it('B2 pads the 2x bold title in its own style, then resets before the address pad', () => {
    expect(find(at32(), seq(GS, 0x21, 0x11, ESC, 0x45, 1, '  Corner Cafe', LF,
      GS, 0x21, 0, ESC, 0x45, 0, '     12 High Street, Leeds', LF))).toBeGreaterThan(0);
  });

  it('B3 styles each run of one line lazily', () => {
    expect(find(at32(), seq('Plain ', ESC, 0x45, 1, 'bold', ESC, 0x45, 0, ', ', ESC, 0x2d, 1, 'under', ESC, 0x2d, 0,
      ', ', GS, 0x42, 1, 'inv', GS, 0x42, 0, ' end', LF))).toBeGreaterThan(0);
  });

  it('B4 bolds the Total row and unbolds before the double rule', () => {
    const bytes = at32();
    const total = find(bytes, seq('Total'));
    const rule = bytes.indexOf(0xcd);
    expect(Array.from(bytes.slice(total - 3, total))).toEqual([ESC, 0x45, 1]);
    expect(rule).toBeGreaterThan(total);
    expect(Array.from(bytes.slice(rule - 3, rule))).toEqual([ESC, 0x45, 0]);
  });

  it('B5 prints CODE128 and QR natively, centred by ESC a, and sends ESC a nowhere else', () => {
    const bytes = at32();
    expect(find(bytes, seq(ESC, 0x61, 1, GS, 0x68, 0x32, GS, 0x77, 3, GS, 0x48, 2, GS, 0x6b, 0x49, 0x0c,
      '{BORDER-1001', ESC, 0x61, 0))).toBeGreaterThan(0);
    expect(find(bytes, seq(ESC, 0x61, 1,
      GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0,
      GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, 4,
      GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31,
      GS, 0x28, 0x6b, 0x21, 0, 0x31, 0x50, 0x30, 'https://example.invalid/r/1001',
      GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30,
      ESC, 0x61, 0))).toBeGreaterThan(0);
    expect(count(bytes, [ESC, 0x61])).toBe(4);
  });

  it('B6 ends with the feed, the drawer pulse and the partial cut', () => {
    expect(tail(at32(), 12)).toEqual([LF, LF, LF, ESC, 0x70, 0, 0x19, 0xfa, GS, 0x56, 0x42, 0]);
  });
});

describe('renderEscpos: awaitingStore', () => {
  const xml = '<receipt><text>Hi</text></receipt>';

  it('encodes a one-column template with the awaiting-store notice', () => {
    const bytes = encodeThermalTemplate(xml, {}, { columns: 1, awaitingStore: true });
    expect(bytes.length).toBeGreaterThan(0);
  });

  it.each([32, 48])('prepends the notice and a rule at %i columns', (columns) => {
    const bytes = render(xml, { columns, awaitingStore: true });
    const notice = columns === 32 ? 'Awaiting store · not yet\nconfirmed\n' : 'Awaiting store · not yet confirmed\n';
    const prefix = seq(ESC, 0x40, ESC, 0x4d, 0, ESC, 0x74, 0,
      ...Array.from(notice, (char) => char === '·' ? 0xfa : char.charCodeAt(0)), '-'.repeat(columns), LF);
    expect(Array.from(bytes.slice(0, prefix.length))).toEqual(prefix);
  });

  it('prints identical bytes with awaitingStore false or omitted', () => {
    expect(render(xml, { columns: 32, awaitingStore: false })).toEqual(render(xml, { columns: 32 }));
  });

  it('passes awaitingStore through encodeThermalTemplate', () => {
    const bytes = encodeThermalTemplate('<receipt><text>{{name}}</text></receipt>', { name: 'Hi' }, { columns: 32, awaitingStore: true });
    expect(find(bytes, [0xfa])).toBeGreaterThanOrEqual(0);
    expect(find(bytes, seq('Awaiting store'))).toBeGreaterThanOrEqual(0);
  });
});

describe('renderEscpos: drawer', () => {
  it('D1 openDrawer pulses once, before the trailing feed and cut, when the template has no drawer', () => {
    const noDrawer = fixture.replace('<drawer />', '');
    expect(noDrawer).not.toBe(fixture);
    const bytes = render(noDrawer, { openDrawer: true });
    expect(count(bytes, [ESC, 0x70, 0, 0x19, 0xfa])).toBe(1);
    expect(tail(bytes, 12)).toEqual([ESC, 0x70, 0, 0x19, 0xfa, LF, LF, LF, GS, 0x56, 0x42, 0]);
  });

  it('D2 openDrawer adds no pulse when the template has a drawer', () => {
    expect(count(render(fixture, { openDrawer: true }), [ESC, 0x70])).toBe(1);
  });

  it('D3 a drawer with no connector uses options.drawerConnector', () => {
    expect(find(render('<receipt><drawer /></receipt>', { drawerConnector: 'pin5' }), [ESC, 0x70, 1, 0x19, 0xfa]))
      .toBeGreaterThan(0);
  });
});

describe('renderEscpos: layout rules', () => {
  it('S1 wraps 2x text at half the columns', () => {
    expect(strip(render('<receipt paper-width="32"><size width="2" height="1"><text>abcdefgh ijklmnop</text></size></receipt>')))
      .toEqual(['abcdefgh', 'ijklmnop']);
  });

  it('R1 gives the last * column the remainder', () => {
    const xml = '<receipt paper-width="33"><row><col width="10">a</col><col width="*">b</col>'
      + '<col width="*" align="right">c</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['a'.padEnd(10) + 'b'.padEnd(11) + 'c'.padStart(12)]);
  });

  it('T1 resets the style once before the trailing controls', () => {
    const bytes = render('<receipt><bold><text>x</text></bold><cut /></receipt>');
    expect(Array.from(bytes.slice(find(bytes, seq('x', LF)) + 2))).toEqual([ESC, 0x45, 0, GS, 0x56, 0x42, 0]);
  });

  it('T2 an empty <text> still ends a line', () => {
    expect(strip(render('<receipt><text>Before</text><text></text><text>After</text></receipt>')))
      .toEqual(['Before', '', 'After']);
  });

  it('F1 an empty barcode value prints nothing', () => {
    const bytes = render('<receipt><barcode type="code128"></barcode></receipt>');
    expect(count(bytes, [GS, 0x6b])).toBe(0);
    expect(count(bytes, [LF])).toBe(0);
    expect(strip(bytes)).toEqual([]);
  });
});

describe('renderEscpos: money and cut (vendurepos thermal bug)', () => {
  const receipt: ReceiptData = {
    schemaVersion: '1.4.0', currency: 'EUR',
    software: { name: 'TallyUI', plugin_version: '', app_version: '3.12.0', app_build: '', platform: 'web' },
    header: { storeName: 'Corner Cafe', orderNumber: '1001', date: '2026-11-10T09:30:00.000Z' },
    register: { id: '', name: '' },
    fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
    lineItems: [{
      name: 'Tea', sku: 'TEA', quantity: 2, unitPriceMinor: 952, lineTotalMinor: 1904, displayAmountMinor: 1904,
      displayDiscounts: [],
    }],
    fees: [], shipping: [{ name: 'Delivery', amountMinor: 2450 }], discounts: [], orderDiscountMinor: 0,
    totals: { taxInclusive: false, subtotalMinor: 1904, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 4354 },
    payments: [{ method: 'cash', amountMinor: 4354 }], changeDueMinor: 0, footer: {},
  };
  const formatDate = (iso: string) => iso.slice(0, 10);
  const data = receiptTemplateData(receipt, { formatDate });
  const template = DEFAULT_RECEIPT_TEMPLATES['58mm'];

  it.each([
    ['K1/K2: SKU after options', 'ESP', ['  SKU: ESP']],
    ['K3: no SKU or blank line', '', []],
  ] as const)('%s before the amount on both thermal paths and widths', (_, sku, skuLines) => {
    const item = { ...receipt.lineItems[0]!, name: 'Espresso', attributes: { Size: 'Large' }, sku };
    const sale = { ...receipt, lineItems: [item] };
    for (const [paper, columns] of [['58mm', 32], ['80mm', 48]] as const) {
      for (const bytes of [
        encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], receiptTemplateData(sale, { formatDate })),
        encodeEscPos(sale, { columns, formatDate }),
      ]) {
        const lines = strip(bytes);
        const start = lines.indexOf('Espresso');
        const amount = 'EUR 19.04';
        expect(lines.slice(start, start + 3 + skuLines.length)).toEqual([
          'Espresso', '  Size: Large', ...skuLines, '  2 x EUR 9.52'.padEnd(columns - amount.length) + amount,
        ]);
      }
    }
  });

  it("T5: both ESC/POS paths print the customer's tax IDs after the customer", () => {
    const gb = { type: 'gb_vat', value: 'GB123456789' };
    const sale = { ...receipt, header: { ...receipt.header, customer: 'Alice', customerTaxIds: [{ ...gb, label: 'VAT No.' }] } };
    for (const bytes of [encodeEscPos(sale, { columns: 48, formatDate }),
      encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES['80mm'], receiptTemplateData(sale, { formatDate }))]) {
      const lines = strip(bytes);
      const customer = lines.findIndex((line) => /^Customer\s+Alice$/.test(line));
      expect(customer).toBeGreaterThanOrEqual(0);
      expect(lines[customer + 1]).toMatch(/^VAT No\.\s+GB123456789$/);
      expect(lines.indexOf('Tea')).toBeGreaterThan(customer + 1);
    }
  });

  it('#2055: both ESC/POS paths print Till and the till name on a till receipt, and Cashier for staff', () => {
    const till = { ...receipt, header: { ...receipt.header, cashier: 'Front till', cashierKind: 'till' as const } };
    const staff = { ...receipt, header: { ...receipt.header, cashier: 'Sam' } };
    for (const [sale, row, absent] of [[till, /^Till\s+Front till$/, 'Cashier'], [staff, /^Cashier\s+Sam$/, 'Till']] as const) {
      for (const bytes of [encodeEscPos(sale, { columns: 48, formatDate }),
        encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES['80mm'], receiptTemplateData(sale, { formatDate }))]) {
        const lines = strip(bytes);
        expect(lines).toContainEqual(expect.stringMatching(row));
        expect(lines.some((line) => line.startsWith(absent))).toBe(false);
      }
    }
  });

  it('T5b: a long tax ID label shares one line with its value on 58 mm', () => {
    const customerTaxIds = [{ label: 'Codice Fiscale', value: 'RSSMRA85T10A562S' }];
    const lines = strip(encodeThermalTemplate(template, { ...data, customerTaxIds }));
    expect(lines).toContainEqual(expect.stringMatching(/^Codice Fiscale\s+RSSMRA85T10A562S$/));
  });

  it.each([['58mm', 32], ['80mm', 48]] as const)('M1 right-aligns the cp437 total on %s', (paper, columns) => {
    const lines = strip(encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], data));
    expect(lines.join('\n')).not.toContain('?');
    const total = lines.find((line) => line.startsWith('Total'));
    expect(total).toHaveLength(columns);
    expect(total).toMatch(/EUR 43\.54$/);
  });

  it('M2 prints the same total amount bytes as encodeEscPos', () => {
    const expected = seq('EUR 43.54');
    for (const bytes of [encodeThermalTemplate(template, data), encodeEscPos(receipt, { columns: 32, formatDate })]) {
      const total = find(bytes, seq('Total'));
      expect(total).toBeGreaterThan(-1);
      const line = bytes.slice(total, bytes.indexOf(LF, total));
      const amount = find(line, expected);
      expect(Array.from(line.slice(amount, amount + expected.length))).toEqual(expected);
    }
  });

  it('M3 keeps the euro byte on cp858', () => {
    const bytes = encodeThermalTemplate(template, data, { codePage: 'cp858' });
    expect(bytes).toContain(0xd5);
    expect(strip(bytes, resolveCodePage('cp858')).join('\n')).not.toMatch(/EUR|\?/);
  });

  it('W1 keeps a large euro total on one full 58mm line', () => {
    const large = receiptTemplateData({ ...receipt, totals: { ...receipt.totals, totalMinor: 1234567 } }, { formatDate });
    const lines = strip(encodeThermalTemplate(template, large));
    const totals = lines.filter((line) => line.startsWith('Total'));
    expect(totals).toHaveLength(1);
    expect(totals[0]).toHaveLength(32);
    expect(totals[0]).toMatch(/EUR 12,345\.67$/);
    expect(lines.map((line) => line.trim())).not.toContain('EUR');
  });

  it('W2 keeps a trailing currency code with its amount', () => {
    const xml = '<receipt paper-width="32"><row><col width="*">Total</col><col width="12" align="right">12.345,67 €</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['Total' + ' '.repeat(14) + '12.345,67 EUR']);
  });

  it('W3 wraps fixed columns when there is no room to widen', () => {
    const xml = '<receipt paper-width="10"><row><col width="5">abcdefgh</col><col width="5">x</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['abcde' + ' '.repeat(5), 'fgh  x    ']);
  });

  it('W4 lets the star column keep its own text', () => {
    const xml = '<receipt paper-width="14"><row><col width="*">ab</col><col width="10" align="right">abcdefghijklmn</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['  abcdefghijkl', 'ab' + ' '.repeat(10) + 'mn']);
  });

  it('W5 borrows from the last star column first', () => {
    const xml = '<receipt paper-width="10"><row><col width="*">A</col><col width="*">B</col><col width="2">123</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['A   B  123']);
  });

  it('W6 keeps the full name on the last line while a long SKU wraps', () => {
    const xml = '<receipt paper-width="32"><row><col width="*">Flat white large oat</col><col width="8">SKU-ABCDEFGHIJKLMNOPQRSTUVW</col></row></receipt>';
    expect(strip(render(xml))).toEqual([
      ' '.repeat(20) + 'SKU-ABCDEFGH',
      ' '.repeat(20) + 'IJKLMNOPQRST',
      'Flat white large oatUVW' + ' '.repeat(9),
    ]);
  });

  it('W7 lends nothing from an overflowing star column', () => {
    const xml = '<receipt paper-width="10"><row><col width="*">ABCDEFG</col><col width="4">123456</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['ABCDEF1234', 'G     56  ']);
  });

  it('W8 keeps the indent when a left-aligned star column lends space', () => {
    const xml = '<receipt paper-width="11"><row><col width="*" align="left">  ABCD</col><col width="4">123456</col></row></receipt>';
    expect(strip(render(xml))).toEqual(['      12345', '  ABCD6    ']);
  });

  it('C1 omits only the trailing cut when cutting is disabled', () => {
    const bytes = encodeThermalTemplate(template, data);
    expect(tail(bytes, 4)).toEqual(seq(GS, 'V', 0x42, 0));
    const uncut = encodeThermalTemplate(template, data, { cut: false });
    expect(count(uncut, seq(GS, 'V'))).toBe(0);
    expect(uncut).toEqual(bytes.slice(0, -4));
  });

  it('C2 pulses the drawer once without a cut', () => {
    const bytes = encodeThermalTemplate(template, data, { openDrawer: true, cut: false });
    expect(count(bytes, seq(ESC, 'p', 0, 0x19, 0xfa))).toBe(1);
    expect(count(bytes, seq(GS, 'V'))).toBe(0);
  });

  it('F2 centres the folded barcode text fallback', () => {
    const bytes = render('<receipt paper-width="32"><barcode type="upca">€5</barcode></receipt>');
    expect(strip(bytes)).toContain(' '.repeat(13) + 'EUR 5');
  });
});

describe('renderEscpos: images', () => {
  const bitmap = { width: 8, height: 8, data: Uint8Array.of(0x80, 0, 0, 0, 0, 0, 0, 0) };
  const images = { 'image:8:a.png': bitmap };
  const centred = '<receipt><align mode="center"><image src="a.png" width="8"/></align></receipt>';
  // commands.ts `init` and `codePage` (cp437): ESC @, ESC M 0, ESC t 0.
  const head = [ESC, 0x40, ESC, 0x4d, 0, ESC, 0x74, 0];
  // GS v 0 0, 1 byte a row, 8 rows (receipt-printer-encoder 4.0.1 lines 575-598).
  const raster = [GS, 0x76, 0x30, 0, 1, 0, 8, 0, 0x80, 0, 0, 0, 0, 0, 0, 0];

  it('G1 prints the bitmap inside ESC a center … ESC a left', () => {
    expect(Array.from(render(centred, { images }))).toEqual([...head, ESC, 0x61, 1, ...raster, ESC, 0x61, 0]);
  });

  it('G1 prints it in StarPRNT with ESC GS a and ESC X', () => {
    // star-commands.ts: init ESC @ CAN, cp437 ESC GS t 1; ESC GS a n (line 844); image() lines 1151-1212; the flush.
    const column0 = [0x80, 0, 0];
    expect(Array.from(render(centred, { images, language: 'star-prnt' }))).toEqual([
      ESC, 0x40, 0x18, ESC, GS, 0x74, 1, ESC, GS, 0x61, 1,
      ESC, 0x30, ESC, 0x58, 8, 0, ...column0, ...Array(21).fill(0), 0x0a, 0x0d, ESC, 0x7a, 0x01,
      ESC, GS, 0x61, 0, ESC, GS, 0x50, 0x30, ESC, GS, 0x50, 0x31,
    ]);
  });

  it('G1 skips an image with no bitmap, or one keyed by another width', () => {
    const without = render('<receipt><align mode="center"></align></receipt>');
    expect(render(centred)).toEqual(without);
    expect(render(centred, { images: { 'image:200:a.png': bitmap } })).toEqual(without);
    expect(render(fixture, { images })).toEqual(render(fixture));
  });

  it('G2 ends the pending line before the image', () => {
    const bytes = render('<receipt><text>Tea<image src="a.png" width="8"/></text></receipt>', { images });
    expect(find(bytes, seq('Tea', LF))).toBeGreaterThan(0);
    expect(find(bytes, seq('Tea', LF, ESC, 0x61, 0, ...raster))).toBeGreaterThan(0);
  });
});

describe('encodeThermalTemplate', () => {
  it.each([['vertical tab', '\v'], ['escape', '\u001b']])('T3: removing %s from a value leaves the printed bytes unchanged', (_, char) => {
    const template = '<receipt><text>{{name}}</text></receipt>';
    expect(encodeThermalTemplate(template, { name: `Esp${char}resso` }))
      .toEqual(encodeThermalTemplate(template, { name: 'Espresso' }));
  });

  it('E1 is Mustache, then parseXml, then renderEscpos', () => {
    expect(encodeThermalTemplate('<receipt paper-width="32"><text>{{name}}</text></receipt>', { name: 'Ada' }))
      .toEqual(renderEscpos(parseXml('<receipt paper-width="32"><text>Ada</text></receipt>')));
    expect([entryRender, entryEncode]).toEqual([renderEscpos, encodeThermalTemplate]);
  });
});

describe('THERMAL-AMOUNT-COLUMN', () => {
  const pair = (columns: number, cells: string) => `<receipt paper-width="${columns}"><row>${cells}</row></receipt>`;
  const fit = 'width="12" fit="content" align="right"';
  const wide = pair(32, `<col width="*">Total</col><col ${fit}>CZK 12,345.67</col>`);

  it('A1 keeps a wide amount together', () => {
    expect(strip(render(wide))).toEqual(['Total' + ' '.repeat(14) + 'CZK 12,345.67']);
  });

  it('A2 gives the tender label the remaining columns', () => {
    const xml = pair(32, `<col width="*">Card terminal 1234567</col><col ${fit}>EUR 99.00</col>`);
    expect(strip(render(xml))).toEqual(['Card terminal 1234567  EUR 99.00']);
  });

  it('A3 wraps the tax label with a space reserved before the amount', () => {
    const xml = pair(32, `<col width="*">Standard rate value added tax 20%</col><col ${fit}>EUR 10,000.00</col>`);
    expect(strip(render(xml))).toEqual(['Standard rate'.padEnd(32), 'value added tax'.padEnd(32), '20%'.padEnd(18) + ' EUR 10,000.00']);
  });

  it.each([['A4', fit], ['A4b', 'width="12" fit="content"']])('%s gives an empty fit cell zero columns', (_, attrs) => {
    const label = 'x'.repeat(15) + ' ' + 'y'.repeat(16);
    expect(strip(render(pair(32, `<col width="*">${label}</col><col ${attrs}></col>`)))).toEqual([label]);
  });

  it('A5 prints an oversized amount below its label', () => {
    const xml = pair(10, '<col width="*">Total</col><col width="4" fit="content" align="right">EUR 12,345.67</col>');
    expect(strip(render(xml))).toEqual(['Total     ', '       EUR', ' 12,345.67']);
  });

  it('A6 parses only the exact content fit attribute', () => {
    const [row] = parseXml('<receipt><row><col width="12" fit="content">a</col><col width="12" fit="other">b</col></row></receipt>').children;
    if (row.type !== 'row') throw new Error('Expected row');
    expect(row.children[0].fit).toBe('content');
    expect(row.children[1]).not.toHaveProperty('fit');
  });

  it('H1 sizes only fit spans by content in HTML', () => {
    expect(renderHtml(parseXml(wide))).toContain('flex: 0 0 auto; padding-left: 1ch; white-space: pre; text-align: right');
    expect(renderHtml(parseXml(pair(32, '<col width="*">a</col><col width="12" align="right">b</col>')))).toContain('flex: 0 0 12ch');
  });

  const big = (currency: string): ReceiptData => ({
    schemaVersion: '1.4.0', currency,
    software: { name: 'TallyUI', plugin_version: '', app_version: '3.12.0', app_build: '', platform: 'web' },
    header: { storeName: 'Corner Cafe', orderNumber: '1001', date: '2026-11-10T09:30:00.000Z' },
    register: { id: '', name: '' },
    fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
    lineItems: [{
      name: 'Tea', sku: 'TEA', quantity: 10, unitPriceMinor: 150000, lineTotalMinor: 1500000, displayAmountMinor: 1500000,
      displayDiscounts: [],
    }],
    fees: [], shipping: [], discounts: [], orderDiscountMinor: 0,
    totals: { taxInclusive: false, subtotalMinor: 1500000, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 1500000 },
    payments: [{ method: 'external', reference: 'pi_1234', amountMinor: 1500000 }], changeDueMinor: 0, footer: {},
  });
  const formatDate = (iso: string) => iso.slice(0, 10);
  const papers = [['58mm', 32], ['80mm', 48]] as const;
  const amounts = [['EUR', 'EUR 15,000.00'], ['CZK', 'CZK 15,000.00']] as const;
  it.each(papers.flatMap(([paper, columns]) => amounts.map(([currency, amount]) => [paper, columns, currency, amount] as const)))(
    'T1 keeps wide amounts whole on %s (%i columns, %s)', (paper, columns, currency, amount) => {
      const lines = strip(encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], receiptTemplateData(big(currency), { formatDate })));
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(columns);
      expect(lines.filter((line) => line.endsWith(' ' + amount))).toHaveLength(4);
      expect(lines.find((line) => line.startsWith('Total'))).toBe('Total' + ' '.repeat(columns - 5 - amount.length) + amount);
      expect(lines.join('\n')).not.toMatch(/\d(EUR|CZK)/);
      const label = columns - amount.length - 1;
      const tender = lines.findIndex((line) => line.startsWith('Card terminal'));
      if ('Card terminal pi_1234'.length <= label) {
        expect(lines[tender]).toBe('Card terminal pi_1234'.padEnd(label) + ' ' + amount);
      } else {
        expect(lines[tender]).toBe('Card terminal'.padEnd(columns));
        expect(lines[tender + 1]).toBe('pi_1234'.padEnd(label) + ' ' + amount);
      }
    },
  );

  const polishLocale = () => {
    const Real = Intl.NumberFormat;
    vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      return new Real(locales ?? 'pl-PL', options);
    } as unknown as typeof Intl.NumberFormat);
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([['58mm', 32, 'cp437'], ['80mm', 48, 'cp858']] as const)('T2 prints the Polish ISO amount on %s (%i columns, %s)', (paper, columns, page) => {
    polishLocale();
    const data = receiptTemplateData(big('PLN'), { formatDate, escposCodePage: page });
    const lines = strip(encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES[paper], data, { codePage: page }), resolveCodePage(page));
    const code = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', currencyDisplay: 'code' }).format(15000).replace(/[\u00A0\u202F]/g, ' ');
    expect(data.total.replace(/[\u00A0\u202F]/g, ' ')).toBe(code);
    expect(lines.join('\n')).not.toContain('?');
    expect(lines.find((line) => line.startsWith('Total'))).toBe('Total' + ' '.repeat(columns - 5 - code.length) + code);
  });

  it('T3 keeps the default symbol and respects a host formatter', () => {
    polishLocale();
    expect(receiptTemplateData(big('PLN'), { formatDate }).total).toMatch(/zł$/);
    expect(receiptTemplateData(big('PLN'), { formatDate, escposCodePage: 'cp437', formatMoney: () => 'HOST' }).total).toBe('HOST');
  });

  it('T4 leaves template data unchanged for a foldable currency', () => {
    expect(receiptTemplateData(big('EUR'), { formatDate, escposCodePage: 'cp437' })).toStrictEqual(receiptTemplateData(big('EUR'), { formatDate }));
  });
});
