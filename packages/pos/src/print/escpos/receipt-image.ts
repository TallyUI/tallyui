import type { ReceiptPaper } from '../../receipt-template/default-templates';
import type { DrawerConnector } from '../../receipt-template/types';
import { printerCommands, type PrinterLanguage } from './commands';
import { finishReceipt } from './encode';
import { maxImageDots, rasterizeImage, type RgbaPixels } from './raster';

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
