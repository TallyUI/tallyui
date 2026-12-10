/**
 * StarPRNT and Star Line Mode builders for the `EscPosBuilder` interface, so one thermal template prints in either
 * Star language, as in WCPOS v2. The command bytes are `LanguageStarPrnt`'s in `@point-of-sale/receipt-printer-encoder`
 * 4.0.1 (`dist/receipt-printer-encoder.mjs`, read on 10 Dec 2026); the package uses that one class for both
 * 'star-prnt' and 'star-line' (line 3840). Line numbers below are that file's. `feed` and the line break in `text`
 * have no `LanguageStarPrnt` command: they are the encoder's `newline` bytes. Options, clamps and RangeErrors are
 * `escpos()`'s, from the helpers in `commands.ts`.
 */
import { resolveCodePage, type EscPosCodePage } from './code-page';
import { barcodeData, checkBitmap, codes, fit, pageBytes, qrData, type EscPosBuilder } from './commands';

const ESC = 0x1b;
const GS = 0x1d;
/** `encode()` ends a printed line with `0x0a, 0x0d` for the default `newline: '\n\r'` (lines 3786 and 6728). */
const NEWLINE = [0x0a, 0x0d];
/**
 * `flush()` (lines 1357-1370): page print mode, then line print mode, so a StarPRNT printer prints what it holds.
 * `autoFlush` is on for 'star-prnt' only (lines 3846-3865): StarPRNT printers start printing per page, Star Line
 * Mode printers per line. `commands()` (lines 6575-6597) appends it at the end of the job, unless the job's last
 * command is a cut or a pulse.
 */
const STAR_PRNT_FLUSH = [ESC, GS, 0x50, 0x30, ESC, GS, 0x50, 0x31];
/** `qrcode()` error levels (lines 969-974). */
const QR_LEVEL = { l: 0, m: 1, q: 2, h: 3 } as const;
/** `barcode()` symbology ids (lines 863 and 867). */
const SYMBOLOGY = { ean13: 0x03, code128: 0x06 } as const;

/** StarPRNT: Star Line Mode's bytes, plus the flush at the end of the job unless it ends with a cut or a pulse. */
export function starPrnt(page?: EscPosCodePage): EscPosBuilder {
  return star(page ?? resolveCodePage(), true);
}

/** Star Line Mode: `LanguageStarPrnt`'s bytes; the printer prints per line, so no flush. */
export function starLine(page?: EscPosCodePage): EscPosBuilder {
  return star(page ?? resolveCodePage(), false);
}

