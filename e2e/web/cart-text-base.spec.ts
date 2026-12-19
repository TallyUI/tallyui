import { test, expect } from '@playwright/test';

test('a four-figure line keeps 8 px between Price and Total', async ({ page }) => {
  for (const url of [
    '/pos/sale-charges?editor=popover&commit=close&cartWidth=480&dense=1',
    '/pos/sale-charges?editor=popover&commit=close&dense=1',
  ]) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(url);
    await page.getByRole('button', { name: 'Add Ajax Full-Zip Sweatshirt', exact: true }).click();
    const block = page.getByTestId('cart-line-block').first();
    const price = block.getByTestId('price-popover-trigger-value');
    const total = block.getByTestId('cart-line-total').getByText(/^€/);
    await expect(price).toBeVisible();
    await expect(total).toBeVisible();
    const priceBox = (await price.boundingBox())!;
    const totalBox = (await total.boundingBox())!;
    expect(totalBox.x - (priceBox.x + priceBox.width)).toBeGreaterThanOrEqual(8);
  }
});

test('a discounted cart line fits at body size in the 480 px wide cart', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close&cartWidth=480&dense=1');
  await page.getByRole('button', { name: 'Add Ajax Full-Zip Sweatshirt', exact: true }).click();
  const block = page.getByTestId('cart-line-block').first();
  const struck = block.getByText('€1,249.00', { exact: true });
  await expect(struck).toBeVisible();
  await block.getByTestId('price-popover-trigger').click();
  await page.getByTestId('price-discount-10').click();
  await page.getByTestId('price-popover-done').click();
  await expect(page.getByTestId('price-popover')).toBeHidden();

  const name = block.getByText('Ajax Full-Zip Sweatshirt', { exact: true });
  const total = block.getByTestId('cart-line-total').getByText(/^€/);
  for (const cell of [name, total]) {
    await expect(cell).toHaveCSS('font-size', '14px');
    expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await cell.boundingBox())!.height).toBeLessThanOrEqual(19.9);
  }
  await expect(struck).toBeVisible();
  await expect(struck).toHaveCSS('font-size', '14px');
  expect(await struck.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Main measured 82.56 px on 19 Dec 2026 with text-sm. The struck line's leading-tight holds that height.
  expect((await block.boundingBox())!.height).toBeLessThanOrEqual(82.6);
  await block.screenshot({ path: testInfo.outputPath('cart-dense-1280.png') });
  await testInfo.attach('cart-dense-1280', { path: testInfo.outputPath('cart-dense-1280.png'), contentType: 'image/png' });
});

test('a sale-priced cart line fits at body size on a 360 px phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close&dense=1');
  await page.getByRole('button', { name: 'Add Ajax Full-Zip Sweatshirt', exact: true }).click();
  const block = page.getByTestId('cart-line-block').first();
  const name = block.getByText('Ajax Full-Zip Sweatshirt', { exact: true });
  const total = block.getByTestId('cart-line-total').getByText(/^€/);
  for (const cell of [name, total]) {
    await expect(cell).toHaveCSS('font-size', '14px');
    expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await cell.boundingBox())!.height).toBeLessThanOrEqual(19.9);
  }
  // Main measured 65 px at 360. The 44 px quantity trigger sets the row height.
  expect((await block.boundingBox())!.height).toBeLessThanOrEqual(65.5);
  await block.screenshot({ path: testInfo.outputPath('cart-dense-360.png') });
  await testInfo.attach('cart-dense-360', { path: testInfo.outputPath('cart-dense-360.png'), contentType: 'image/png' });
});
