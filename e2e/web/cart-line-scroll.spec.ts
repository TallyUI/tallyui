import { expect, test } from '@playwright/test';

test('wheeling the Cart lines closes the open strip', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add Mug' }).click();
  const lines = page.getByTestId('cart-footer').locator('xpath=../preceding-sibling::*[1]');
  const overflow = () => lines.evaluate((node) => node.scrollHeight - node.clientHeight);
  for (let index = 0; index < 12 && await overflow() <= 0; index++) {
    await page.getByRole('button', { name: 'Add charge', exact: true }).click();
    const form = page.getByTestId('charge-form');
    await form.getByRole('button', { name: 'Fee', exact: true }).click();
    await form.getByRole('textbox', { name: 'Name' }).fill(`Bag ${index + 1}`);
    await form.getByRole('textbox', { name: 'Amount' }).fill('0.20');
    await form.getByRole('button', { name: 'Add to Cart' }).click();
    await expect(form).toHaveCount(0);
  }
  expect(await overflow()).toBeGreaterThan(0);
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await lines.hover();
  const top = await lines.evaluate((node) => node.scrollTop);
  await page.mouse.wheel(0, 180);
  await expect.poll(() => lines.evaluate((node) => node.scrollTop)).toBeGreaterThan(top);
  await expect(total).toHaveAttribute('aria-expanded', 'false');
});
