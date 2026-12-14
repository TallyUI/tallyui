import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('tapping the Total opens actions without Close', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches)).toBe(false);
    const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
    await total.tap();
    await expect(total).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: 'Remove Shirt', exact: true })).toBeVisible();
    await expect(page.getByTestId('cart-line-close')).toHaveCount(0);
  });
});

test.describe('with a mouse', () => {
  test('clicking the Total shows Close', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches)).toBe(true);
    await page.getByRole('button', { name: 'Edit total of Shirt', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close actions for Shirt', exact: true })).toBeVisible();
  });
});
