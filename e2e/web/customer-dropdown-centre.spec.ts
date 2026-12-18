import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

// WCPOS v2's customer panel is centred under the chip (docs/v2-parity/screens/v2/customer.jpg); collision handling keeps it on screen.
test('the customer search panel opens centred under the chip, inside the window', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const chip = page.getByTestId('customer-dropdown-chip');
  await chip.click();
  const panel = page.getByTestId('customer-dropdown');
  await expect(panel).toBeVisible();
  const chipBox = (await chip.boundingBox())!;
  const panelBox = (await panel.boundingBox())!;
  expect(Math.abs((panelBox.x + panelBox.width / 2) - (chipBox.x + chipBox.width / 2))).toBeLessThanOrEqual(2);
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(1280);
});

test('at 360 px the centred panel is kept inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/pos/customer-dropdown');
  await page.getByTestId('customer-dropdown-chip').click();
  const panelBox = (await page.getByTestId('customer-dropdown').boundingBox())!;
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(360);
});
