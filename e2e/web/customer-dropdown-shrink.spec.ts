import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 360, height: 640 } });

test('a long customer name truncates, keeping the address pin clear of the + beside it', async ({ page }) => {
  const name = 'Priya Shah-Ramaswamy Venkataraman-Krishnamurthy';
  await page.goto('/pos/customer-dropdown');
  const chip = page.getByTestId('customer-dropdown-chip');
  await chip.click();
  await page.getByTestId('customer-dropdown-search').fill('priya');
  await page.getByTestId('customer-dropdown-option-priya').click();
  await expect(chip).toHaveAccessibleName(`Customer: ${name}`);

  const pin = page.getByTestId('customer-dropdown-address');
  await expect(chip).toBeVisible();
  await expect(pin).toBeVisible();
  const chipBox = (await chip.boundingBox())!;
  const pinBox = (await pin.boundingBox())!;
  const add = (await page.getByTestId('customer-dropdown-demo-add').boundingBox())!;
  expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(add.x);
  expect(add.x + add.width).toBeLessThanOrEqual(360);
  const settings = (await page.getByTestId('customer-dropdown-demo-settings').boundingBox())!;
  expect(add.x + add.width).toBeLessThanOrEqual(settings.x);
  expect(settings.x + settings.width).toBeLessThanOrEqual(360);
  expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(360);
  expect(pinBox.x).toBeGreaterThanOrEqual(chipBox.x + chipBox.width - 1);

  // Exact text inside the chip selects the name's own Text element, not the avatar or trigger.
  const nameText = chip.getByText(name, { exact: true });
  expect(await nameText.evaluate((element) => element.clientWidth)).toBeGreaterThan(40);
  expect(await nameText.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});
