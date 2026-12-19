import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { REPORTS_NOW, pinReportsClock } from './reports-clock';

// The Closures room (PLAN unit 27) on the demo's in-memory store closures (apps/demo/app/pos/reports/closures.tsx).
const TIMEZONE = 'Pacific/Auckland';
const DAY_MS = 86_400_000;
const storeDay = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
// The demo files its closures 1, 2 and 4 store days back.
const closedDays = (now: number) => [1, 2, 4].map((n) => storeDay(new Date(now - n * DAY_MS)));

async function dayHeadings(page: Page) {
  const headings = page.locator('[data-testid^="closure-day-"]');
  await expect(headings.first()).toBeVisible();
  return (await headings.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? '')))
    .map((testId) => testId.replace('closure-day-', ''));
}

test.describe('Closures room', () => {
  test.beforeEach(async ({ page }) => {
    await pinReportsClock(page);
    await page.goto('/pos/reports/closures');
    await expect(page.getByTestId('reports-closures')).toBeVisible();
  });

  test('day headings are newest first', async ({ page }) => {
    const days = await dayHeadings(page);
    await page.screenshot({ path: 'test-results/crd2-closures.png', fullPage: true });
    // The open session draws today's heading above its card; no closure is dated today.
    const today = storeDay(new Date(REPORTS_NOW));
    expect(days[0]).toBe(today);
    const closed = days.filter((day) => day !== today);
    expect(closed).toHaveLength(3);
    for (let i = 1; i < closed.length; i += 1) expect(closed[i - 1] > closed[i]).toBe(true);
    expect(closed).toEqual(closedDays(REPORTS_NOW));
    for (const day of closed) await expect(page.getByTestId(`closure-day-${day}`)).toBeVisible();
  });

  test('a row opens the closure panel', async ({ page }) => {
    await page.getByTestId('closure-row-demo-z-1').click();
    await expect(page.getByTestId('closure-panel')).toBeVisible();
    await expect(page.getByTestId('closure-panel-title')).toHaveText('Closure #14');
    await page.getByTestId('closure-panel-close').click();
    await expect(page.getByTestId('closure-panel')).toHaveCount(0);
  });

  test('an unavailable row does not open', async ({ page }) => {
    await expect(page.getByTestId('closure-unavailable-demo-z-4')).toBeVisible();
    // force: the row is disabled, so Playwright would otherwise wait for it to become enabled.
    await page.getByTestId('closure-row-demo-z-4').click({ force: true });
    await expect(page.getByTestId('closure-panel')).toHaveCount(0);
    await page.getByTestId('closure-row-demo-z-1').click();
    await expect(page.getByTestId('closure-panel-title')).toHaveText('Closure #14');
  });

  test('the Open filter disables Export CSV', async ({ page }) => {
    const exportButton = page.getByTestId('closures-export');
    await expect(exportButton).toBeEnabled();
    await page.getByTestId('closures-filter-open').click();
    await expect(exportButton).toBeDisabled();
    await page.getByTestId('closures-filter-all').click();
    await expect(exportButton).toBeEnabled();
  });

  test('Export CSV downloads the shown closures', async ({ page }) => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('closures-export').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^closures-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    const path = await download.path();
    // closuresCsv quotes every cell and joins CRLF lines, with no BOM (packages/pos/src/csv/csv.ts).
    const lines = (await readFile(path, 'utf8')).split('\r\n').filter((line) => line.length > 0);
    // The header names hold no commas, so splitting on ',' and unquoting is enough here.
    const header = lines[0].split(',').slice(0, 7).map((cell) => cell.replace(/^"|"$/g, ''));
    expect(header).toEqual(['Business day', 'Closure', 'Register', 'Store', 'Opened', 'Closed', 'Closer']);
    expect(lines).toHaveLength(1 + 5);
    expect(lines.slice(1).every((line) => line.includes('"Demo store"'))).toBe(true);
  });

  test('the crumbs switch between Sales and Closures', async ({ page }) => {
    await page.getByTestId('reports-back-sales').click();
    await expect(page.getByTestId('sales-room')).toBeVisible();
    await expect(page.getByTestId('reports-closures')).toHaveCount(0);
    await page.getByTestId('sales-no-register-closures').click();
    await expect(page.getByTestId('reports-closures')).toBeVisible();
    await expect(page.getByTestId('sales-room')).toHaveCount(0);
  });
});

test.describe('Closures room before opening hours', () => {
  test('a closure filed before 09:00 keeps its business day', async ({ page }) => {
    // 07:30 NZST on 15 June 2026 (UTC+12): nine hours earlier is the previous store day.
    const now = Date.parse('2026-06-14T19:30:00Z');
    await page.clock.setFixedTime(now);
    await page.goto('/pos/reports/closures');
    await expect(page.getByTestId('reports-closures')).toBeVisible();
    const days = await dayHeadings(page);
    expect(days[0]).toBe('2026-06-15');
    expect(days.slice(1)).toEqual(closedDays(now));
    await expect(page.getByTestId('closure-row-demo-z-1')).toContainText('09:00 → 17:30');
  });
});
