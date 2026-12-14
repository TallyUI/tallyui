// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_RECEIPT_TEMPLATES } from '../../receipt-template/default-templates';
import { receiptTemplateData } from '../../receipt-template/template-data';
import type { ReceiptData } from '../../receipt/types';
import {
  encodeEscPos, encodeThermalTemplate, escpos, ESCPOS_CODE_PAGES, printerCommands, starLine, starPrnt, type EscPosBuilder,
} from '../index';
import {
  printerCommands as entryCommands, starLine as entryLine, starPrnt as entryPrnt, type PrinterLanguage,
} from '../../index';

const ESC = 0x1b;
const GS = 0x1d;
const { cp437, cp858 } = ESCPOS_CODE_PAGES;
/** receipt-printer-encoder 4.0.1 `LanguageStarPrnt.flush()`, lines 1357-1370. */
const FLUSH = [ESC, GS, 0x50, 0x30, ESC, GS, 0x50, 0x31];
const STAR = ['star-prnt', 'star-line'] as const;
const list = (builder: EscPosBuilder) => Array.from(builder.bytes());
const ascii = (value: string) => Array.from(value, (char) => char.charCodeAt(0));
/** A hex dump, one line per LF (a CR right after the LF stays on its line). */
const hexLines = (bytes: Uint8Array) => {
  const lines: string[][] = [[]];
  bytes.forEach((byte, i) => {
    lines[lines.length - 1]!.push(byte.toString(16).padStart(2, '0'));
    if ((byte === 0x0a && bytes[i + 1] !== 0x0d) || (byte === 0x0d && bytes[i - 1] === 0x0a)) lines.push([]);
  });
  return `${lines.map((line) => line.join(' ')).join('\n')}\n`;
};

// The receipt escpos.test.ts encodes.
const receipt: ReceiptData = {
  schemaVersion: '1.4.0',
  software: { name: 'TallyUI', plugin_version: '', app_version: '3.12.0', app_build: '', platform: 'web' },
  currency: 'GBP',
  header: { storeName: 'Corner Cafe', orderNumber: '1001', date: '2026-11-10T09:30:00.000Z' },
  register: { id: '', name: '' },
  fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
  lineItems: [{
    name: 'Tea', sku: 'TEA', quantity: 2, unitPriceMinor: 150, lineTotalMinor: 300, displayAmountMinor: 300,
    displayDiscounts: [],
  }],
  fees: [], shipping: [], discounts: [], orderDiscountMinor: 0,
  totals: { taxInclusive: false, subtotalMinor: 300, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 300 },
  payments: [{ method: 'cash', amountMinor: 500 }],
  changeDueMinor: 200,
  footer: {},
};
const format = {
  formatMoney: (minor: number) => `£${(minor / 100).toFixed(2)}`,
  formatDate: (iso: string) => iso.slice(0, 16).replace('T', ' '),
};
// The sale render-escpos.test.ts prints with the 80 mm template ("money and cut").
const sale: ReceiptData = {
  ...receipt, currency: 'EUR',
  lineItems: [{ ...receipt.lineItems[0]!, unitPriceMinor: 952, lineTotalMinor: 1904, displayAmountMinor: 1904 }],
  shipping: [{ name: 'Delivery', amountMinor: 2450 }],
  totals: { taxInclusive: false, subtotalMinor: 1904, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 4354 },
  payments: [{ method: 'cash', amountMinor: 4354 }], changeDueMinor: 0,
};
const saleData = receiptTemplateData(sale, { formatDate: (iso: string) => iso.slice(0, 10) });

