import { expect, test } from '@playwright/test';

let errors: string[] = [];
test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/products-screen');
  await expect(page.getByTestId('products-showing')).toBeVisible();
});
test.afterEach(() => { expect(errors).toEqual([]); });

test(`(TF1) at 1280 the footer opens with v2's "% Shop base" trigger before the count`, async ({ page }) => {
  const trigger = page.getByTestId('tax-based-on-trigger');
  await expect(trigger).toBeVisible();
  await expect(page.getByTestId('tax-based-on-value')).toHaveText('Shop base');
  await expect(page.getByTestId('tax-based-on-percent')).toBeVisible();
  await expect(trigger.locator('svg')).toHaveCount(1);
  await expect(trigger).not.toContainText('▼');
  const button = (await trigger.boundingBox())!;
  const count = (await page.getByTestId('products-showing').boundingBox())!;
  const card = (await page.getByTestId('products-card').boundingBox())!;
  expect(button.x + button.width).toBeLessThanOrEqual(count.x);
  expect(Math.abs(button.y + button.height / 2 - (count.y + count.height / 2))).toBeLessThanOrEqual(4);
  expect(button.x).toBeLessThan(card.x + 40);
  expect(button.height).toBeGreaterThanOrEqual(43);
  const footer = (await page.getByTestId('products-showing').locator('xpath=..').boundingBox())!;
  expect(Math.abs(footer.height - 48)).toBeLessThanOrEqual(1);
});

test('(TF2) opening the trigger shows the derivation and changes no price', async ({ page }) => {
  const rows = page.locator('[data-testid^="product-row-"]:visible');
  await expect(rows).toHaveCount(4);
  const before = await rows.allInnerTexts();
  await page.getByTestId('tax-based-on-trigger').click();
  const content = page.getByTestId('tax-based-on-content');
  await expect(content).toBeVisible();
  await expect(content).toContainText('Shop base');
  await expect(content).toContainText('MwSt');
  await page.keyboard.press('Escape');
  await expect(content).toBeHidden();
  expect(await rows.allInnerTexts()).toEqual(before);
});

test.describe('Phone', () => {
  test.use({ viewport: { width: 360, height: 800 } });
  test('(TF3) at 360 the trigger and the count share one line without overlap', async ({ page }) => {
    const trigger = page.getByTestId('tax-based-on-trigger');
    await expect(trigger).toBeVisible();
    const button = (await trigger.boundingBox())!;
    const count = (await page.getByTestId('products-showing').boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(count.x);
    expect(Math.abs(button.y + button.height / 2 - (count.y + count.height / 2))).toBeLessThanOrEqual(4);
    expect(button.height).toBeGreaterThanOrEqual(43);
    const footer = (await page.getByTestId('products-showing').locator('xpath=..').boundingBox())!;
    expect(Math.abs(footer.height - 56)).toBeLessThanOrEqual(1);
  });
});
