// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { maxImageDots, rasterizeImage, THERMAL_IMAGE_DOTS, thermalImageKey, type RgbaPixels } from './raster';

/** A `width`×`height` image of one RGBA colour. */
const solid = (width: number, height: number, rgba: [number, number, number, number]): RgbaPixels => ({
  width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => rgba[i % 4]),
});
const bytes = (pixels: RgbaPixels, options: { width?: number; maxDots: number } = { maxDots: 384 }) =>
  Array.from(rasterizeImage(pixels, options)?.data ?? []);

describe('rasterizeImage', () => {
  it('R1 opaque black prints every dot; transparent black is white (alpha over white)', () => {
    expect(rasterizeImage(solid(8, 8, [0, 0, 0, 255]), { maxDots: 384 })).toEqual({
      width: 8, height: 8, data: Uint8Array.from(Array(8).fill(0xff)),
    });
    expect(bytes(solid(8, 8, [0, 0, 0, 0]))).toEqual(Array(8).fill(0));
  });

  it('R2 sizes: the requested width, capped, rounded down to 8; the height scaled and rounded up to 8', () => {
    const size = (width: number, maxDots: number) => {
      const bitmap = rasterizeImage(solid(100, 50, [0, 0, 0, 255]), { width, maxDots });
      return bitmap && [bitmap.width, bitmap.height, bitmap.data.length];
    };
    // 200 × 50·200/100 = 100 rows, rounded up to 104; 200/8 = 25 bytes a row.
    expect(size(200, 384)).toEqual([200, 104, 25 * 104]);
    expect(size(1000, 576)?.[0]).toBe(576);
    expect(size(13, 384)?.[0]).toBe(8);
    expect(rasterizeImage({ width: 0, height: 10, data: new Uint8Array() }, { maxDots: 384 })).toBeUndefined();
    expect(rasterizeImage({ width: 10, height: 0, data: new Uint8Array() }, { maxDots: 384 })).toBeUndefined();
    // Fewer data bytes than width × height × 4: RGB pixels, and half the RGBA bytes. Black data, so a read past the
    // end could not pass as a white image.
    expect(rasterizeImage({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 3) }, { maxDots: 384 })).toBeUndefined();
    const half = solid(16, 16, [0, 0, 0, 255]);
    expect(rasterizeImage({ ...half, data: half.data.subarray(0, 16 * 16 * 2) }, { maxDots: 384 })).toBeUndefined();
  });

  it('R3 Atkinson: error diffusion decides the bits, not a plain threshold', () => {
    // 8×8, opaque. Row 0 greys (R = G = B, so luminance = the value): 200, 133, 100, 120, then white. Rows 1-7 white.
    const grey = [200, 133, 100, 120, 255, 255, 255, 255];
    const data = Uint8ClampedArray.from({ length: 8 * 8 * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : i < 32 ? grey[Math.floor(i / 4)] : 255);
    // By hand (black if < 129; error floor((lum - value) / 8) to (x+1,y) (x+2,y) (x-1,y+1) (x,y+1) (x+1,y+1) (x,y+2)):
    // (0,0) 200 → white, error floor(-55/8) = -7: (1,0) 133 → 126, (2,0) 100 → 93; row 1 and 2 cells 255 → 248.
    // (1,0) 126 → black, error floor(126/8) = 15: (2,0) 93 → 108, (3,0) 120 → 135; row 1 and 2 cells back to 255.
    // (2,0) 108 → black, error floor(108/8) = 13: (3,0) 135 → 148; the rest clamp at 255.
    // (3,0) 148 → white, error floor(-107/8) = -14: its neighbours drop to 241, still white; every later error is
    // between -1 and -4, so nothing else reaches 128.
    // Row 0 is white, black, black, white, then white: 0b0110_0000. A plain threshold at 128 (or 129) gives
    // white, white, black, black: 0x30.
    expect(bytes({ width: 8, height: 8, data })).toEqual([0x60, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('R4 dot caps and image keys follow v2', () => {
    expect([maxImageDots(32), maxImageDots(33), maxImageDots(48)]).toEqual([384, 576, 576]);
    expect(THERMAL_IMAGE_DOTS).toEqual({ narrow: 384, wide: 576 });
    expect(thermalImageKey('a.png', 200)).toBe('image:200:a.png');
  });
});
