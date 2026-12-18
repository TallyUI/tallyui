import { expect, test, type Page } from '@playwright/test';

// HELP-LINK-H11-SIBLINGS: v2's DocsLink is text height under a fine pointer; a coarse pointer keeps 44 px.
const BARCODE = '/pos/barcode-scanning-settings';
const GATE = '/pos/register/picker?state=unreachable';

// Tap targets (front desk ruling, 2026-11-16): 44 px less one 0.5 px probe step, as tap-targets.spec.ts.
const MIN_EXTENT = 43.5;

/** The span, every 0.5 px from 40 px above the box to 40 px below it on its centre line, where a touch is the control's. */
function verticalExtent(page: Page, testId: string) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)!;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const box = el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    let count = 0;
    for (let y = box.top - 40; y <= box.bottom + 40; y += 0.5) {
      const hit = document.elementFromPoint(cx, y);
      if (hit && el.contains(hit)) count += 1;
    }
    return count * 0.5;
  }, testId);
}

test.describe('under a fine pointer at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('H1: the barcode Troubleshooting guide link is text height', async ({ page }) => {
    await page.goto(BARCODE);
    const link = page.getByTestId('barcode-test-troubleshooting-link');
    await link.scrollIntoViewIfNeeded();
    const box = (await link.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(20);
    const capture = (await page.getByTestId('demo-barcode-capture').boundingBox())!;
    // #2729 review: 0 px before pt-3; coarse's 44 px box gives 13.9 px
    expect(box.y - (capture.y + capture.height)).toBeGreaterThanOrEqual(8);
  });

  test("H2: the register gate's row is v2's 36 px, Register guide at text height beside Try again", async ({ page }) => {
    await page.goto(GATE);
    const description = (await page.getByTestId('register-picker-unreachable-description').boundingBox())!;
    const retry = (await page.getByTestId('register-picker-unreachable-retry').boundingBox())!;
    const guide = (await page.getByTestId('register-picker-unreachable-guide').boundingBox())!;
    expect(retry.height).toBeGreaterThanOrEqual(35.5);
    expect(retry.height).toBeLessThanOrEqual(36.5);
    expect(guide.height).toBeLessThanOrEqual(22);
    expect(Math.abs(guide.y + guide.height / 2 - (retry.y + retry.height / 2))).toBeLessThanOrEqual(1);
    // Main drew 38 px from the description's bottom to the row's centre; v2 offline.jpg about 25.
    const gap = retry.y + retry.height / 2 - (description.y + description.height);
    expect(gap).toBeGreaterThanOrEqual(31);
    expect(gap).toBeLessThanOrEqual(36);
  });
});

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test.describe(`under a coarse pointer at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('H3: the barcode Troubleshooting guide link gives the finger 44 px', async ({ page }) => {
      await page.goto(BARCODE);
      await expect(page.getByTestId('barcode-test-troubleshooting-link')).toBeAttached();
      expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
      expect(await verticalExtent(page, 'barcode-test-troubleshooting-link')).toBeGreaterThanOrEqual(MIN_EXTENT);
    });

    test("H4: the register gate's Try again and Register guide each give the finger 44 px", async ({ page }) => {
      await page.goto(GATE);
      await expect(page.getByTestId('register-picker-unreachable')).toBeVisible();
      expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
      for (const id of ['register-picker-unreachable-retry', 'register-picker-unreachable-guide']) {
        expect.soft(await verticalExtent(page, id), `${id} vertical extent`).toBeGreaterThanOrEqual(MIN_EXTENT);
      }
    });
  });
}
