import { test, expect } from '@playwright/test';

for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
  test(`Order details shows Hand over at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/pos/sale-note?handover=1');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').click();
    const sheet = page.getByTestId('order-note-sheet');
    const block = sheet.getByTestId('order-hand-over');
    await expect(block).toBeVisible();
    for (const [label, value] of [
      ['Status', 'POS - Open'], ['Cashier', 'Brenda Walsh'], ['Store', 'US Store'], ['Register', 'Front Counter'],
    ]) {
      await expect(block.getByText(label, { exact: true })).toBeVisible();
      await expect(block.getByText(value, { exact: true })).toBeVisible();
    }
    const sheetBox = (await sheet.boundingBox())!;
    const blockBox = (await block.boundingBox())!;
    expect(blockBox.x).toBeGreaterThanOrEqual(sheetBox.x - 1);
    expect(blockBox.x + blockBox.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 1);
    await expect(block.getByRole('button')).toHaveCount(0);
  });
}

test('Order details omits Hand over by default', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  await expect(page.getByTestId('order-note-sheet')).toBeVisible();
  await expect(page.getByTestId('order-hand-over')).toHaveCount(0);
});
