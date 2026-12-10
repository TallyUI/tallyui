// After WCPOS v2 `printer/src/encoder/thermal-print.ts` `prepareThermalPrintAssets`: every `<image>` is loaded and
// rasterised before the (synchronous) encode, in parallel, and one that fails or takes too long is skipped silently.
import { parseXml } from '../../receipt-template/parse-xml';
import { renderReceiptTemplate } from '../../receipt-template/render-template';
import type { ImageNode, ReceiptNode, ThermalNode } from '../../receipt-template/types';
import { maxImageDots, rasterizeImage, thermalImageKey, type RgbaPixels, type ThermalBitmap } from './raster';

export interface PrepareThermalImagesOptions {
  /** Loads and decodes one image; undefined or a rejection skips it. */
  load: (src: string) => Promise<RgbaPixels | undefined>;
  /** Characters per line, for the dot cap. Default: the template's paperWidth. */
  columns?: number;
  /** Per image. Default 10_000, v2's. */
  timeoutMs?: number;
}

/** v2 `loadHtmlImage` and the native `fetch` abort: 10 s per image. */
const TIMEOUT_MS = 10_000;

/** The bitmaps for `renderEscpos`'s `images`: every `<image>` in the template, keyed by `thermalImageKey`. */
export async function prepareThermalImages(
  ast: ReceiptNode, options: PrepareThermalImagesOptions,
): Promise<Record<string, ThermalBitmap>> {
  const maxDots = maxImageDots(options.columns ?? ast.paperWidth);
  const images = new Map<string, ImageNode>();
  const collect = (nodes: ThermalNode[]): void => nodes.forEach((node) => {
    if (node.type === 'image' && node.src) images.set(thermalImageKey(node.src, node.width), node);
    else if ('children' in node) collect(node.children);
  });
  collect(ast.children);
  const entries = await Promise.all(Array.from(images, async ([key, node]) => {
    try {
      const pixels = await withTimeout(options.load(node.src), options.timeoutMs ?? TIMEOUT_MS);
      const bitmap = pixels && rasterizeImage(pixels, { width: node.width, maxDots });
      return bitmap ? [[key, bitmap] as const] : [];
    } catch {
      return [];
    }
  }));
  return Object.fromEntries(entries.flat());
}

/** `prepareThermalImages` for a template, through the pipeline `encodeThermalTemplate` uses. */
export function thermalTemplateImages(
  template: string, data: object, options: PrepareThermalImagesOptions,
): Promise<Record<string, ThermalBitmap>> {
  return prepareThermalImages(parseXml(renderReceiptTemplate(template, data)), options);
}

/** Rejects after `ms`; the timer is cleared when the load settles first. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
