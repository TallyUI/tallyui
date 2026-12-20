import { test, expect } from '@playwright/test';

// v2 cart/tabs.tsx: a tab is min-w-0 and its who Text max-w-52 (208 px) on one line, so a long billing name ends in an
// ellipsis instead of widening its tab (open-orders.jpg).
for (const [width, height] of [[1280, 800], [360, 740]] as const) {
  test(`long name is capped at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/open-sale-tabs');
    const long = page.getByTestId('open-sale-tab-2-who').first();
    await expect(long).toHaveText('Alexandra Montgomery-Fitzwilliam');
    const measure = (testID: string) => page.evaluate((id) => {
      const element = document.querySelector(`[data-testid="${id}"]`)!;
      const css = getComputedStyle(element);
      return { maxWidth: css.maxWidth, width: element.getBoundingClientRect().width, textOverflow: css.textOverflow, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    }, testID);
    const capped = await measure('open-sale-tab-2-who');
    const short = await measure('open-sale-tab-1-who');
    console.log(`[${width}] long who ${capped.width} px max ${capped.maxWidth} (scroll ${capped.scrollWidth} > client ${capped.clientWidth}, ${capped.textOverflow}); short who ${short.width} px`);
    expect(capped.width).toBeLessThanOrEqual(209);
    expect(capped.textOverflow).toBe('ellipsis');
    expect(capped.scrollWidth).toBeGreaterThan(capped.clientWidth);
    expect(short.width).toBeLessThan(208);
    if (width === 1280) {
      const shot = testInfo.outputPath('open-tabs-after.png');
      await page.getByTestId('open-sale-tabs').first().screenshot({ path: shot });
      console.log(`[${width}] screenshot ${shot}`);
    }
  });
}

// v2 cart/tabs.tsx keeps the current tab in view while the strip overflows: a wide window centres the pressed tab.
test('the pressed tab scrolls into view at 1280x800', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/open-sale-tabs');
  const strip = page.getByTestId('open-sale-tabs').first();
  const tablist = strip.locator('[role="tablist"]');
  await expect(strip.getByTestId('open-sales-count'), 'the 480 px strip\'s tabs do not overflow').toBeVisible();
  const inside = async (testID: string) => {
    const [a, b] = [await strip.getByTestId(testID).boundingBox(), await tablist.boundingBox()];
    return !!a && !!b && a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
  };
  // dispatchEvent presses without Playwright's own scroll into view, so only the strip can bring the tab in.
  await strip.getByTestId('open-sale-tab-5').dispatchEvent('click');
  await expect(strip.getByTestId('open-sale-tab-5')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => inside('open-sale-tab-5')).toBe(true);
  await strip.screenshot({ path: testInfo.outputPath('2026-12-19-tabs-visible-1280.png') });
  await strip.getByTestId('open-sale-tab-1').dispatchEvent('click');
  await expect(strip.getByTestId('open-sale-tab-1')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => inside('open-sale-tab-1')).toBe(true);
});

for (const [width, height] of [[1280, 800], [360, 740]] as const) {
  test(`every tab is at least 96 px wide at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/open-sale-tabs');
    const strips = page.getByTestId('open-sale-tabs');
    await expect(strips.first().getByTestId('open-sale-tab-1')).toBeVisible();
    for (const strip of [strips.first(), strips.nth(1)]) {
      for (const tab of await strip.locator('[role="tab"][data-testid^="open-sale-tab-"]').all()) {
        expect((await tab.boundingBox())?.width).toBeGreaterThanOrEqual(95.5);
      }
    }
  });
}
