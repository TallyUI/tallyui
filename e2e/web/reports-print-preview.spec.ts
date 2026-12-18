import { test, expect, type Page } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

async function observePrintFrames(page: Page) {
  await page.evaluate(() => {
    const observed = window as unknown as { __printedH1: string[]; __printCalls: number };
    observed.__printedH1 = [];
    observed.__printCalls = 0;
    const seen = new Set<HTMLIFrameElement>();
    new MutationObserver(() => {
      const frame = document.getElementById('tallyui-print-frame');
      if (!(frame instanceof HTMLIFrameElement) || seen.has(frame)) return;
      seen.add(frame);
      observed.__printedH1.push(frame.contentDocument?.querySelector('h1')?.textContent ?? '');
      const frameWindow = frame.contentWindow;
      if (frameWindow) frameWindow.print = () => {
        observed.__printCalls++;
        frameWindow.dispatchEvent(new Event('afterprint'));
      };
    }).observe(document.body, { childList: true });
  });
}

test.describe('Sales room print preview', () => {
  test.beforeEach(async ({ page }) => {
    await pinReportsClock(page);
  });

  test('Print summary previews the Sales summary beside Export CSV', async ({ page }) => {
    await page.goto('/pos/reports/sales');
    await expect(page.getByTestId('sales-room')).toBeVisible();
    await expect(page.getByTestId('sales-export')).toBeVisible();
    await expect(page.getByTestId('sales-export')).toHaveText('Export CSV');
    const summary = page.getByTestId('sales-print-summary');
    await expect(summary).toHaveText('Print summary');
    await expect(summary.locator('svg')).toHaveCount(1);
    const summaryBox = await summary.boundingBox();
    const exportBox = await page.getByTestId('sales-export').boundingBox();
    const cashierBox = await page.getByTestId('sales-filter-cashier').boundingBox();
    expect(summaryBox).not.toBeNull();
    expect(exportBox).not.toBeNull();
    expect(cashierBox).not.toBeNull();
    expect(cashierBox?.height).toBeCloseTo(44, 0);
    expect(summaryBox?.height).toBeCloseTo(44, 0);
    expect(exportBox?.height).toBeCloseTo(44, 0);
    await summary.click();

    await expect(page.getByTestId('receipt-dialog')).toBeVisible();
    const printButton = page.getByTestId('receipt-print-button');
    await expect(printButton).toHaveText('Print summary');
    const preview = page.frameLocator('[data-testid="report-print-preview"]');
    await expect(preview.locator('h1')).toHaveText('Sales summary');
    await expect(preview.getByText('Total sales').first()).toBeVisible();
    await expect(preview.getByText('Payment methods')).toBeVisible();
    await expect(preview.getByText('card', { exact: true }).first()).toBeVisible();

    await observePrintFrames(page);
    await printButton.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printedH1: string[] }).__printedH1)).toEqual(['Sales summary']);
    await expect(page.getByTestId('report-print-error')).toHaveCount(0);
  });

  test('a narrow window keeps Print summary as an icon beside Export CSV', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/pos/reports/sales');
    const summary = page.getByTestId('sales-print-summary');
    await expect(summary).toHaveAttribute('aria-label', 'Print summary');
    await expect(summary.locator('svg')).toHaveCount(1);
    const summaryBox = await summary.boundingBox();
    const exportBox = await page.getByTestId('sales-export').boundingBox();
    expect(summaryBox?.width).toBeCloseTo(44, 0);
    expect(summaryBox?.height).toBeCloseTo(44, 0);
    expect(exportBox?.height).toBeCloseTo(44, 0);
    await expect(summary.getByText('Print summary')).toHaveCount(0);
    await expect(page.getByTestId('sales-export')).toBeVisible();
    await summary.click();
    await expect(page.getByTestId('receipt-print-button')).toHaveText('Print summary');
  });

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
    // At 100% the report fills the well without a stray horizontal overflow (a classic scrollbar would show it).
    await expect(page.getByTestId('receipt-preview-zoom-value')).toHaveText('100%');
    await expect.poll(() => page.getByTestId('receipt-preview-frame').evaluate((frame) => frame.style.width)).toMatch(/px$/);
    const pan = await page.getByTestId('receipt-preview-pan').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(pan.scroll).toBeLessThanOrEqual(pan.client);
    await page.screenshot({ path: 'test-results/r7d-report-print-preview.png' });

    await expect(page.getByTestId('report-print-preview')).toHaveAttribute('sandbox', '');
    await observePrintFrames(page);
    const printButton = page.getByTestId('receipt-print-button');
    await printButton.click();
    await expect(printButton).toBeDisabled();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printedH1: string[] }).__printedH1)).toEqual(['Payments']);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls)).toBe(1);
    await expect(printButton).toHaveText('Print again');
    await expect(printButton).toBeEnabled();
    await expect(page.getByTestId('report-print-error')).toHaveCount(0);

    await page.getByTestId('receipt-close-button').click();
    await expect(page.getByTestId('receipt-dialog')).toBeHidden();
  });

  test('a print that settles after its sheet closed leaves the next report alone', async ({ page }) => {
    await page.goto('/pos/reports/sales');
    await page.getByTestId('card-payments-open').click();
    await page.getByTestId('detail-panel-print').click();
    await observePrintFrames(page);

    const printButton = page.getByTestId('receipt-print-button');
    await printButton.click();
    await page.getByTestId('receipt-close-button').click();
    await page.getByTestId('detail-panel-print').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls)).toBe(1);
    await page.waitForTimeout(300);
    await expect(printButton).toHaveText('Print report');
    await expect(printButton).toBeEnabled();
  });
});
