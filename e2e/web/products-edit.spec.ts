import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/products-edit');
});

test('saves a regular price and reads it back on focus', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(regular).toHaveValue('18.00');
  await expect(row.getByText('At Shop')).toBeVisible();
  await regular.fill('19.50');
  await regular.press('Enter');
  await expect(regular).toHaveValue('19.50');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.blur();
  await regular.focus();
  await expect(regular).toHaveValue('19.50');
});

test('shows the store snapshot when it differs from the displayed price', async ({ page }) => {
  const row = page.getByTestId('product-row-scarf');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(regular).toHaveValue('60.00');
  await regular.press('Tab');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.focus();
  await expect(regular).toHaveValue('60.00');
});

test('shows the fresh price and a dismissible notice on conflict', async ({ page }) => {
  await page.getByTestId('products-edit-store-change').click();
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(row.getByText('At Shop')).toBeVisible();
  await regular.fill('21.00');
  await regular.press('Enter');
  const notice = row.getByTestId('product-edit-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('The store has changed this to');
  await expect(notice).toContainText('Nothing was saved.');
  await expect(regular).toHaveValue('19.00');
  await row.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('shows a notice for a missing product', async ({ page }) => {
  const row = page.getByTestId('product-row-gift-card');
  await row.getByRole('textbox', { name: 'Regular price' }).focus();
  await expect(row.getByTestId('product-edit-notice').getByText('This product is no longer in the store.')).toBeVisible();
});

test('edits stock on hand at the snapshot location', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const stock = row.getByRole('textbox', { name: 'Stock on hand' });
  await stock.focus();
  await expect(stock).toHaveValue('52');
  await expect(row.getByText('At Shop')).toBeVisible();
  await stock.fill('50');
  await stock.press('Enter');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(stock).toHaveValue('50');
});

test('locks a sale price absent from the snapshot', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByRole('textbox', { name: 'Sale price' }).focus();
  await expect(row.getByTestId('product-edit-locked')).toBeVisible();
});

test('leaves the multi-variant row read-only', async ({ page }) => {
  const row = page.getByTestId('product-row-tee');
  await expect(row).toBeVisible();
  await expect(row.getByTestId('product-edit-basePrice')).toHaveCount(0);
});
