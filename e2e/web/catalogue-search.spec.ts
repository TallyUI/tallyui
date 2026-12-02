import { test, expect, type Page } from '@playwright/test';

// The v2 search debounce (query-search-input.tsx:33, 250 ms) and a store's added search field, on a real input: the box
// shows each keystroke at once, the grid filters 250 ms after the last one, and Enter adds the typed code at once.
test.describe('catalogue search at 1280x800', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/catalogue-search');
    await expect(page.getByTestId('catalogue-search-screen')).toBeVisible();
  });

  const search = (page: Page) => page.getByRole('searchbox');
  const status = (page: Page) => page.getByText(/^2 products/);

  test('(e1) filters 250 ms after the last keystroke', async ({ page }) => {
    await search(page).fill('mug');
    await expect(search(page)).toHaveValue('mug');
    await expect(status(page)).toHaveText('2 products');
    await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
    await expect(page.getByTestId('product-tile-Mug')).toBeVisible();
    await page.clock.runFor(300);
    await expect(status(page)).toHaveText('2 products · 1 matching');
    await expect(page.getByTestId('product-tile-Shirt')).toHaveCount(0);
    await expect(page.getByTestId('product-tile-Mug')).toBeVisible();
  });

  test('(e2) finds a product by its supplier code', async ({ page }) => {
    await search(page).fill('sup-42');
    await page.clock.runFor(300);
    await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
    await expect(page.getByTestId('product-tile-Mug')).toHaveCount(0);
    // (e4)
    await page.screenshot({ path: 'test-results/d9-catalogue-search.png' });
  });

  test('(e3) Enter adds the typed code at once and the box stays empty', async ({ page }) => {
    await search(page).fill('MUG');
    await search(page).press('Enter');
    await expect(page.getByTestId('cart-line-row')).toHaveCount(1);
    await expect(page.getByTestId('cart-line-row')).toContainText('Mug');
    await expect(search(page)).toHaveValue('');
    await page.clock.runFor(1000);
    await expect(search(page)).toHaveValue('');
    await expect(page.getByTestId('cart-line-row')).toHaveCount(1);
    await expect(status(page)).toHaveText('2 products');
  });
});
