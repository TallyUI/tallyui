import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test('E1: adding another Shirt during removal leaves one new Shirt', async ({ page }) => {
  await page.goto('/pos/sale-charges?editor=popover&commit=close');
  const add = page.getByRole('button', { name: 'Add Shirt', exact: true });
  await add.click();
  await page.getByRole('button', { name: /^Shirt, .+, actions$/ }).click();
  const shirts = page.getByTestId('cart-line-row').filter({ has: page.getByText('Shirt', { exact: true }) });
  const original = await shirts.elementHandle();
  await page.evaluate(({ row, button }) => {
    row.querySelector<HTMLElement>('[data-testid="cart-line-remove"]')!.click();
    (button as HTMLElement).click();
  }, { row: original, button: await add.elementHandle() });
  await page.waitForFunction((row) => !row.isConnected, original);
  await expect(shirts).toHaveCount(1);
  await expect(shirts.getByTestId('quantity-popover-trigger-value')).toHaveText('1');
});

test('E2: Checkout during removal charges only the Mug', async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add Mug' }).click();
  await page.getByRole('button', { name: /^Shirt, .+, actions$/ }).click();
  const shirt = page.getByTestId('cart-line-row').filter({ has: page.getByText('Shirt', { exact: true }) });
  const checkout = page.getByRole('button', { name: /^Checkout/ });
  await page.evaluate(({ row, button }) => {
    row.querySelector<HTMLElement>('[data-testid="cart-line-remove"]')!.click();
    (button as HTMLElement).click();
  }, { row: await shirt.elementHandle(), button: await checkout.elementHandle() });
  const cart = page.getByTestId('sale-charges-cart');
  await expect(cart.getByText('Mug', { exact: true })).toBeVisible();
  await expect(cart.getByText('Shirt', { exact: true })).toHaveCount(0);
  await expect(cart.getByTestId('tender-ledger-remaining')).toHaveText('€10.00');
});

test('E3: the Shirt stays mounted during the sweep and then goes', async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add Mug' }).click();
  await page.getByRole('button', { name: /^Shirt, .+, actions$/ }).click();
  const shirt = page.getByTestId('cart-line-row').filter({ has: page.getByText('Shirt', { exact: true }) });
  await shirt.getByTestId('cart-line-remove').click();
  const start = await page.evaluate(() => performance.now());
  await page.waitForFunction((then) => performance.now() - then >= 60, start);
  expect(await shirt.count()).toBe(1);
  await expect(shirt).toHaveCount(0);
});
