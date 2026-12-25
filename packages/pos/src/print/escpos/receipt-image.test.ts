// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { AWAITING_STORE_LINE, type ReceiptData } from '../../receipt/types';
import { renderReceiptHtml } from '../../receipt-template/render-receipt';
import { createPrintQueue } from '../print-queue';
import { PrintError, type PrintJob } from '../types';
import {
  createEscPosTransport, encodeEscPos, encodeReceiptImage, openDrawerJob, printerCommands, rasterizeImage,
  type DrawReceipt, type EscPosTransportOptions, type RgbaPixels,
} from './index';
import { receiptImageHtml } from './receipt-image';

const receipt: ReceiptData = {
  schemaVersion: '1.4.0',
  software: { name: 'TallyUI', plugin_version: '', app_version: '3.12.0', app_build: '', platform: 'web' },
  currency: 'GBP',
  header: { storeName: 'Cafe', orderNumber: '1001', date: '2026-11-10T09:30:00.000Z' },
  register: { id: '', name: '' },
  fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
  lineItems: [{
    name: 'شاي بالنعناع', sku: 'TEA', quantity: 2, unitPriceMinor: 150, lineTotalMinor: 300, displayAmountMinor: 300,
    displayDiscounts: [],
  }],
  fees: [], shipping: [], discounts: [], orderDiscountMinor: 0,
  totals: { taxInclusive: false, subtotalMinor: 300, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 300 },
  payments: [{ method: 'cash', amountMinor: 300 }],
  changeDueMinor: 0, footer: {},
};
const job: PrintJob = { id: 'a', kind: 'receipt', receipt };
const format = {
  formatMoney: (minor: number) => `£${(minor / 100).toFixed(2)}`,
  formatDate: (iso: string) => iso.slice(0, 10),
};
const profile = { id: 'p', name: 'Front counter', connectionType: 'usb', columns: 32 } as const;
const imageProfile = { ...profile, receiptAsImage: true };
const refusal = 'The receipt was not printed on Front counter: ';

function pixels(width = 384, height = 16, white = false): RgbaPixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  if (!white) {
    for (let i = 0; i < data.length / 2; i += 4) data.fill(0, i, i + 3);
  }
  return { width, height, data };
}

const drawing = pixels();
const bitmap = rasterizeImage(drawing, { width: 384, maxDots: 384 })!;
const blank = pixels(384, 16, true);
const empty = pixels(0, 0);

function setup(overrides: Partial<EscPosTransportOptions> = {}) {
  const writes: Uint8Array[] = [];
  const drawReceipt = vi.fn<DrawReceipt>().mockResolvedValue(drawing);
  const transport = createEscPosTransport({
    sink: { write: async (bytes) => { writes.push(bytes); } },
    profile: imageProfile, format, drawReceipt, ...overrides,
  });
  return { transport, drawReceipt, writes };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ['R1 setting off', { ...profile, receiptAsImage: false }],
  ['R2 setting absent', profile],
] as const)('%s prints the unchanged text receipt', async (_, settings) => {
  const { transport, drawReceipt, writes } = setup({
    profile: { ...settings, codePage: 'cp858', autoCut: false, autoOpenDrawer: true, drawerConnector: 'pin5' },
  });
  await transport.print(job);
  expect(drawReceipt).not.toHaveBeenCalled();
  expect(writes).toEqual([encodeEscPos(receipt, {
    ...format, columns: 32, codePage: 'cp858', cut: false, openDrawer: true, drawerConnector: 'pin5',
  })]);
});

it.each([
  [32, 384, '58mm'], [48, 576, '80mm'], [undefined, 576, '80mm'],
] as const)('R3 draws at the paper width for %s columns', async (columns, widthDots, paper) => {
  const { transport, drawReceipt, writes } = setup({ profile: { ...imageProfile, columns } });
  await transport.print(job);
  expect(drawReceipt).toHaveBeenCalledTimes(1);
  expect(drawReceipt).toHaveBeenCalledWith(expect.any(String), { widthDots, paper });
  expect(writes).toEqual([encodeReceiptImage(drawing, { columns: columns ?? 42 })]);
});

