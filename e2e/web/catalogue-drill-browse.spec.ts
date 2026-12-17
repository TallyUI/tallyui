import { test, expect } from '@playwright/test';

for (const [width, height] of [[390, 844], [1280, 800]] as const) {
  test(`shows the variant photo and category drill crumb at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-drill-browse');
    await page.getByTestId('category-tile-15').click();
    await page.getByTestId('product-tile-Tee').click();
    await expect(page.getByTestId('variation-tile-81-photo')).toBeVisible();
    // Like its variants, the parent tile shows the price in the store currency and the stock status.
    const parent = page.getByTestId('variations-parent-tile');
    await expect(parent).toContainText('from €20.00');
    await expect(parent).toContainText('In Stock');
    await expect(parent).not.toContainText('$');
    await expect(parent).not.toContainText('Unknown');
    const back = page.getByTestId('products-breadcrumb-back');
    await expect(back).toBeVisible();
    await expect(back).toHaveText('Clothing');
    if (width === 1280) {
      await expect(page.getByTestId('products-breadcrumb-root')).toHaveText('Categories');
      await expect(page.getByTestId('products-breadcrumb-here')).toHaveText('Tee');
    } else {
      await expect(page.getByTestId('products-breadcrumb-root')).toHaveCount(0);
      await expect(page.getByTestId('products-breadcrumb-sep-0')).toHaveCount(0);
    }
    await page.screenshot({ path: testInfo.outputPath(`catalogue-drill-browse-${width}.png`) });
    await back.click();
    await expect(page.getByTestId('category-level-parent')).toBeVisible();
  });
}
