import { expect, test } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

for (const { width, height } of [{ width: 1280, height: 800 }, { width: 360, height: 640 }, { width: 390, height: 844 }]) {
  test(`No register card spans the filters and opens Closures at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await pinReportsClock(page);
    await page.goto('/pos/reports/sales');
    await expect(page.getByTestId('sales-room')).toBeVisible();
    await expect(page.getByTestId('sales-no-register-title')).toHaveText('No register on this device');

    const card = await page.getByTestId('sales-no-register').boundingBox();
    const filters = await page.getByTestId('sales-filters').boundingBox();
    expect(card).not.toBeNull();
    expect(filters).not.toBeNull();
    expect(card!.y + card!.height).toBeLessThan(filters!.y);
    expect(Math.abs(card!.x - filters!.x)).toBeLessThanOrEqual(2);
    expect(Math.abs((card!.x + card!.width) - (filters!.x + filters!.width))).toBeLessThanOrEqual(2);

    const chevron = await page.getByTestId('sales-no-register-closures').boundingBox();
    expect(chevron).not.toBeNull();
    expect(chevron!.width).toBeGreaterThanOrEqual(44);
    expect(chevron!.height).toBeGreaterThanOrEqual(44);
    expect(chevron!.y + chevron!.height).toBeLessThanOrEqual(height);
    if (width === 1280) {
      // v2's wide till strip: the title takes the free width, so the › sits at the card's right padding.
      expect(Math.abs((card!.x + card!.width - 16) - (chevron!.x + chevron!.width))).toBeLessThanOrEqual(1);
    }

    await page.getByTestId('sales-no-register-closures').click();
    await expect(page.getByTestId('reports-closures')).toBeVisible();
  });
}