it.each([
  [32, '58mm', false], [32, '58mm', true], [48, '80mm', false], [48, '80mm', true],
] as const)('R4 draws the formatted Arabic receipt HTML for %i columns (%s), awaitingStore %s', async (columns, paper, awaitingStore) => {
  const { transport, drawReceipt } = setup({ profile: { ...imageProfile, columns } });
  const data: ReceiptData = awaitingStore ? { ...receipt, awaitingStore: true } : receipt;
  await transport.print({ ...job, receipt: data });
  const html = drawReceipt.mock.calls[0][0];
  expect(html).toBe(receiptImageHtml(data, { ...format, paper }));
  expect(html).toContain('شاي بالنعناع');
  if (awaitingStore) expect(html).toContain(AWAITING_STORE_LINE);
});

it.each([
  ['R5', 'esc-pos'], ['R6', 'star-line'], ['R6', 'star-prnt'],
] as const)('%s prints exactly the %s image commands and receipt ending', async (_, language) => {
  for (const settings of [
    { autoCut: true, autoOpenDrawer: true, drawerConnector: 'pin5' },
    { autoCut: false, autoOpenDrawer: false },
    {},
  ] as const) {
    const { transport, writes } = setup({ profile: { ...imageProfile, language, ...settings } });
    await transport.print(job);
    const expected = printerCommands(language).init().image(bitmap).feed(3);
    if ('autoOpenDrawer' in settings && settings.autoOpenDrawer) expected.pulse('pin5');
    if (!('autoCut' in settings) || settings.autoCut) expected.cut();
    expect(writes).toEqual([expected.bytes()]);
    if (language !== 'esc-pos') expect([...writes[0].slice(0, 3)]).toEqual([0x1b, 0x40, 0x18]);
  }
});

it.each([100, 1000])('R7 scales a %i-dot drawing to 48 bytes per row', async (width) => {
  const { transport, drawReceipt, writes } = setup();
  drawReceipt.mockResolvedValue(pixels(width));
  await transport.print(job);
  const start = printerCommands().init().bytes().length;
  expect([...writes[0].slice(start, start + 6)]).toEqual([0x1d, 0x76, 0x30, 0, 48, 0]);
});

it('R8 refuses image printing without a draw function', async () => {
  const { transport, writes } = setup({ drawReceipt: undefined });
  await expect(transport.print(job)).rejects.toMatchObject({
    name: 'PrintError', code: 'unsupported', message: refusal + 'this app cannot draw a receipt as an image.',
  });
  expect(writes).toEqual([]);
});

it.each([
  ['rejects with an Error', new Error('no canvas')],
  ['rejects with a string', 'no canvas'],
  ['throws', new Error('no canvas')],
] as const)('R9 keeps the cause when drawing %s', async (mode, cause) => {
  const { transport, drawReceipt, writes } = setup();
  if (mode === 'throws') drawReceipt.mockImplementation(() => { throw cause; });
  else drawReceipt.mockRejectedValue(cause);
  const error = await transport.print(job).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(PrintError);
  expect(error).toMatchObject({ code: 'failed', message: refusal + 'drawing it as an image failed (no canvas).' });
  expect((error as PrintError).cause).toBe(cause);
  expect(writes).toEqual([]);
});

it.each(['resolves', 'rejects'])('R10 times out at 10 seconds and ignores a drawing that %s late', async (late) => {
  vi.useFakeTimers();
  const { transport, drawReceipt, writes } = setup();
  let finish!: () => void;
  drawReceipt.mockReturnValue(new Promise<RgbaPixels>((resolve, reject) => {
    finish = () => late === 'resolves' ? resolve(drawing) : reject(new Error('late'));
  }));
  const settled = vi.fn();
  void transport.print(job).then(() => settled('printed'), settled);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toHaveBeenCalledWith(expect.objectContaining({
    name: 'PrintError', code: 'failed', message: refusal + 'drawing it as an image took longer than 10 seconds.',
  }));
  expect(writes).toEqual([]);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(writes).toEqual([]);
});

it.each(['success', 'rejection'])('R11 clears the drawing timer on %s', async (outcome) => {
  vi.useFakeTimers();
  const { transport, drawReceipt } = setup();
  if (outcome === 'rejection') {
    drawReceipt.mockRejectedValue(new Error('failed'));
    await expect(transport.print(job)).rejects.toBeInstanceOf(PrintError);
  } else {
    await transport.print(job);
  }
  expect(vi.getTimerCount()).toBe(0);
});

it.each([['0 x 0', empty], ['all white', blank]] as const)('R12 refuses a drawing that is %s', async (_, result) => {
  const { transport, drawReceipt, writes } = setup();
  drawReceipt.mockResolvedValue(result);
  await expect(transport.print(job)).rejects.toMatchObject({
    name: 'PrintError', code: 'failed', message: refusal + 'the drawn image was empty.',
  });
  expect(writes).toEqual([]);
});

