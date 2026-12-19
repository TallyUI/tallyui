import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

// v2 parity: the Sales hero chart is 224 px (h-56) and the report cards use v2's type ladder
// (card name and figure at body size, figure semibold and tabular; stat value body regular tabular, label smaller).
type Type = { fontSize: number; fontWeight: number; fontVariantNumeric: string };

const typeOf = (locator: Locator): Promise<Type> => locator.evaluate((el) => {
  const style = getComputedStyle(el);
  return { fontSize: parseFloat(style.fontSize), fontWeight: Number(style.fontWeight), fontVariantNumeric: style.fontVariantNumeric };
});

async function measure(page: Page, testInfo: TestInfo, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await pinReportsClock(page);
  await page.goto('/pos/reports/sales');
  await expect(page.getByTestId('sales-room')).toBeVisible();

  const chart = page.getByTestId('hero-chart');
  await chart.scrollIntoViewIfNeeded();
  const chartBox = await chart.boundingBox();
  expect(chartBox).not.toBeNull();

  const card = page.getByTestId('card-orders');
  await card.scrollIntoViewIfNeeded();
  const figure = await typeOf(page.getByTestId('card-orders-figure'));
  const name = await typeOf(card.getByText('Orders', { exact: true }).first());
  const statValue = page.getByTestId('card-orders-median');
  await statValue.scrollIntoViewIfNeeded();
  const stat = await typeOf(statValue);
  const statLabel = await typeOf(card.getByText('Median', { exact: true }));

  const numbers = { chartHeight: chartBox?.height, figure, name, stat, statLabel };
  await testInfo.attach(`reports-type-${width}.json`, { body: JSON.stringify(numbers, null, 2), contentType: 'application/json' });
  await page.screenshot({ path: testInfo.outputPath(`reports-type-${width}.png`), fullPage: true });
  return { chartHeight: chartBox?.height ?? 0, figure, name, stat, statLabel };
}

for (const [width, height] of [[1280, 800], [360, 740]] as const) {
  test(`${width}x${height}: hero chart is 224 px and the cards use v2's type sizes`, async ({ page }, testInfo) => {
    const { chartHeight, figure, name, stat, statLabel } = await measure(page, testInfo, width, height);
    expect(Math.abs(chartHeight - 224)).toBeLessThanOrEqual(1);

    expect(figure.fontSize).toBe(name.fontSize);
    expect(figure.fontWeight).toBeGreaterThanOrEqual(600);
    expect(figure.fontVariantNumeric).toContain('tabular-nums');

    expect(stat.fontSize).toBe(figure.fontSize);
    expect(stat.fontWeight).toBeLessThan(500);
    expect(stat.fontVariantNumeric).toContain('tabular-nums');
    expect(statLabel.fontSize).toBeLessThan(stat.fontSize);
  });
}
