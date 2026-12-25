import type { ReceiptData } from '../../receipt/types';
import { DEFAULT_RECEIPT_TEMPLATES, type ReceiptPaper } from '../../receipt-template/default-templates';
import { renderReceiptHtml, type RenderReceiptOptions } from '../../receipt-template/render-receipt';
import type { DrawerConnector } from '../../receipt-template/types';
import { printerCommands, type PrinterLanguage } from './commands';
import { finishReceipt } from './encode';
import { maxImageDots, rasterizeImage, type RgbaPixels } from './raster';

export function receiptImageHtml(
  receipt: ReceiptData,
  options: Omit<RenderReceiptOptions, 'template'> & { paper: ReceiptPaper },
): string {
  // The printer's own feed, drawer pulse and cut follow the picture.
  const ending = /(?:<(feed|cut|drawer)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*(?:\/>|>\s*<\/\1>)\s*)+(?=<\/receipt>\s*$)/;
  const template = DEFAULT_RECEIPT_TEMPLATES[options.paper].replace(ending, '');
  return renderReceiptHtml(receipt, { ...options, template });
}

export interface EncodeReceiptImageOptions {
  /** Picks the width in dots via maxImageDots(columns). */
  columns: number;
  cut?: boolean;
  openDrawer?: boolean;
  drawerConnector?: DrawerConnector;
  language?: PrinterLanguage;
}

/** Undefined when there are no pixels, or no dot would print black. */
export function encodeReceiptImage(pixels: RgbaPixels, options: EncodeReceiptImageOptions): Uint8Array | undefined {
  const width = maxImageDots(options.columns);
  const bitmap = rasterizeImage(pixels, { width, maxDots: width });
  if (!bitmap || !bitmap.data.some(Boolean)) return undefined;
  return finishReceipt(printerCommands(options.language).init().image(bitmap), options);
}

/** Draws the receipt's HTML at `widthDots` pixels wide. */
export type DrawReceipt = (html: string, options: { widthDots: number; paper: ReceiptPaper }) => Promise<RgbaPixels>;
