import { test, expect } from '@playwright/test';

test('the open-sales list shows v2 rows over the cart at 1280x800', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/open-sale-tabs');
  const strip = page.getByTestId('open-sale-tabs').first();
  const count = strip.getByTestId('open-sales-count');
  await count.click();
  const list = page.getByTestId('open-sales-list');
  await expect(list).toBeVisible();
  await expect(page.getByTestId('open-sales-title')).toHaveText('Open sales');
  await expect(list.locator('[data-testid^="open-sales-row-"]')).toHaveCount(5);
  await expect(page.getByTestId('open-sales-row-3')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('open-sales-row-3')).toBeFocused();
  await expect(page.getByTestId('open-sales-items-4')).toHaveText('3 items · T-shirt ×2, Cap, Socks ×3');
  await expect(page.getByTestId('open-sales-name-3')).toHaveText('Guest');
  await expect(page.getByTestId('open-sales-amount-1')).toHaveText('$16.83');
  const older = page.getByTestId('open-sales-age-1');
  const newer = page.getByTestId('open-sales-age-2');
  await expect(older).toHaveText('5 h');
  await expect(newer).toHaveText('20 min');
  const newerColor = await newer.evaluate((node) => getComputedStyle(node).color);
  await expect(older).not.toHaveCSS('color', newerColor);
  await expect(older).toHaveCSS('font-weight', '600');
  await expect(page.getByTestId('open-sales-chip-4')).toContainText('Partly paid');
  await expect(page.getByTestId('open-sales-chip-5')).toContainText('Paid · awaiting store');

  const cart = page.getByTestId('open-sale-tabs-cart');
  const cartBox = (await cart.boundingBox())!;
  const listBox = (await list.boundingBox())!;
  expect(listBox.x).toBeGreaterThanOrEqual(cartBox.x - 1);
  expect(listBox.y).toBeGreaterThanOrEqual(cartBox.y - 1);
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(cartBox.x + cartBox.width + 1);
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(cartBox.y + cartBox.height + 1);
  await cart.locator('..').screenshot({ path: testInfo.outputPath('open-sales-list-1280.png') });

  await page.getByTestId('open-sales-row-1').click();
  await expect(list).toBeHidden();
  await expect(strip.getByTestId('open-sale-tab-1')).toHaveAttribute('aria-selected', 'true');
  await count.click();
  await page.getByTestId('open-sales-close').click();
  await expect(list).toBeHidden();
});
