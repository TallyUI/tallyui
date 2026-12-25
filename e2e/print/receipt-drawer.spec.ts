import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import type { Sample } from './page';

const pageDir = path.resolve('e2e/print/page');
const outFile = path.join(pageDir, 'dist/index.js');
const origin = 'http://localhost/print';

test.beforeAll(() => {
  const esbuild = createRequire(path.resolve('packages/storage-sqlite/package.json'))('esbuild');
  esbuild.buildSync({
    entryPoints: [path.join(pageDir, 'index.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile: outFile,
  });
});

test.beforeEach(async ({ context, page }) => {
  await context.route(`${origin}/**`, (route) => {
    const js = route.request().url().endsWith('.js');
    return route.fulfill({
      contentType: js ? 'text/javascript' : 'text/html',
      body: readFileSync(js ? outFile : path.join(pageDir, 'index.html')),
    });
  });
  await page.goto(`${origin}/index.html`);
});

for (const { script, store, name, other } of [
  { script: 'Arabic', store: 'المقهى', name: 'شاي', other: 'لبن' },
  { script: 'Thai', store: 'ร้านกาแฟ', name: 'กาแฟ', other: 'นมสด' },
]) {
  for (const paper of ['58mm', '80mm'] as const) {
    const sample: Sample = { paper, store, name };
    test(`E1 ${script} on ${paper} prints distinct product words`, async ({ page }) => {
      const result = await page.evaluate(async ({ sample, other, name }) => {
        const { bands } = window.receiptTest;
        const actual = await bands(sample);
        const unknown = await bands({ ...sample, name: '?'.repeat(name.length) });
        const different = await bands({ ...sample, name: other });
        return {
          width: actual.width, ink: actual.productInk,
          differsFromUnknown: actual.product !== unknown.product,
          differsFromOther: actual.product !== different.product,
        };
      }, { sample, other, name });
      expect(result).toEqual({ width: paper === '58mm' ? 384 : 576, ink: true, differsFromUnknown: true, differsFromOther: true });
    });

    test(`E2 ${script} on ${paper} keeps the whole amount`, async ({ page }) => {
      const result = await page.evaluate(s => window.receiptTest.bands(s), sample);
      expect(result.totalInk).toBe(true);
      expect(result.edgeWhite).toBe(true);
    });

    test(`E3 ${script} on ${paper} ends with Thank you and a white margin`, async ({ page }) => {
      const result = await page.evaluate(async s => {
        const { draw, hasInk } = window.receiptTest;
        const p = await draw(s);
        return { footer: hasInk(p, p.height - 80, p.height), white: p.data.slice(-40 * p.width).every(v => v === 255) };
      }, sample);
      expect(result).toEqual({ footer: true, white: true });
    });
  }
}

test('E4 hostile page CSS cannot change the picture', async ({ page }) => {
  expect(await page.evaluate(async () => {
    const { draw, same, logo } = window.receiptTest;
    // Nearly a full line: leaked letter spacing would wrap it and make the picture higher.
    const sample = { logo, name: 'A product name that almost fills one line' };
    const before = await draw(sample);
    const style = document.createElement('style');
    style.textContent = '* { box-sizing: border-box; font-size: 40px !important; color: red !important; letter-spacing: 5px } img { display: none !important }';
    document.head.append(style);
    return same(before, await draw(sample));
  })).toBe(true);
});

test('E5 embeds readable logos and omits blocked or stalled ones', async ({ context, page }) => {
  const png = await page.evaluate(() => window.receiptTest.logo.split(',')[1]);
  const requests: string[] = [];
  await context.route('**/logo/*', (route) => {
    const url = route.request().url();
    requests.push(route.request().resourceType());
    if (url.endsWith('stalled')) return;
    return route.fulfill({
      contentType: 'image/png', body: Buffer.from(png, 'base64'),
      // Playwright adds a matching CORS header to a fulfilled answer that has none, so the blocked one names another origin.
      headers: { 'Access-Control-Allow-Origin': url.endsWith('blocked') ? 'http://other.example' : '*' },
    });
  });
  for (const kind of ['local', 'allowed', 'blocked', 'stalled']) {
    const url = `http://localhost${kind === 'local' ? '' : ':9001'}/logo/${kind}`;
    const result = await page.evaluate(async logo => {
      const { draw, same, ink, hasInk } = window.receiptTest;
      const plain = await draw();
      const start = performance.now();
      const p = await draw({ logo });
      const elapsed = performance.now() - start;
      const extra = p.height - plain.height;
      return {
        elapsed, omitted: same(p, plain), footer: hasInk(p, p.height - 80, p.height),
        logoInk: extra > 0 && ink(p, p.width / 2, extra),
      };
    }, url);
    const readable = kind === 'local' || kind === 'allowed';
    expect(result.logoInk, kind).toBe(readable);
    expect(result.omitted, kind).toBe(!readable);
    expect(result.footer, kind).toBe(true);
    if (kind === 'stalled') expect(result.elapsed).toBeLessThan(5000);
  }
  expect(requests).toEqual(['fetch', 'fetch', 'fetch', 'fetch']);
});

test('E6 awaiting store adds ink above the unchanged receipt', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { draw, ink, hasInk } = window.receiptTest;
    const plain = await draw();
    const waiting = await draw({ awaiting: true });
    const shift = waiting.height - plain.height;
    // Fractional line heights and rounding up the canvas can move a stroke vertically by a dot or two.
    let unchanged = plain.width === waiting.width;
    for (let y = 0; y < plain.height; y++) {
      for (let x = 0; x < plain.width; x++) {
        const a = ink(plain, x, y);
        const b = ink(waiting, x, y + shift);
        if (a === b) continue;
        const target = a ? waiting : plain;
        const row = a ? y + shift : y;
        if (![-2, -1, 1, 2].some(dy => ink(target, x, row + dy))) unchanged = false;
      }
    }
    return { taller: shift > 0, above: hasInk(waiting, 0, shift), unchanged };
  });
  expect(result).toEqual({ taller: true, above: true, unchanged: true });
});

