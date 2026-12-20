import { test, expect } from '@playwright/test';

test('(KF-E1) Open register stays on screen and close to the keypad', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/pos/register/open');
  await expect(page.getByTestId('open-register-card')).toBeVisible();
  await expect(page.getByTestId('open-register-chip-last')).toBeVisible();
  const key = page.getByTestId('open-register-keypad-key-1');
  const button = page.getByTestId('open-register-button');
  await expect(async () => {
    const box = (await button.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }).toPass();

  await page.setViewportSize({ width: 1280, height: 1100 });
  await expect(async () => {
    expect(Math.abs((await key.boundingBox())!.height - 64)).toBeLessThanOrEqual(0.5);
    const pad = (await page.getByTestId('open-register-keypad').boundingBox())!;
    expect(Math.abs((await button.boundingBox())!.y - (pad.y + pad.height))).toBeLessThanOrEqual(60);
  }).toPass();
});

test('(KF-E2) the inline Paid in keypad leaves room for confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/pos/register/panel?inline=1');
  await expect(page.getByTestId('register-panel')).toBeVisible();
  await page.getByTestId('register-panel-paid-in').click();
  await expect(page.getByTestId('movement-amount')).toBeFocused();
  const key = page.getByTestId('movement-keypad-key-1');
  await expect(async () => {
    const box = (await page.getByTestId('movement-confirm').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }).toPass();

  await page.setViewportSize({ width: 1280, height: 1100 });
  await expect(async () => {
    expect(Math.abs((await key.boundingBox())!.height - 64)).toBeLessThanOrEqual(0.5);
  }).toPass();
});

test('(KF-E3) the cash keypad grows with the wide sale tender pane', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/pos/wide-sale');
  await page.getByTestId('category-tile-all').click();
  await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
  await page.getByTestId('product-tile-Shirt').click();
  await page.getByTestId('cart-checkout').click();
  await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
  await page.getByTestId('tender-method-cash').click();
  const key = page.getByTestId('tender-keypad-key-1');
  await expect(async () => {
    const { height } = (await key.boundingBox())!;
    expect(height).toBeGreaterThanOrEqual(44);
    expect(height).toBeLessThan(64);
  }).toPass();

  await page.setViewportSize({ width: 1280, height: 1200 });
  await expect(async () => {
    expect(Math.abs((await key.boundingBox())!.height - 64)).toBeLessThanOrEqual(0.5);
    for (const id of ['tender-take', 'tender-complete']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(1200);
    }
  }).toPass();
});

test('(KF-E5) the Paid in dialog keeps confirmation on screen in a short window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await page.goto('/pos/register/movement');
  await page.getByTestId('open-paid-in').click();
  await expect(async () => {
    const box = (await page.getByTestId('movement-confirm').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(650);
    expect((await page.getByTestId('movement-sheet').boundingBox())!.y).toBeGreaterThanOrEqual(0);
  }).toPass();
});
