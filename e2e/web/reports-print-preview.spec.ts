import { test, expect } from '@playwright/test';

test.describe('Sales room print preview', () => {
  test('Print report previews the Payments report', async ({ page }) => {
    await page.goto('/pos/reports/sales');
    await expect(page.getByTestId('sales-room')).toBeVisible();
    await page.getByTestId('card-payments-open').click();
    await expect(page.getByTestId('detail-panel')).toBeVisible();
    await page.getByTestId('detail-panel-print').click();

    await expect(page.getByTestId('receipt-dialog')).toBeVisible();
    await expect(page.getByTestId('receipt-print-button')).toHaveText('Print report');
    const preview = page.frameLocator('[data-testid="report-print-preview"]');
    await expect(preview.locator('h1')).toHaveText('Payments');
    await expect(preview.locator('table')).toBeVisible();
    await expect(preview.getByText('Demo store', { exact: false })).toBeVisible();
    await page.screenshot({ path: 'test-results/r7d-report-print-preview.png' });

    await page.getByTestId('receipt-close-button').click();
    await expect(page.getByTestId('receipt-dialog')).toBeHidden();
  });
});
