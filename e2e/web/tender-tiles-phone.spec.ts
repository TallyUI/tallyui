import { test, expect, type Page } from '@playwright/test';

async function openCheckout(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/pos/split-sale?offline=1');
  await page.getByTestId('product-tile-Shirt').click();
  if (width < 768) await page.getByText('Cart', { exact: true }).first().click();
  await page.getByTestId('cart-checkout').click();
}

test('two tiles a row on a phone at 390x844, captions on two lines at most', async ({ page }) => {
  await openCheckout(page, 390, 844);
  const grid = (await page.getByTestId('tender-methods').boundingBox())!;
  const cash = (await page.getByTestId('tender-method-cash').boundingBox())!;
  expect(cash.width).toBeGreaterThanOrEqual((grid.width - 8) / 2 - 2);
  expect(cash.width).toBeLessThanOrEqual((grid.width - 8) / 2 + 2);
  const line = (await page.getByTestId('tender-method-cash-sent-later').getByText('Sent when back online').boundingBox())!;
  expect(line.height).toBeLessThanOrEqual(34);
});

test('five tiles a row at 1280x800', async ({ page }) => {
  await openCheckout(page, 1280, 800);
  const grid = (await page.getByTestId('tender-methods').boundingBox())!;
  const cash = (await page.getByTestId('tender-method-cash').boundingBox())!;
  expect(cash.width).toBeLessThanOrEqual((grid.width - 4 * 8) / 5 + 2);
});

test('three tiles a row in the 768x1024 split, captions on two lines at most', async ({ page }) => {
  await openCheckout(page, 768, 1024);
  // Wait for tenderTileColumns to drop from five columns on first paint to three once onLayout reports the grid width.
  await expect.poll(async () => {
    const grid = (await page.getByTestId('tender-methods').boundingBox())!;
    const cash = (await page.getByTestId('tender-method-cash').boundingBox())!;
    return cash.width - ((grid.width - 2 * 8) / 3 - 2);
  }).toBeGreaterThanOrEqual(0);
  const line = (await page.getByTestId('tender-method-cash-sent-later').getByText('Sent when back online').boundingBox())!;
  expect(line.height).toBeLessThanOrEqual(34);
});