describe('Star builders', () => {
  // Every row cites receipt-printer-encoder 4.0.1 `dist/receipt-printer-encoder.mjs`.
  it.each<[string, () => EscPosBuilder, number[]]>([
    ['init', () => starLine().init(), [ESC, 0x40, 0x18]], // initialize(), line 767
    // codepage(), line 1349; table numbers from codepageMappings['star-prnt'].star, line 3501
    ['codePage cp437 (the default)', () => starLine().codePage(), [ESC, GS, 0x74, 1]],
    ['codePage cp858', () => starLine(cp858).codePage(), [ESC, GS, 0x74, 4]],
    ['codePage cp866', () => starLine(ESCPOS_CODE_PAGES.cp866).codePage(), [ESC, GS, 0x74, 10]],
    ['codePage cp737', () => starLine(ESCPOS_CODE_PAGES.cp737).codePage(), [ESC, GS, 0x74, 15]],
    ['align left', () => starLine().align('left'), [ESC, GS, 0x61, 0]], // align(), line 844
    ['align center', () => starLine().align('center'), [ESC, GS, 0x61, 1]],
    ['align right', () => starLine().align('right'), [ESC, GS, 0x61, 2]],
    ['bold on', () => starLine().bold(true), [ESC, 0x45]], // bold(), lines 1275-1285
    ['bold off', () => starLine().bold(false), [ESC, 0x46]],
    ['underline on', () => starLine().underline(true), [ESC, 0x2d, 1]], // underline(), line 1300
    ['underline off', () => starLine().underline(false), [ESC, 0x2d, 0]],
    ['invert on', () => starLine().invert(true), [ESC, 0x34]], // invert(), lines 1318-1328
    ['invert off', () => starLine().invert(false), [ESC, 0x35]],
    ['size(2, 3)', () => starLine().size(2, 3), [ESC, 0x69, 2, 1]], // size(), line 1338: height - 1, width - 1
    ['feed(2)', () => starLine().feed(2), [0x0a, 0x0d, 0x0a, 0x0d]], // newline(), line 4050; encode(), line 6728
    ['text line break', () => starLine().text('a\n'), [0x61, 0x0a, 0x0d]], // text() then newline, line 6728
    ['cut full', () => starLine().cut('full'), [ESC, 0x64, 0]], // cut(), lines 1224-1238
    ['cut partial', () => starLine().cut('partial'), [ESC, 0x64, 1]],
    // the encoder's pulse(device), line 6461, at its 200 ms default (line 1252); LanguageStarPrnt.pulse(), line 1265
    ['pulse pin2', () => starLine().pulse('pin2'), [ESC, 0x07, 20, 20, 0x07]],
    ['pulse pin5', () => starLine().pulse('pin5'), [ESC, 0x07, 20, 20, 0x1a]],
  ])('B1 %s', (_, build, expected) => {
    expect(list(build())).toEqual(expected);
  });

  it('B1 refuses a code page with no Star table number', () => {
    expect(() => starPrnt({ id: 0, high: cp437.high }).codePage()).toThrow(RangeError);
  });

  it('B2 barcodes and QR codes', () => {
    // barcode(), lines 856-918: ESC b symbology (line 867: code128 6), HRI 2 below, width, height, data, RS
    expect(list(starLine().barcode('12345678', 'code128', { height: 80, width: 3, hri: 'below' })))
      .toEqual([ESC, 0x62, 0x06, 2, 3, 80, ...ascii('12345678'), 0x1e]);
    // line 889: a code set selection is dropped
    expect(list(starLine().barcode('{C1234', 'code128'))).toEqual([ESC, 0x62, 0x06, 1, 2, 60, ...ascii('1234'), 0x1e]);
    // line 863: ean13 3; the check digit is computed, as escpos() does
    expect(list(starLine().barcode('400638133393', 'ean13')))
      .toEqual([ESC, 0x62, 0x03, 1, 2, 60, ...ascii('4006381333931'), 0x1e]);
    // qrcode(), lines 925-1018: model (941), size (963), error level (982), data (1000), print (1013)
    expect(list(starLine().qrcode('https://x.test', { size: 4, errorLevel: 'q' }))).toEqual([
      ESC, GS, 0x79, 0x53, 0x30, 2,
      ESC, GS, 0x79, 0x53, 0x32, 4,
      ESC, GS, 0x79, 0x53, 0x31, 2,
      ESC, GS, 0x79, 0x44, 0x31, 0, 14, 0, ...ascii('https://x.test'),
      ESC, GS, 0x79, 0x50,
    ]);
  });

  const refuses = (call: (builder: EscPosBuilder) => unknown) => {
    const builder = starPrnt().init();
    expect(() => call(builder)).toThrow(RangeError);
    expect(builder.bytes()).toEqual(starPrnt().init().bytes());
  };
  it.each(['4006381333932', '12345', '40063813339a', '40063813339311'])('B3 ean13 refuses %s', (value) => {
    refuses((builder) => builder.barcode(value, 'ean13'));
  });
  it.each(['', 'é', '{X12', 'a{b', 'A'.repeat(254)])('B3 code128 refuses %s', (value) => {
    refuses((builder) => builder.barcode(value, 'code128'));
  });
  it.each(['', '€', '1'.repeat(7090)])('B3 qrcode refuses %s', (value) => {
    refuses((builder) => builder.qrcode(value));
  });

  it('B4 StarPRNT ends the job with the flush unless its last command is a cut or a pulse; Star Line Mode never', () => {
    const chains: [(builder: EscPosBuilder) => EscPosBuilder, boolean][] = [
      [(builder) => builder, true],
      [(builder) => builder.init().codePage().text('Tea\n'), true],
      [(builder) => builder.init().text('Tea\n').feed(3).cut(), false],
      [(builder) => builder.init().text('Tea\n').pulse('pin5'), false],
      // Style and align changes are not queued in the package, so they do not bring the flush back.
      [(builder) => builder.init().text('Tea\n').cut().bold(false).align('left'), false],
      [(builder) => builder.init().cut().text('x').qrcode('x'), true],
    ];
    for (const [chain, flushed] of chains) {
      const line = list(chain(starLine()));
      expect(list(chain(starPrnt()))).toEqual(flushed ? [...line, ...FLUSH] : line);
      expect(line.slice(-FLUSH.length)).not.toEqual(FLUSH);
    }
  });

  it('B5 text folds and maps to the page as escpos() does', () => {
    expect(list(starLine(cp858).text('Grüße €'))).toEqual(list(escpos(cp858).text('Grüße €')));
    expect(list(starLine(cp858).text('Grüße €')).at(-1)).toBe(0xd5);
  });

  // `image()`, lines 1151-1212: ESC 0 (lineSpacing 'none', line 818); per 24-row band ESC X nL nH (n = width in dots),
  // three bytes per column for rows +0..7, +8..15, +16..23 with the top pixel in the MSB, then 0A 0D; then ESC z 1
  // (lineSpacing 'default', line 808). Rows past the bitmap read as white (`undefined` → 0, line 1154).
  const band = (columns: number[][]) => [ESC, 0x58, 8, 0, ...columns.flat(), 0x0a, 0x0d];
  const blank = (n: number) => Array.from({ length: n }, () => [0, 0, 0]);
  it('B6 image: ESC 0, one ESC X band column-major with the top pixel in the MSB, ESC z 1; the same in both languages', () => {
    const image = { width: 8, height: 1, data: Uint8Array.of(0x80) };
    const expected = [ESC, 0x30, ...band([[0x80, 0, 0], ...blank(7)]), ESC, 0x7a, 0x01];
    expect(list(starLine().image(image))).toEqual(expected);
    expect(list(starPrnt().image(image))).toEqual([...expected, ...FLUSH]);
  });

  it('B7 image: 25 rows are two bands, row 24 in the second band\'s first column byte, MSB', () => {
    const data = new Uint8Array(25);
    data[24] = 0x80;
    expect(list(starLine().image({ width: 8, height: 25, data })))
      .toEqual([ESC, 0x30, ...band(blank(8)), ...band([[0x80, 0, 0], ...blank(7)]), ESC, 0x7a, 0x01]);
  });

  it('B8 an image is printed content for the StarPRNT flush', () => {
    const image = { width: 8, height: 8, data: new Uint8Array(8) };
    expect(list(starPrnt().cut().image(image)).slice(-FLUSH.length)).toEqual(FLUSH);
    expect(list(starLine().cut().image(image)).slice(-3)).toEqual([ESC, 0x7a, 0x01]);
    expect(list(starPrnt().image(image).cut()).slice(-3)).toEqual([ESC, 0x64, 1]);
  });

  it('B9 image at 576 dots: ESC X 40 02, pixel x = 9 in column 9\'s first byte, MSB', () => {
    // Row 0, x = 9: byte 9 >> 3 = 1, bit 9 & 7 = 1 from the MSB, so 0x40. 576 = 0x0240, little-endian 40 02.
    const data = new Uint8Array(72);
    data[1] = 0x40;
    const columns = Array.from({ length: 576 }, (_, x) => (x === 9 ? [0x80, 0, 0] : [0, 0, 0]));
    const out = list(starLine().image({ width: 576, height: 1, data }));
    expect(out.slice(0, 6)).toEqual([ESC, 0x30, ESC, 0x58, 0x40, 0x02]);
    expect(out.slice(6, 6 + 576 * 3)).toEqual(columns.flat());
    expect(out.slice(6 + 9 * 3, 6 + 9 * 3 + 3)).toEqual([0x80, 0, 0]);
    expect(out.slice(6 + 576 * 3)).toEqual([0x0a, 0x0d, ESC, 0x7a, 0x01]);
    expect(out.length).toBe(6 + 576 * 3 + 5);
  });

  // checkBitmap: a bad bitmap throws before any byte, so the printer never reads the next commands as image data.
  it.each([
    ['width 10', { width: 10, height: 2, data: new Uint8Array(4) }],
    ['width 0', { width: 0, height: 2, data: new Uint8Array(4) }],
    ['data one byte short', { width: 16, height: 2, data: new Uint8Array(3) }],
  ])('B10 image refuses %s and writes nothing, in both languages', (_, bitmap) => {
    for (const builder of [starPrnt, starLine]) {
      const b = builder().init();
      expect(() => b.image(bitmap)).toThrow(RangeError);
      expect(b.bytes()).toEqual(builder().init().bytes());
    }
  });
});

