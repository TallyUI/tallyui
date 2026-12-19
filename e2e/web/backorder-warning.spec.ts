import { test, expect } from '@playwright/test';

// v2's backorder warning (stock-guard-hook.ts): past stock on a notify product the add still happens, and the
// warning toast shows in its own slot below the add toast, which v2 raises on the same tap.
test.describe('Backorder warning at 1280x800', () => {
  test('warns past stock on a notify product, below the add toast', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/backorder-warning');
    await expect(page.getByTestId('backorder-warning-screen')).toBeVisible();
    const warning = page.getByTestId('sale-warning-toast');
    const added = page.getByTestId('added-to-cart-toast');
    // The cart line's name cell, as cart-qty-head.spec.ts finds it (the tile's name comes first); the quantity cell is the column before it.
    const quantity = page.getByText('Shirt', { exact: true }).filter({ visible: true }).last()
      .locator('xpath=..').locator('xpath=preceding-sibling::*[1]/*[1]');

    // Within stock (1 of 1): no warning.
    await page.getByTestId('product-tile-Shirt').click();
    await expect(quantity).toHaveText('1');
    await expect(warning).not.toBeVisible();

    // Past stock (2 > 1): the add still happens, and both toasts show without overlapping.
    await page.getByTestId('product-tile-Shirt').click();
    await expect(quantity).toHaveText('2');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('will be backordered');
    await expect(added).toBeVisible();
    const warningBox = (await warning.boundingBox())!;
    const addedBox = (await added.boundingBox())!;
    expect(warningBox.y, 'the warning sits below the add toast').toBeGreaterThanOrEqual(addedBox.y + addedBox.height);
    await page.screenshot({ path: 'test-results/backorder-warning.png' });

    await warning.getByLabel('Close').click();
    await expect(warning).not.toBeVisible();

    // A product with no notify backorders never warns.
    await page.getByTestId('product-tile-Mug').click();
    // The tile's name and the new cart line's name.
    await expect(page.getByText('Mug', { exact: true }).filter({ visible: true })).toHaveCount(2);
    await expect(warning).not.toBeVisible();
  });
});

// Below 768 px the demo cart stacks under the catalogue, so a phone can raise the warning.
test.describe('Backorder warning at 390x844', () => {
  test('a phone raises the warning past stock on a notify product', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/backorder-warning');
    await expect(page.getByTestId('backorder-warning-screen')).toBeVisible();
    const shirt = page.getByTestId('product-tile-Shirt');
    const warning = page.getByTestId('sale-warning-toast');
    const tileBox = (await shirt.boundingBox())!;
    const cartBox = (await page.getByTestId('backorder-warning-cart').boundingBox())!;
    expect(cartBox.y).toBeGreaterThanOrEqual(tileBox.y + tileBox.height);
    expect(cartBox.width).toBeLessThanOrEqual(390);

    await shirt.click();
    await expect(warning).not.toBeVisible();

    await shirt.click();
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('will be backordered');
    await page.screenshot({ path: 'test-results/backorder-warning-390.png' });
  });
});
