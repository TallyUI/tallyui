// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseXml } from '../../receipt-template/parse-xml';
import {
  maxImageDots as entryMaxDots, prepareThermalImages as entryPrepare, rasterizeImage as entryRasterize,
  thermalImageKey as entryKey, thermalTemplateImages as entryTemplateImages, type PrepareThermalImagesOptions,
  type RgbaPixels, type ThermalBitmap,
} from '../../index';
import { prepareThermalImages, thermalTemplateImages } from './prepare-images';
import { maxImageDots, rasterizeImage, thermalImageKey } from './raster';
import { renderEscpos } from './render-escpos';

const black = (width: number, height: number): RgbaPixels => ({
  width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : 0)),
});

afterEach(() => { vi.useRealTimers(); });

describe('prepareThermalImages', () => {
  it('P1 loads each image once, at any depth, and keys it by src and width', async () => {
    const load = vi.fn(async () => black(16, 16));
    const ast = parseXml('<receipt><image src="a.png" width="8"/><align mode="center"><bold>'
      + '<image src="a.png" width="8"/></bold></align><image src="" width="8"/></receipt>');
    const images = await prepareThermalImages(ast, { load });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('a.png');
    expect(Object.keys(images)).toEqual(['image:8:a.png']);
    expect(images['image:8:a.png']).toEqual({ width: 8, height: 8, data: Uint8Array.from(Array(8).fill(0xff)) });
  });

  it('P1 skips a rejected, an undefined and a timed-out load, and keeps the others', async () => {
    vi.useFakeTimers();
    const load = (src: string): Promise<RgbaPixels | undefined> => {
      if (src === 'bad.png') return Promise.reject(new Error('404'));
      if (src === 'none.png') return Promise.resolve(undefined);
      if (src === 'slow.png') return new Promise(() => undefined);
      return Promise.resolve(black(8, 8));
    };
    const ast = parseXml(`<receipt>${['ok', 'bad', 'none', 'slow']
      .map((name) => `<image src="${name}.png" width="8"/>`).join('')}</receipt>`);
    const pending = prepareThermalImages(ast, { load, timeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(499);
    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(Object.keys(await pending)).toEqual(['image:8:ok.png']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('P1 skips a load whose data is shorter than width × height × 4, so the render prints nothing for it', async () => {
    const short = black(16, 16);
    const load = async () => ({ ...short, data: short.data.subarray(0, 16 * 16 * 3) });
    const template = '<receipt><image src="short.png" width="16"/></receipt>';
    const images = await prepareThermalImages(parseXml(template), { load });
    expect(images).toEqual({});
    expect(renderEscpos(parseXml(template), { images })).toEqual(renderEscpos(parseXml('<receipt></receipt>')));
  });

  it('P1 caps the width by columns: 32 columns is 384 dots', async () => {
    const ast = parseXml('<receipt paper-width="48"><image src="a.png" width="500"/></receipt>');
    const load = async () => black(100, 50);
    expect((await prepareThermalImages(ast, { load, columns: 32 }))['image:500:a.png']?.width).toBe(384);
    // The template's 48 columns allow 576 dots; 500 rounds down to a multiple of 8.
    expect((await prepareThermalImages(ast, { load }))['image:500:a.png']?.width).toBe(496);
  });

  it('P2 thermalTemplateImages renders the Mustache src before loading', async () => {
    const load = vi.fn(async () => black(8, 8));
    const images = await thermalTemplateImages('<receipt><image src="{{store.logo}}" width="8"/></receipt>',
      { store: { logo: 'https://shop.test/logo.png' } }, { load });
    expect(load).toHaveBeenCalledWith('https://shop.test/logo.png');
    expect(Object.keys(images)).toEqual(['image:8:https://shop.test/logo.png']);
  });

  it('P3 the functions and types come from the package entry', () => {
    const options: PrepareThermalImagesOptions = { load: async () => undefined };
    const bitmap: ThermalBitmap | undefined = entryRasterize(black(8, 8), { maxDots: entryMaxDots(32) });
    expect(bitmap?.width).toBe(8);
    expect(typeof options.load).toBe('function');
    expect([entryPrepare, entryTemplateImages, entryRasterize, entryMaxDots, entryKey])
      .toEqual([prepareThermalImages, thermalTemplateImages, rasterizeImage, maxImageDots, thermalImageKey]);
  });
});