it('R13 writes drawer and test bytes as given with or without a receipt', async () => {
  const { transport, drawReceipt, writes } = setup();
  const drawer = openDrawerJob(profile, 'd');
  const test: PrintJob = { id: 't', kind: 'test', bytes: Uint8Array.of(1, 2, 3) };
  for (const raw of [drawer, test]) {
    await transport.print(raw);
    await transport.print({ ...raw, receipt });
  }
  expect(drawReceipt).not.toHaveBeenCalled();
  expect(writes).toEqual([drawer.bytes, drawer.bytes, test.bytes, test.bytes]);
});

it('R14 refuses an HTML-only job as before', async () => {
  const { transport, drawReceipt, writes } = setup();
  await expect(transport.print({ id: 'b', kind: 'test', html: '<p/>' })).rejects.toMatchObject({
    name: 'PrintError', code: 'unsupported', message: 'ESC/POS prints bytes or a receipt; job b has neither',
  });
  expect(drawReceipt).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
});

it('R15 prints the next queued receipt after the first drawing fails', async () => {
  const { transport, drawReceipt, writes } = setup();
  drawReceipt.mockRejectedValueOnce(new Error('no canvas'));
  const queue = createPrintQueue({ transportFor: () => transport });
  const first = queue.print(profile.id, job);
  const second = queue.print(profile.id, { ...job, id: 'b' });
  await expect(first).rejects.toMatchObject({ code: 'failed' });
  await second;
  expect(writes).toEqual([encodeReceiptImage(drawing, { columns: 32 })]);
});

it('R16 keeps the sink failure message after drawing', async () => {
  const write = vi.fn().mockRejectedValue(new Error('USB device lost'));
  const { transport } = setup({ sink: { write } });
  await expect(transport.print(job)).rejects.toMatchObject({
    name: 'PrintError', code: 'failed', message: 'USB device lost',
  });
  expect(write).toHaveBeenCalledWith(encodeReceiptImage(drawing, { columns: 32 }));
});

it('R17 encodes only printable pixels and defaults to cut without a pulse', () => {
  const options = { columns: 32 };
  expect(encodeReceiptImage(empty, options)).toBeUndefined();
  expect(encodeReceiptImage(blank, options)).toBeUndefined();
  expect(encodeReceiptImage(drawing, options)).toEqual(printerCommands().init().image(bitmap).feed(3).cut().bytes());
});

it('R18 preserves HTML rendering without a global DOMParser', async () => {
  vi.stubGlobal('DOMParser', undefined);
  const { transport, drawReceipt } = setup();
  await transport.print(job);
  expect(drawReceipt).toHaveBeenCalledWith(receiptImageHtml(receipt, { ...format, paper: '58mm' }), {
    widthDots: 384, paper: '58mm',
  });
});

it('R18 refuses a receipt when HTML rendering throws before drawing', async () => {
  const cause = new Error('date unavailable');
  const { transport, drawReceipt, writes } = setup({ format: { formatDate: () => { throw cause; } } });
  await expect(transport.print(job)).rejects.toMatchObject({
    name: 'PrintError', code: 'failed', message: refusal + 'drawing it as an image failed (date unavailable).', cause,
  });
  expect(drawReceipt).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
});

it.each([[32, '58mm'], [48, '80mm']] as const)('R19 omits the cut mark and feed for %i columns (%s)', async (columns, paper) => {
  const { transport, drawReceipt } = setup({ profile: { ...imageProfile, columns } });
  await transport.print(job);
  const html = drawReceipt.mock.calls[0][0];
  const scissors = /\u2702|&#9986;/;
  expect(renderReceiptHtml(receipt, { ...format, paper })).toMatch(scissors);
  expect(html).not.toMatch(scissors);
  expect(html).not.toContain('1px dashed #ccc');
  expect(html).not.toMatch(/<div style="height: 4\.2em;?"><\/div>\s*<\/div>\s*$/);
});

it.each(['58mm', '80mm'] as const)('R20 preserves the receipt through Thank you on %s', (paper) => {
  const preview = renderReceiptHtml(receipt, { ...format, paper });
  const image = receiptImageHtml(receipt, { ...format, paper });
  const lastLine = 'Thank you';
  expect(preview).toContain(lastLine);
  const end = preview.lastIndexOf(lastLine) + lastLine.length;
  expect(image.slice(0, end)).toBe(preview.slice(0, end));
});
