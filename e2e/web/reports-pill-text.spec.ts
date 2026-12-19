import { test, expect, type Locator } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

// v2 parity (REPORTS-PILL-TEXT-BASE): the Reports filter chips, the hero's compare pill and their menu rows draw at
// text-base (14 px), the same size as the "By hour" / "Running total" toggle beside them.

/** The pill's label Text, found by its own rendered text inside the pill. */
async function label(pill: Locator): Promise<Locator> {
  const text = (await pill.innerText()).trim();
  return pill.getByText(text, { exact: true });
}

const fontSize = (locator: Locator): Promise<number> =>
  locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test('1280x800: the filter chips, the compare pill and the status menu rows are 14 px, as the chart toggle', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await pinReportsClock(page);
  await page.goto('/pos/reports/sales');
  await expect(page.getByTestId('sales-room')).toBeVisible();
  await expect(page.getByTestId('hero-compare')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('reports-pills-1280.png') });

  const status = page.getByTestId('sales-filter-status');
  const sizes = {
    status: await fontSize(await label(status)),
    cashier: await fontSize(await label(page.getByTestId('sales-filter-cashier'))),
    compare: await fontSize(await label(page.getByTestId('hero-compare'))),
    toggle: await fontSize(await label(page.getByTestId('hero-chart-toggle-running'))),
  };
  await testInfo.attach('reports-pills-1280.json', { body: JSON.stringify(sizes, null, 2), contentType: 'application/json' });
  expect(sizes.toggle).toBe(14);
  expect(sizes.status).toBe(14);
  expect(sizes.cashier).toBe(14);
  expect(sizes.compare).toBe(14);

  await status.click();
  const option = page.locator('[data-testid^="sales-filter-status-option-"]').first();
  await expect(option).toBeVisible();
  expect(await fontSize(await label(option))).toBe(14);
  await status.click();
  await expect(option).toBeHidden();
});
