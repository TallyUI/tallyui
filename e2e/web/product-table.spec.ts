import { test, expect } from '@playwright/test';

test.describe('Product table row extras', () => {
  test('leads rows with thumbnails and adds once from the row + at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/product-table');

    await expect(page.getByTestId(/^product-row-\w+$/)).toHaveCount(3);
    await expect(page.getByTestId('product-row-shirt').locator('img')).toHaveCount(1);

    const cart = page.getByTestId('product-table-cart');
    await page.getByTestId('product-row-shirt').getByRole('button', { name: 'Add to cart' }).click();
    await expect(cart.getByRole('button', { name: 'Decrease Shirt' })).toHaveCount(1);
    await expect(cart.getByText('1', { exact: true })).toHaveCount(1);
    await expect(cart.getByText('2', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Choose variant')).toHaveCount(0);

    await page.getByTestId('product-row-hoodie').getByRole('button', { name: 'Variations' }).click();
    const chooser = page.getByLabel('Choose variant');
    await expect(chooser).toBeVisible();
    await expect(chooser.getByText('S', { exact: true })).toBeVisible();
    await expect(chooser.getByText('M', { exact: true })).toBeVisible();
  });

  // #2011: a pressable row stays a row. Without the add column it is the keyboard way in; with it the + is.
  test('E-A1: Enter on a focused row adds without the add column; with it Tab skips the row for the +', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/catalogue-search-row');
    await page.getByTestId('view-toggle-table').click();
    const shirt = page.getByTestId('product-row-shirt');
    await expect(shirt).toHaveAttribute('role', 'row');
    await page.getByRole('button', { name: /^Sort by / }).last().focus();
    await page.keyboard.press('Tab');
    await expect(shirt).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Decrease Shirt' })).toHaveCount(1);

    await page.goto('/pos/product-table');
    const row = page.getByTestId('product-row-shirt');
    await expect(row).toHaveAttribute('tabindex', '-1');
    await page.getByRole('button', { name: /^Sort by / }).last().focus();
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button', { name: 'Add to cart' })).toBeFocused();
  });
});
