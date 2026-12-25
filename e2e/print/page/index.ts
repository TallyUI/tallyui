import { createBrowserReceiptDrawer } from '../../../packages/pos/src/print/browser-receipt-drawer';
import type { RgbaPixels } from '../../../packages/pos/src/print/escpos/raster';
import { receiptImageHtml } from '../../../packages/pos/src/print/escpos/receipt-image';
import { createEscPosTransport } from '../../../packages/pos/src/print/escpos/transport';
import type { ReceiptData } from '../../../packages/pos/src/receipt/types';

export interface Sample {
  name?: string;
  store?: string;
  paper?: '58mm' | '80mm';
  lines?: number;
  awaiting?: boolean;
  logo?: string;
}

function receipt({ name = 'Tea', store = 'Cafe', lines = 1, awaiting }: Sample): ReceiptData {
  return {
    schemaVersion: '1.4.0',
    software: { name: 'TallyUI', plugin_version: '', app_version: '', app_build: '', platform: 'web' },
    currency: 'GBP',
    header: { storeName: store, orderNumber: '1000', date: '2026-11-10T09:30:00.000Z' },
    register: { id: '', name: '' },
    fiscal: { document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '' },
    lineItems: Array.from({ length: lines }, () => ({
      name, sku: '', quantity: 1, unitPriceMinor: 300, lineTotalMinor: 300, displayAmountMinor: 300, displayDiscounts: [],
    })),
    fees: [], shipping: [], discounts: [], orderDiscountMinor: 0,
    totals: { taxInclusive: false, subtotalMinor: 300, discountMinor: 0, taxLines: [], taxMinor: 0, totalMinor: 300 },
    payments: [{ method: 'cash', amountMinor: 300 }],
    changeDueMinor: 0, footer: {}, awaitingStore: awaiting ? true : undefined,
  };
}

const drawReceipt = createBrowserReceiptDrawer();
const format = { formatDate: (iso: string) => iso.slice(0, 10), formatMoney: (n: number) => `£${(n / 100).toFixed(2)}` };

function html(sample: Sample) {
  let markup = receiptImageHtml(receipt(sample), { ...format, paper: sample.paper ?? '80mm' });
  // The default template has no logo. Insert one before the store name, still in inert HTML.
  if (sample.logo) markup = markup.replace(/^<div[^>]*>/, `$&<img style="display:block;margin:auto" src="${sample.logo}">`);
  // parseXml already strips these from product names. Exercise the drawer itself with them too.
  if (sample.name?.includes('\u0007')) markup = markup.replace('Tea', 'Tea\u0007\uD800');
  return markup;
}

function draw(sample: Sample = {}) {
  const paper = sample.paper ?? '80mm';
  return drawReceipt(html(sample), { paper, widthDots: paper === '58mm' ? 384 : 576 });
}

function same(a: RgbaPixels, b: RgbaPixels) {
  return a.width === b.width && a.height === b.height && a.data.every((byte, i) => byte === b.data[i]);
}

function ink({ data, width }: RgbaPixels, x: number, y: number) {
  const i = 4 * (y * width + x);
  return data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128;
}

function hasInk(p: RgbaPixels, start: number, end: number, left = 0) {
  for (let y = start; y < end; y++) {
    for (let x = left; x < p.width; x++) if (ink(p, x, y)) return true;
  }
  return false;
}

// Measure the product, Total and rule bands on a mounted copy, scaled from CSS pixels to dots.
async function bands(sample: Sample) {
  const p = await draw(sample);
  const template = document.createElement('template');
  template.innerHTML = html(sample);
  const root = template.content.querySelector<HTMLElement>('[data-receipt-chars]')!;
  root.style.paddingInline = '0';
  document.body.append(root);
  try {
    const bounds = root.getBoundingClientRect();
    const scale = p.width / bounds.width;
    function band(element: Element) {
      const rect = element.getBoundingClientRect();
      return [Math.floor((rect.top - bounds.top) * scale), Math.ceil((rect.bottom - bounds.top) * scale)] as const;
    }
    const product = Array.from(root.querySelectorAll('div')).find(el => el.textContent === sample.name)!;
    const total = Array.from(root.querySelectorAll('span')).find(el => el.textContent === 'Total')!;
    const rules = Array.from(root.querySelectorAll('hr'), band);
    const [top, bottom] = band(product);
    const pixels = p.data.slice(4 * p.width * top, 4 * p.width * bottom);
    let edgeWhite = true;
    for (let y = 0; y < p.height; y++) {
      if (rules.some(([start, end]) => y >= start - 1 && y <= end + 1)) continue;
      if (ink(p, p.width - 1, y)) edgeWhite = false;
    }
    return {
      width: p.width, productInk: hasInk(p, top, bottom), product: pixels.join(','),
      totalInk: hasInk(p, ...band(total), p.width - 24), edgeWhite,
    };
  } finally {
    root.remove();
  }
}

async function print() {
  const writes: Uint8Array[] = [];
  const transport = createEscPosTransport({
    sink: { async write(bytes) { writes.push(bytes); } },
    profile: { id: 'p', name: 'Till', connectionType: 'usb', columns: 48, receiptAsImage: true },
    drawReceipt, format,
  });
  await transport.print({ id: 'r', kind: 'receipt', receipt: receipt({ name: 'شاي' }) });
  return writes.map(bytes => Array.from(bytes));
}

const canvas = document.createElement('canvas');
canvas.width = 64;
canvas.height = 24;
canvas.getContext('2d')!.fillRect(0, 0, 64, 24);
const receiptTest = { draw, same, ink, hasInk, bands, print, logo: canvas.toDataURL() };
declare global {
  interface Window { receiptTest: typeof receiptTest }
}
window.receiptTest = receiptTest;
