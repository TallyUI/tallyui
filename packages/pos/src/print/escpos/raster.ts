/**
 * Raster images for thermal printers, after WCPOS v2 (monorepo main 5b7f6d9db): `thermal-raster.native.ts` sizes and
 * resamples (nearest-neighbour, alpha over white), and `canvas-dither` 1.0.1 `atkinson` dithers, as v2's receipt
 * renderer asks of `@point-of-sale/receipt-printer-encoder`. Decoding is the host's job; this file takes RGBA pixels.
 */

/** Decoded pixels: RGBA, 4 bytes per pixel, row-major. A canvas `ImageData` fits. */
export interface RgbaPixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
/** 1-bit rows ready for a printer: `width` is a multiple of 8; each row is width/8 bytes, leftmost pixel in the MSB; 1 = black. */
export interface ThermalBitmap { width: number; height: number; data: Uint8Array }

/** v2 `MAX_DOTS_58MM` and `MAX_DOTS_80MM`: 48 and 72 mm printable at 8 dots/mm. */
export const THERMAL_IMAGE_DOTS = { narrow: 384, wide: 576 } as const;
/** v2 `NARROW_PAPER_MAX_COLUMNS`: up to 32 characters a line is 58 mm paper. */
const NARROW_COLUMNS = 32;
/** canvas-dither `atkinson`: a luminance below this prints black. */
const MIDPOINT = 129;

/** v2 `maxDotsForColumns`: the widest image, in dots, for a line of `columns` characters. */
export function maxImageDots(columns: number): number {
  return columns <= NARROW_COLUMNS ? THERMAL_IMAGE_DOTS.narrow : THERMAL_IMAGE_DOTS.wide;
}

/** v2 `thermalImageAssetKey`: the key of an `<image>`'s bitmap in `renderEscpos`'s `images`. */
export function thermalImageKey(src: string, width: number): string {
  return `image:${width}:${src}`;
}

/** The image at `width` dots (default its own, at most `maxDots`), dithered to 1 bit; undefined when it has no pixels, or fewer data bytes than width × height × 4. */
export function rasterizeImage(pixels: RgbaPixels, options: { width?: number; maxDots: number }): ThermalBitmap | undefined {
  const { width: naturalWidth, height: naturalHeight, data } = pixels;
  if (!naturalWidth || !naturalHeight) return undefined;
  if (data.length < naturalWidth * naturalHeight * 4) return undefined;
  // v2 thermal-raster.native.ts sizing, then thermal-raster-shared.ts `normalizeThermalImageSize`.
  let w = Math.min(options.width || naturalWidth, options.maxDots);
  let h = (naturalHeight * w) / naturalWidth;
  if (w > options.maxDots) [w, h] = [options.maxDots, (h * options.maxDots) / w];
  w = Math.max(8, Math.floor(w));
  h = Math.max(8, Math.floor(h));
  const width = Math.max(8, w - (w % 8));
  const height = h + ((8 - (h % 8)) % 8);
  // Nearest-neighbour resample with alpha over white, held as luminance clamped to 0..255.
  const lum = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(naturalHeight - 1, Math.floor((y * naturalHeight) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(naturalWidth - 1, Math.floor((x * naturalWidth) / width));
      const i = (sy * naturalWidth + sx) * 4;
      const a = data[i + 3] / 255;
      const over = (c: number) => c * a + 255 * (1 - a);
      lum[y * width + x] = 0.299 * over(data[i]) + 0.587 * over(data[i + 1]) + 0.114 * over(data[i + 2]);
    }
  }
  // Atkinson: 6/8 of the error goes to six neighbours. Error that falls outside the image is dropped (canvas-dither
  // wraps it into the next row of its linear buffer).
  const bitmap = new Uint8Array((width / 8) * height);
  const spread: [number, number][] = [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const old = lum[y * width + x];
      const value = old < MIDPOINT ? 0 : 255;
      const error = Math.floor((old - value) / 8);
      for (const [dx, dy] of spread) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx >= 0 && nx < width && ny < height) lum[ny * width + nx] += error;
      }
      if (value === 0) bitmap[y * (width / 8) + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { width, height, data: bitmap };
}
