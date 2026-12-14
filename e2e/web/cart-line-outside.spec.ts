import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
});

test('pressing outside the open strip closes it, and the press still works', async ({ page }) => {
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  await expect(total).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('charge-form')).toBeVisible();
});

test("pressing the open row's own name leaves it open", async ({ page }) => {
  const total = page.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' }).getByText('Shirt', { exact: true }).click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
});
