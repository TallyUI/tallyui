import { expect, test } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

for (const [width, height] of [[1280, 800], [360, 640]]) {
  for (const id of ['sales-filter-cashier', 'sales-filter-status', 'sales-filter-register', 'hero-compare']) {
    test(`${width}x${height}: ${id} floats without moving the hero or orders and restores focus`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await pinReportsClock(page);
      await page.goto('/pos/reports/sales');
      const chip = page.getByTestId(id);
      const menu = page.getByTestId(`${id}-menu`);
      const orders = page.getByTestId('card-orders');
      const hero = page.getByTestId('sales-hero');
      await chip.scrollIntoViewIfNeeded();
      const ordersY = (await orders.boundingBox())!.y;
      const heroY = (await hero.boundingBox())!.y;
      await chip.click();
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('radio', { checked: true })).toBeFocused();
      await testInfo.attach(`reports-chip-popover-${width}-${id}.png`, {
        body: await page.screenshot(), contentType: 'image/png',
      });
      expect((await orders.boundingBox())!.y).toBeCloseTo(ordersY, 0);
      expect((await hero.boundingBox())!.y).toBeCloseTo(heroY, 0);

      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(chip).toBeFocused();
      await chip.click();
      await menu.getByRole('radio').first().click();
      await expect(menu).toBeHidden();
      await expect(chip).toBeFocused();
    });
  }
}
