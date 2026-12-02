import { test, expect, type Page } from '@playwright/test';

// Desktop Chrome's default size, and the phone size address-editor.spec.ts uses.
const SIZES = [{ width: 1280, height: 720 }, { width: 360, height: 640 }];

/** The View tab's order total and its actions row (the demo passes onReceipt). */
async function expectView(page: Page) {
  await expect(page.getByRole('tab', { name: 'View' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('$113.62', { exact: true })).toBeVisible();
  await expect(page.getByTestId('order-detail-actions')).toBeVisible();
  await expect(page.getByTestId('order-detail-receipt')).toBeVisible();
}

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;

  test.describe(`OrderDetail in RecordTabs at ${at}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
    });

    test('View, then JSON with a closed nested object, then View again', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await expect(page.getByTestId('order-detail-page')).toBeVisible();
      const json = page.getByTestId('record-tabs-panel-json');
      await expectView(page);
      await expect(json).toBeHidden();

      await page.getByRole('tab', { name: 'JSON' }).click();
      await expect(page.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
      await expect(json).toBeVisible();
      await expect(json.getByText('"reference":', { exact: true })).toBeVisible();
      const customer = json.getByTestId('record-tabs-json-toggle-root.customer');
      await expect(customer).toHaveAttribute('aria-expanded', 'false');
      await expect(json.getByText('"email":', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('order-detail-actions')).toBeHidden();

      await customer.click();
      await expect(customer).toHaveAttribute('aria-expanded', 'true');
      await expect(json.getByText('"email":', { exact: true })).toBeVisible();
      await expect(json.getByText('"Brenda Walsh"', { exact: true })).toBeVisible();

      await page.getByRole('tab', { name: 'View' }).click();
      await expectView(page);
      await expect(json).toBeHidden();
    });
  });
}
