import { test, expect, type Page } from '@playwright/test';

// Tap targets (front desk ruling, 2026-11-16): under a coarse pointer each control gives the finger at least 44 px,
// measured as the span where a touch lands on the control, while the drawn control keeps its size.
const VIEWPORT = { width: 390, height: 844 };
const SCALES = ['compact', 'regular'] as const;
const FIXED = ['register-bar-menu', 'camera-scan-button', 'tab-products', 'tab-cart', 'view-toggle-grid', 'view-toggle-table',
  'tap-targets-record-close'];
const SQUARE = ['register-bar-menu', 'camera-scan-button', 'tap-targets-record-close'];
// 44 px less one 0.5 px probe step.
const MIN_EXTENT = 43.5;

async function open(page: Page, scale: string) {
  await page.goto(`/pos/tap-targets?scale=${scale}`);
  await expect(page.getByTestId('register-bar-menu')).toBeVisible();
  await expect(page.getByTestId('category-nav-coffee')).toBeVisible();
}

async function controlIds(page: Page): Promise<string[]> {
  const chips = await page.locator('[data-testid^="category-nav-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!));
  expect(chips.length).toBe(5);
  return [...FIXED, ...chips];
}

/** Per control: the span, every 0.5 px from 40 px before the box to 40 px past it, where a touch is the control's. */
function extents(page: Page, ids: string[]) {
  return page.evaluate((testIds) => {
    const out: Record<string, { vertical: number; horizontal: number }> = {};
    for (const id of testIds) {
      const el = document.querySelector(`[data-testid="${id}"]`)!;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = el.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      const hits = (point: (t: number) => [number, number], from: number, to: number) => {
        let count = 0;
        for (let t = from - 40; t <= to + 40; t += 0.5) {
          const [x, y] = point(t);
          const hit = document.elementFromPoint(x, y);
          if (hit && el.contains(hit)) count += 1;
        }
        return count * 0.5;
      };
      out[id] = {
        vertical: hits((y) => [cx, y], box.top, box.bottom),
        horizontal: hits((x) => [x, cy], box.left, box.right),
      };
    }
    return out;
  }, ids);
}

function boxes(page: Page, ids: string[]) {
  return page.evaluate((testIds) => Object.fromEntries(testIds.map((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)!;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const { width, height } = el.getBoundingClientRect();
    return [id, { width, height }];
  })), ids);
}

test.describe('tap targets under a coarse pointer', () => {
  test.use({ viewport: VIEWPORT, hasTouch: true, isMobile: true });

  test('the page reports a coarse pointer', async ({ page }) => {
    await open(page, 'compact');
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
  });

  for (const scale of SCALES) {
    test(`every control's hit extent is at least 44 px at ${scale}`, async ({ page }) => {
      await open(page, scale);
      const ids = await controlIds(page);
      const measured = await extents(page, ids);
      console.log(`hit extents at ${scale}: ${JSON.stringify(measured)}`);
      for (const id of ids) {
        expect.soft(measured[id].vertical, `${id} vertical extent at ${scale}`).toBeGreaterThanOrEqual(MIN_EXTENT);
      }
      for (const id of SQUARE) {
        expect.soft(measured[id].horizontal, `${id} horizontal extent at ${scale}`).toBeGreaterThanOrEqual(MIN_EXTENT);
      }
    });

    test(`a tap at the record JSON tab's top edge selects JSON, and the tab row starts under the close's band at ${scale}`, async ({ page }) => {
      await open(page, scale);
      const { header, json, band, title, close } = await page.evaluate(() => {
        const row = document.querySelector('[data-testid="tap-targets-record-header"]')!;
        row.scrollIntoView({ block: 'nearest' });
        const tab = document.querySelector('[data-testid="tap-targets-record-tab-json"]')!;
        const target = document.querySelector('[data-testid="tap-targets-record-close"] [data-testid="min-target-band"]')!.firstElementChild!;
        return {
          header: row.getBoundingClientRect().toJSON(),
          json: tab.getBoundingClientRect().toJSON(),
          band: target.getBoundingClientRect().toJSON(),
          title: document.querySelector('[data-testid="tap-targets-record-title"]')!.getBoundingClientRect().toJSON(),
          close: document.querySelector('[data-testid="tap-targets-record-close"]')!.getBoundingClientRect().toJSON(),
        };
      });
      expect(json.top).toBeGreaterThanOrEqual(band.bottom - 0.5);
      expect(band.top).toBeGreaterThanOrEqual(header.top - 0.5);
      expect(Math.abs(close.top + close.height / 2 - (title.top + title.height / 2))).toBeLessThanOrEqual(1);
      if (scale === 'regular') {
        expect(json.top - header.top).toBeGreaterThanOrEqual(47.5);
        expect(json.top - header.top).toBeLessThanOrEqual(48.5);
      }
      await page.touchscreen.tap(json.right - 8, json.top + 1);
      await expect(page.getByTestId('tap-targets-record-tab-json')).toHaveAttribute('aria-selected', 'true');
    });

    test(`the dialog close's hit extent is at least 44 px both ways at ${scale}`, async ({ page }) => {
      await open(page, scale);
      await page.getByTestId('tap-targets-dialog-open').tap();
      await expect(page.getByTestId('tap-targets-dialog-close')).toBeVisible();
      // The dialog opens from 0.95 scale; measure once its open motion has ended.
      await expect(page.getByTestId('tap-targets-dialog')).toHaveCSS('opacity', '1');
      const measured = await extents(page, ['tap-targets-dialog-close']);
      console.log(`dialog close hit extent at ${scale}: ${JSON.stringify(measured)}`);
      expect.soft(measured['tap-targets-dialog-close'].vertical, `dialog close vertical extent at ${scale}`).toBeGreaterThanOrEqual(MIN_EXTENT);
      expect.soft(measured['tap-targets-dialog-close'].horizontal, `dialog close horizontal extent at ${scale}`).toBeGreaterThanOrEqual(MIN_EXTENT);
    });

    test(`every control is drawn at its fine-pointer size at ${scale}`, async ({ page, browser, baseURL }) => {
      await open(page, scale);
      const ids = await controlIds(page);
      const coarse = await boxes(page, ids);
      const context = await browser.newContext({ viewport: VIEWPORT, baseURL });
      try {
        const finePage = await context.newPage();
        await open(finePage, scale);
        const fine = await boxes(finePage, ids);
        for (const id of ids) {
          expect.soft(Math.abs(coarse[id].width - fine[id].width), `${id} width at ${scale}`).toBeLessThanOrEqual(0.5);
          expect.soft(Math.abs(coarse[id].height - fine[id].height), `${id} height at ${scale}`).toBeLessThanOrEqual(0.5);
        }
      } finally {
        await context.close();
      }
    });
  }
});