test('E7 draws XML controls, a lone surrogate and escaped markup in the name', async ({ page }) => {
  expect(await page.evaluate(async () => {
    const { draw, same } = window.receiptTest;
    return same(await draw({ name: 'Tea\u0007\uD800<b>&' }), await draw({ name: 'Tea<b>&' }));
  })).toBe(true);
});

test('E8 removes the host after success and image failure', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { draw } = window.receiptTest;
    const before = document.body.innerHTML;
    await draw();
    const clean = before === document.body.innerHTML;
    const Original = window.Image;
    window.Image = function () {
      const image = new Original();
      return Object.defineProperty(image, 'src', { set() { image.dispatchEvent(new Event('error')); } });
    } as unknown as typeof Image;
    try {
      await draw();
    } catch (error) {
      return { clean, removed: before === document.body.innerHTML, message: (error as Error).message };
    } finally {
      window.Image = Original;
    }
  });
  expect(result).toEqual({ clean: true, removed: true, message: 'the browser could not draw the receipt' });
});

test('E9 simultaneous drawings match their separate pictures', async ({ page }) => {
  expect(await page.evaluate(async () => {
    const { draw, same } = window.receiptTest;
    const a = { name: 'شاي', paper: '58mm' } as const;
    const b = { name: 'กาแฟ', awaiting: true };
    const first = await draw(a);
    const second = await draw(b);
    const [left, right] = await Promise.all([draw(a), draw(b)]);
    return same(first, left) && same(second, right);
  })).toBe(true);
});

test('E10 transport writes one 72-byte-wide raster receipt and cuts it', async ({ page }) => {
  const writes = await page.evaluate(() => window.receiptTest.print());
  expect(writes).toHaveLength(1);
  const start = writes[0].indexOf(0x1d);
  expect(writes[0].slice(start, start + 6)).toEqual([0x1d, 0x76, 0x30, 0, 72, 0]);
  expect(writes[0].slice(-4)).toEqual([0x1d, 0x56, 0x42, 0]);
});

test('E11 rejects 600 product lines (name and detail each) over 16000 dots', async ({ page }) => {
  await expect(page.evaluate(async () => {
    await window.receiptTest.draw({ lines: 600 });
  })).rejects.toThrow('the receipt is too long to draw as one image');
});
