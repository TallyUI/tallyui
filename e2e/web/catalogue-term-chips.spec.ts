import { test, expect, type Locator } from '@playwright/test';

// CATALOGUE-TERM-PILLS. v2 search.jpg's six pills, In Stock, Featured, On Sale, Category, Tag and Brand, in that order.
// Category, Tag and Brand are the app's pickers (Catalogue `filterTerms`); the demo applies their picks itself.
const PILLS = ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand'] as const;
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('no box');
  return found;
};

for (const [width, height] of [[1280, 800], [360, 740]] as const) {
  test(`draws the six filter pills in v2's order at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-drill-browse');
    const pills = PILLS.map((id) => page.getByTestId(`filter-chip-${id}`));
    for (const pill of pills) await expect(pill).toBeVisible();
    const boxes = await Promise.all(pills.map(box));
    for (let at = 1; at < boxes.length; at += 1) {
      const [before, here] = [boxes[at - 1], boxes[at]];
      if (width === 1280) {
        // One line, left to right.
        expect(Math.abs(here.y - before.y), `${PILLS[at]} on ${PILLS[at - 1]}'s line`).toBeLessThanOrEqual(1);
        expect(here.x, `${PILLS[at]} after ${PILLS[at - 1]}`).toBeGreaterThan(before.x);
      } else {
        // The pills may wrap: reading order, a lower line or further right on the same line.
        const sameLine = Math.abs(here.y - before.y) <= 1;
        expect(sameLine ? here.x > before.x : here.y > before.y, `${PILLS[at]} reads after ${PILLS[at - 1]}`).toBe(true);
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`catalogue-term-chips-${width}.png`) });
    if (width !== 1280) return;
    await expect(page.getByTestId('category-tile-15')).toBeVisible();
    await page.getByTestId('filter-chip-category').click();
    await page.getByTestId('filter-chip-category-16').click();
    await expect(page.getByTestId('category-tile-16')).toBeVisible();
    await expect(page.getByTestId('category-tile-15')).not.toBeVisible();
    await expect(page.getByTestId('filter-chip-category')).toHaveText('Kitchen');
  });
}
