import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

// #2161: v2's ScopeRow regions. Wide: period, chips and actions on one line. Phone: actions on the period's line.
const IDS = ['sales-filters', 'sales-filter-period', 'sales-filters-actions', 'sales-filter-status', 'sales-filter-cashier', 'sales-filter-register'];
type Box = { x: number; y: number; width: number; height: number };

async function measure(page: Page, testInfo: TestInfo, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await pinReportsClock(page);
  await page.goto('/pos/reports/sales');
  await expect(page.getByTestId('sales-room')).toBeVisible();
  const boxes: Record<string, Box> = {};
  for (const id of IDS) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    boxes[id] = box as Box;
  }
  await testInfo.attach(`sales-filters-${width}.json`, { body: JSON.stringify(boxes, null, 2), contentType: 'application/json' });
  await testInfo.attach(`sales-filters-${width}.png`, { body: await page.getByTestId('sales-filters').screenshot(), contentType: 'image/png' });
  const right = (box: Box) => box.x + box.width;
  return { boxes, right, bar: boxes['sales-filters'], period: boxes['sales-filter-period'], actions: boxes['sales-filters-actions'],
    chips: [boxes['sales-filter-status'], boxes['sales-filter-cashier'], boxes['sales-filter-register']] };
}

test.describe('Sales filters bar regions', () => {
  test('1280x800: period, chips and actions share one line, actions at the right', async ({ page }, testInfo) => {
    const { right, bar, period, actions, chips } = await measure(page, testInfo, 1280, 800);
    for (const box of [actions, ...chips]) expect(Math.abs(box.y - period.y)).toBeLessThanOrEqual(4);
    expect(Math.abs(right(actions) - right(bar))).toBeLessThanOrEqual(2);
    for (const chip of chips) expect(chip.x).toBeGreaterThan(right(period));
  });

  test('360x640: actions stay on the period line, chips go below', async ({ page }, testInfo) => {
    const { right, bar, period, actions, chips } = await measure(page, testInfo, 360, 640);
    expect(Math.abs(actions.y - period.y)).toBeLessThanOrEqual(4);
    expect(Math.abs(right(actions) - right(bar))).toBeLessThanOrEqual(2);
    for (const chip of chips) expect(chip.y).toBeGreaterThanOrEqual(period.y + period.height);
    for (const box of [period, actions, ...chips]) expect(right(box)).toBeLessThanOrEqual(right(bar) + 1);
  });
});