describe('printerCommands', () => {
  it('P1 picks the builder for the language', () => {
    const chain = (builder: EscPosBuilder) => list(builder.init().codePage().align('center').bold(true).text('Tea\n'));
    expect(chain(printerCommands())).toEqual(chain(escpos()));
    expect(chain(printerCommands('esc-pos'))).toEqual(chain(escpos()));
    expect(chain(printerCommands('star-prnt'))).toEqual(chain(starPrnt()));
    expect(chain(printerCommands('star-line', cp858))).toEqual(chain(starLine(cp858)));
    expect(new Set([escpos(), starPrnt(), starLine()].map((builder) => chain(builder).join())).size).toBe(3);
    expect([entryCommands, entryPrnt, entryLine]).toEqual([printerCommands, starPrnt, starLine]);
  });

  it.each(STAR)('G1 encodeEscPos in %s', async (language: PrinterLanguage) => {
    for (const [name, extra] of [['receipt', {}], ['receipt-no-cut', { cut: false }]] as const) {
      await expect(hexLines(encodeEscPos(receipt, { columns: 48, ...format, ...extra, language })))
        .toMatchFileSnapshot(`./__snapshots__/${language}-${name}.hex`);
    }
  });

  it.each(STAR)('G2 encodeThermalTemplate, 80 mm, in %s', async (language) => {
    await expect(hexLines(encodeThermalTemplate(DEFAULT_RECEIPT_TEMPLATES['80mm'], saleData, { language })))
      .toMatchFileSnapshot(`./__snapshots__/${language}-thermal-80mm.hex`);
  });

  it('E1 ESC/POS bytes are the same with language absent or esc-pos', () => {
    const absent = encodeEscPos(receipt, { columns: 48, ...format });
    expect(encodeEscPos(receipt, { columns: 48, ...format, language: 'esc-pos' })).toEqual(absent);
    // escpos.test.ts "lays out a small receipt at 48 columns" pins every byte of `absent` from before the change.
    expect(Array.from(absent.slice(0, 8))).toEqual([ESC, 0x40, ESC, 0x4d, 0, ESC, 0x74, 0]);
    expect(Array.from(absent.slice(-4))).toEqual([GS, 0x56, 0x42, 0]);
    const template = DEFAULT_RECEIPT_TEMPLATES['80mm'];
    expect(encodeThermalTemplate(template, saleData, { language: 'esc-pos' }))
      .toEqual(encodeThermalTemplate(template, saleData));
  });
});
