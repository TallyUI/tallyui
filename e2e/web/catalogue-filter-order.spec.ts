import { test, expect } from '@playwright/test';

for (const [width, height] of [[1280, 800], [360, 800]] as const) {
  test(`Tag, In Stock and On Sale share one row in that order at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-filter-order');
    await expect(page.getByTestId('catalogue-filter-order-screen')).toBeVisible();
    const tag = page.getByTestId('filter-chip-group-tag');
    await expect(tag).toHaveText('Tag');
    const tagBox = await tag.boundingBox();
    const stockBox = await page.getByTestId('filter-chip-inStock').boundingBox();
    const saleBox = await page.getByTestId('filter-chip-onSale').boundingBox();
    expect(stockBox!.x).toBeGreaterThan(tagBox!.x);
    expect(saleBox!.x).toBeGreaterThan(stockBox!.x);
    const ys = [tagBox!.y, stockBox!.y, saleBox!.y];
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(2);
  });
}