test.describe('tap targets under a fine pointer', () => {
  test.use({ viewport: VIEWPORT, hasTouch: false, isMobile: false });

  test('renders no band', async ({ page }) => {
    await open(page, 'compact');
    expect(await page.evaluate(() => window.matchMedia('(pointer: fine)').matches)).toBe(true);
    await expect(page.getByTestId('min-target-band')).toHaveCount(0);
  });
});

test.describe('a band beside a later sibling at 360 under a coarse pointer', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/tap-targets?scale=regular');
    await expect(page.getByTestId('tap-targets-link-lifted')).toBeVisible();
  });

  async function stack(page: Page, kind: 'plain' | 'lifted') {
    const measured = await page.evaluate((kind) => {
      document.querySelector(`[data-testid="tap-targets-stack-${kind}"]`)!.scrollIntoView({ block: 'nearest' });
      const link = document.querySelector(`[data-testid="tap-targets-link-${kind}"]`)!;
      const band = link.querySelector('[data-testid="min-target-band"]')!.firstElementChild!.getBoundingClientRect();
      const rowElement = document.querySelector(`[data-testid="tap-targets-row-${kind}"]`)!;
      const row = rowElement.getBoundingClientRect();
      const box = link.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const hits = (element: Element, x: number, rect: DOMRect) => {
        let count = 0;
        for (let y = rect.top - 20; y <= rect.bottom + 20; y += 0.5) {
          const hit = document.elementFromPoint(x, y);
          if (hit && element.contains(hit)) count += 1;
        }
        return count * 0.5;
      };
      return {
        band: band.toJSON(), row: row.toJSON(), cx, overlap: band.bottom - row.top,
        linkExtent: hits(link, cx, band),
        rowAtLink: hits(rowElement, cx, row),
        rowBeside: hits(rowElement, band.right + 8, row),
      };
    }, kind);
    console.log(`band stack ${kind}: ${JSON.stringify(measured)}`);
    return measured;
  }

  test('S1: a plain host loses the overlap to the later row', async ({ page }) => {
    const { overlap, linkExtent, band } = await stack(page, 'plain');
    expect(overlap).toBeGreaterThan(2);
    expect(linkExtent).toBeLessThan(MIN_EXTENT);
    expect(Math.abs(linkExtent - (band.height - overlap))).toBeLessThanOrEqual(1);
  });

  test('S2: a lifted host holds 44 px and takes only the overlap from the row', async ({ page }) => {
    const { overlap, linkExtent, rowAtLink, rowBeside, row, band } = await stack(page, 'lifted');
    expect(overlap).toBeGreaterThan(2);
    expect(linkExtent).toBeGreaterThanOrEqual(MIN_EXTENT);
    expect(Math.abs(rowAtLink - (row.height - overlap))).toBeLessThanOrEqual(1);
    expect(rowBeside).toBeGreaterThanOrEqual(row.height - 0.5);
    expect(band.right + 8).toBeLessThan(row.right);
  });

  test('S3: a tap in the overlap goes to the lifted link, a tap below the band to the row', async ({ page }) => {
    const { cx, row, overlap, band } = await stack(page, 'lifted');
    await page.touchscreen.tap(cx, row.top + overlap / 2);
    await expect(page.getByTestId('tap-targets-band-pressed')).toHaveText('link-lifted');
    await page.touchscreen.tap(cx, band.bottom + 4);
    await expect(page.getByTestId('tap-targets-band-pressed')).toHaveText('row-lifted');
  });
});
