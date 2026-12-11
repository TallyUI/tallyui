import { expect, test } from '@playwright/test';

test.describe('Cart line strip keyboard focus', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges');
    await page.getByRole('button', { name: 'Add Shirt' }).click();
    await page.getByRole('button', { name: 'Add charge', exact: true }).click();
    const form = page.getByTestId('charge-form');
    await form.getByRole('button', { name: 'Fee', exact: true }).click();
    await form.getByRole('textbox', { name: 'Name' }).fill('Bag');
    await form.getByRole('textbox', { name: 'Amount' }).fill('0.20');
    await form.getByRole('button', { name: 'Add to Cart' }).click();
    await expect(form).toHaveCount(0);
  });

  test('Enter focuses Edit and Escape returns to the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });

  test('Tab reaches Close and Enter returns to the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button', { name: 'Close actions for Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });

  test('Shift+Tab from a closed Total skips its own actions', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    await row.getByRole('button', { name: 'Edit total of Bag', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    for (const id of ['cart-line-edit', 'cart-line-remove', 'cart-line-close']) {
      await expect(row.getByTestId(id)).not.toBeFocused();
    }
  });

  test('Enter on an open Total closes it and keeps focus there', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('charge-form')).toHaveCount(0);
  });

  test('Enter on Edit closes the strip onto the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('charge-form')).toBeVisible();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });
});
