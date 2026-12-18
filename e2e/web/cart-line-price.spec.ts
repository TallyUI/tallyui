import { test, expect } from '@playwright/test';

const SUBPIXEL = 1;

for (const { typed, text } of [{ typed: '1299', text: '€1,299.00' }, { typed: '123456', text: '€123,456.00' }]) {
  test(`a ${text} price stays inside the cart line's Price cell on one line`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    const trigger = page.getByTestId('price-popover-trigger');
    await trigger.click();
    await expect(page.getByTestId('price-popover')).toBeVisible();
    await page.keyboard.type(typed);
    await page.getByTestId('price-popover-done').click();
    await expect(page.getByTestId('price-popover')).toBeHidden();
    const value = page.getByTestId('price-popover-trigger-value');
    await expect(value).toHaveText(text);

    const box = (await trigger.boundingBox())!;
    const cell = (await page.getByTestId('cart-line-price').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(cell.x - SUBPIXEL);
    expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width + SUBPIXEL);
    expect((await value.boundingBox())!.height).toBeLessThanOrEqual(21);
  });
}

test('a €12.50 price is not truncated', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const value = page.getByTestId('price-popover-trigger-value');
  await expect(value).toHaveText('€12.50');
  expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
