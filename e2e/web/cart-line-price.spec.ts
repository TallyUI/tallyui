import { test, expect, type Locator } from '@playwright/test';

const SUBPIXEL = 1;

const prices = [{ typed: '1299', text: '€1,299.00' }, { typed: '123456', text: '€123,456.00' }];

for (const { typed, text } of prices) {
  test(`a ${text} price stays inside the cart line's Price cell on one line`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    const trigger = page.getByTestId('price-popover-trigger');
    await trigger.click();
    await expect(page.getByTestId('price-popover')).toBeVisible();
    await page.keyboard.type(typed);
    await page.getByTestId('price-popover-done').click();
    await expect(page.getByTestId('price-popover')).toBeHidden();
    const value = page.getByTestId('price-popover-trigger-value');
    await expect(value).toHaveText(text);
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    const box = (await trigger.boundingBox())!;
    const cell = (await page.getByTestId('cart-line-price').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(cell.x - SUBPIXEL);
    expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width + SUBPIXEL);
    expect((await value.boundingBox())!.height).toBeLessThanOrEqual(21);
    await testInfo.attach(`cart-wide-${typed}`, {
      body: await page.getByTestId('cart-line-block').first().screenshot(), contentType: 'image/png',
    });
  });
}

for (const { typed, text } of prices) {
  test(`a 300 px cart shows both ${text} and the full item name`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges?editor=popover&commit=close&cartWidth=300');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: /^Price$/i })).toBeVisible();
    await page.getByTestId('price-popover-trigger').click();
    await expect(page.getByTestId('price-popover')).toBeVisible();
    await page.keyboard.type(typed);
    await page.getByTestId('price-popover-done').click();
    await expect(page.getByTestId('price-popover')).toBeHidden();
    const value = page.getByTestId('price-popover-trigger-value');
    await expect(value).toHaveText(text);
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    const name = page.getByTestId('cart-line-block').getByText('Shirt', { exact: true });
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await name.boundingBox())!.width).toBeGreaterThanOrEqual(36);
    const cell = (await page.getByTestId('cart-line-price').boundingBox())!;
    const frame = (await page.getByTestId('sale-charges-cart-frame').boundingBox())!;
    expect(cell.x + cell.width).toBeLessThanOrEqual(frame.x + frame.width);
    await testInfo.attach(`cart-narrow-${typed}`, {
      body: await page.getByTestId('cart-line-block').first().screenshot(), contentType: 'image/png',
    });
  });
}

test('a €12.50 price is not truncated', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const value = page.getByTestId('price-popover-trigger-value');
  await expect(value).toHaveText('€12.50');
  expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

const glyphRight = (l: Locator) => l.evaluate((el) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  return r.getBoundingClientRect().right;
});

test('the struck and popover prices end under the Price head at a 300 px cart', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close&cartWidth=300');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByRole('button', { name: 'Add Mug', exact: true }).click();
  for (const [index, digits] of ['123456', '5'].entries()) {
    await page.getByTestId('price-popover-trigger').nth(index).click();
    await expect(page.getByTestId('price-popover')).toBeVisible();
    await page.keyboard.type(digits);
    await page.getByTestId('price-popover-done').click();
    await expect(page.getByTestId('price-popover')).toBeHidden();
  }
  const mug = page.getByTestId('cart-line-price').nth(1);
  const struck = await glyphRight(mug.getByLabel(/^Regular price/));
  const value = await glyphRight(mug.getByTestId('price-popover-trigger-value'));
  const head = await glyphRight(page.getByRole('columnheader', { name: /^Price$/i }).getByText(/^Price$/i));
  expect(Math.abs(struck - value)).toBeLessThanOrEqual(1);
  expect(Math.abs(struck - head)).toBeLessThanOrEqual(1);
  expect(Math.abs(value - head)).toBeLessThanOrEqual(1);
});

test('the plain price ends under the Price head at a 300 px cart', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges?cartWidth=300');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const plain = await glyphRight(page.getByTestId('cart-line-price').getByText(/€/).last());
  const head = await glyphRight(page.getByRole('columnheader', { name: /^Price$/i }).getByText(/^Price$/i));
  expect(Math.abs(plain - head)).toBeLessThanOrEqual(1);
});
