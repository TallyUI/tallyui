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