function star(page: EscPosCodePage, autoFlush: boolean): EscPosBuilder {
  const out: number[] = [];
  // `commands()` flushes unless the last queued command is a cut or a pulse; style and align changes are not queued.
  let flushAtEnd = true;
  const clamp = (n: number) => Math.min(8, Math.max(1, Math.round(n))) - 1;
  const builder: EscPosBuilder = {
    // `initialize()`, line 767: ESC @ CAN. It selects no font.
    init: () => push([ESC, 0x40, 0x18], true),
    // `codepage()`, line 1349: ESC GS t n, with the page's Star table number.
    codePage: () => {
      if (page.starId === undefined) throw new RangeError('star: the code page has no Star table number');
      return push([ESC, GS, 0x74, page.starId]);
    },
    // `align()`, line 844: ESC GS a n.
    align: (mode) => push([ESC, GS, 0x61, mode === 'left' ? 0 : mode === 'center' ? 1 : 2]),
    // `bold()`, lines 1275-1285: ESC E on, ESC F off.
    bold: (on) => push([ESC, on ? 0x45 : 0x46]),
    // `size()`, line 1338: ESC i (height - 1) (width - 1).
    size: (width, height) => push([ESC, 0x69, clamp(height), clamp(width)]),
    text: (value) => push(pageBytes(value, page).flatMap((byte) => byte === 0x0a ? NEWLINE : [byte]), true),
    // The encoder's `newline(n)` (line 4050): n empty lines, each ended as above.
    feed: (lines) => push(Array.from({ length: Math.min(255, Math.max(0, lines)) }, () => NEWLINE).flat(), true),
    // `cut()`, lines 1224-1238: ESC d 0 full, ESC d 1 partial.
    cut: (type = 'partial') => push([ESC, 0x64, type === 'full' ? 0 : 1], false),
    // The encoder's `pulse(device)` (line 6461) with its default 200 ms on and off: `Math.round(200 / 10)` (line 1252),
    // then ESC BEL on off, and 0x07 for device 0 (pin 2) or 0x1a for device 1 (pin 5) (line 1265).
    pulse: (connector = 'pin2') => push([ESC, 0x07, 20, 20, connector === 'pin5' ? 0x1a : 0x07], false),
    // `underline()`, line 1300: ESC - n.
    underline: (on) => push([ESC, 0x2d, on ? 1 : 0]),
    // `invert()`, lines 1318-1328: ESC 4 on, ESC 5 off.
    invert: (on) => push([ESC, on ? 0x34 : 0x35]),
    // `barcode()`, lines 856-918: ESC b symbology, HRI (1 none, 2 below; Star has no text above), width, height,
    // the data, RS. Code128 drops its `{A`/`{B`/`{C` code set (line 889); the printer chooses.
    barcode: (value, symbology, { height = 60, width = 2, hri = 'none' } = {}) => {
      const data = barcodeData(value, symbology);
      return push([ESC, 0x62, SYMBOLOGY[symbology], hri === 'none' ? 1 : 2, fit(width, 3), fit(height, 255),
        ...codes(symbology === 'code128' ? data.slice(2) : data), 0x1e], true);
    },
    // `qrcode()`, lines 925-1018: model, size, error level, the data with a two-byte length, then print.
    qrcode: (value, { model = 2, size = 6, errorLevel = 'm' } = {}) => {
      const data = qrData(value);
      return push([
        ESC, GS, 0x79, 0x53, 0x30, model === 1 ? 1 : 2,
        ESC, GS, 0x79, 0x53, 0x32, fit(size, 8),
        ESC, GS, 0x79, 0x53, 0x31, QR_LEVEL[errorLevel],
        ESC, GS, 0x79, 0x44, 0x31, 0x00, data.length & 0xff, (data.length >> 8) & 0xff, ...data,
        ESC, GS, 0x79, 0x50,
      ], true);
    },
    // `image()`, lines 1151-1212: line spacing none (ESC 0, line 818), then per 24-row band ESC X with the width in
    // dots and three bytes per column (rows +0..7, +8..15, +16..23, top pixel in the MSB; rows past the end white),
    // ended by the newline; then the default line spacing (ESC z 1, line 808).
    image: (bitmap) => {
      checkBitmap(bitmap);
      const { width, height, data } = bitmap;
      const black = (x: number, y: number) => y < height && (data[y * (width >> 3) + (x >> 3)] >> (7 - (x & 7))) & 1;
      const bytes = [ESC, 0x30];
      for (let y = 0; y < height; y += 24) {
        bytes.push(ESC, 0x58, width & 0xff, (width >> 8) & 0xff);
        for (let x = 0; x < width; x++) {
          for (let row = 0; row < 24; row += 8) {
            let byte = 0;
            for (let bit = 0; bit < 8; bit++) byte |= (black(x, y + row + bit) ? 1 : 0) << (7 - bit);
            bytes.push(byte);
          }
        }
        bytes.push(...NEWLINE);
      }
      return push([...bytes, ESC, 0x7a, 0x01], true);
    },
    bytes: () => Uint8Array.from(autoFlush && flushAtEnd ? [...out, ...STAR_PRNT_FLUSH] : out),
  };
  /** `flush` true after a printed command, false after a cut or pulse; a state change leaves it as it is. */
  function push(bytes: number[], flush?: boolean): EscPosBuilder {
    for (const byte of bytes) out.push(byte);
    if (flush !== undefined && bytes.length) flushAtEnd = flush;
    return builder;
  }
  return builder;
}
