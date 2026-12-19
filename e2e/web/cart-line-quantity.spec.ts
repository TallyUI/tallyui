import { test, expect } from '@playwright/test';

const SUBPIXEL = 1;

for (const { width, height } of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`a 13-digit quantity stays inside the cart line's quantity cell at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    const trigger = page.getByTestId('quantity-popover-trigger');
    await trigger.click();
    await expect(page.getByTestId('quantity-popover')).toBeVisible();
    await page.keyboard.type('1234567890123');
    await page.getByTestId('quantity-popover-done').click();
    await expect(page.getByTestId('quantity-popover')).toBeHidden();
    await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('1234567890123');

    const box = (await trigger.boundingBox())!;
    const cell = (await page.getByTestId('cart-line-quantity').boundingBox())!;
    const name = (await page.getByTestId('cart-line-row').getByText('Shirt', { exact: true }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(cell.x - SUBPIXEL);
    expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width + SUBPIXEL);
    expect(box.x + box.width).toBeLessThanOrEqual(name.x + SUBPIXEL);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.height).toBeLessThanOrEqual(44 + SUBPIXEL);
  });
}

for (const quantity of ['12', '1000', '9999', '12.75', '0.425']) {
  test(`the quantity ${quantity} is not truncated`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    const trigger = page.getByTestId('quantity-popover-trigger');
    await trigger.click();
    await expect(page.getByTestId('quantity-popover')).toBeVisible();
    await page.keyboard.type(quantity);
    await page.getByTestId('quantity-popover-done').click();
    await expect(page.getByTestId('quantity-popover')).toBeHidden();

    const value = page.getByTestId('quantity-popover-trigger-value');
    await expect(value).toHaveText(quantity);
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const box = (await trigger.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(44 + SUBPIXEL);
  });
}
