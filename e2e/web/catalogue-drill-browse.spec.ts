import { test, expect } from '@playwright/test';

for (const [width, height] of [[390, 844], [1280, 800]] as const) {
  test(`shows the variant photo and category drill crumb at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-drill-browse');
    await expect(page.getByTestId('category-tile-15')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`catalogue-drill-browse-root-${width}.png`) });
    await page.getByTestId('category-tile-15').click();
    await page.getByTestId('product-tile-Tee').click();
    await expect(page.getByTestId('variation-tile-81-photo')).toBeVisible();
    const back = page.getByTestId('products-breadcrumb-back');
    await expect(back).toBeVisible();
    await expect(page.getByTestId('filter-chip-featured')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('filter-chip-inStock')).not.toHaveAttribute('aria-disabled', 'true');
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
    await expect(page.getByTestId('filter-chip-featured')).not.toHaveAttribute('aria-disabled', 'true');
  });
}
