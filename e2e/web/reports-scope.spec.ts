import { expect, test } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

for (const { width, height } of [{ width: 1280, height: 800 }, { width: 360, height: 640 }]) {
  test(`Sales scope picks the register above the device card at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await pinReportsClock(page);
    await page.goto('/pos/reports/sales');
    const scope = page.getByTestId('sales-scope');
    await expect(scope).toHaveText('Demo store · All registers');
    const title = await scope.boundingBox();
    const card = await page.getByTestId('sales-no-register').boundingBox();
    expect(title).not.toBeNull();
    expect(card).not.toBeNull();
    expect(title!.y + title!.height).toBeLessThan(card!.y);
    await expect(page.getByTestId('sales-filter-register')).toHaveCount(0);
    await expect(page.getByTestId('reports-to-closures')).toHaveCount(0);

    await scope.click();
    await page.getByTestId('sales-scope-option-r1').click();
    await expect(scope).toHaveText('Demo store · Front counter');
  });
}
