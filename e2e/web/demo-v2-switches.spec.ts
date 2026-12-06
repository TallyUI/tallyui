// Guard R8a/R8g parity: Order details shows Tax exempt and Custom fields,
// both Paid in flows show a keypad, and wide tender keeps the cart lines read-only.
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

test('S1: Order details shows Tax exempt and Custom fields', async ({ page }) => {
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  await page.getByRole('menuitem', { name: 'Order details' }).click();
  const taxExempt = page.getByTestId('order-tax-exempt-switch');
  await expect(taxExempt).toBeVisible();
  await expect(page.getByTestId('order-custom-fields')).toBeVisible();
  await taxExempt.click();
  await expect(taxExempt).toHaveAttribute('aria-checked', 'true');
});

test('S2: the movement sheet keypad enters a Paid in amount', async ({ page }) => {
  await page.goto('/pos/register/movement');
  await page.getByTestId('open-paid-in').click();
  const keypad = page.getByTestId('movement-keypad');
  await expect(keypad).toBeVisible();
  await keypad.getByRole('button', { name: '1', exact: true }).click();
  await keypad.getByRole('button', { name: '2', exact: true }).click();
  await expect(page.getByTestId('movement-amount')).toHaveValue('12');
});

test('S3: Paid in from the register panel shows the movement keypad', async ({ page }) => {
  await page.goto('/pos/register/panel');
  await expect(page.getByTestId('register-panel')).toBeVisible();
  await page.getByTestId('register-panel-paid-in').click();
  await expect(page.getByTestId('movement-keypad')).toBeVisible();
});

test('S4: wide tender keeps the Shirt line but removes editing controls', async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const cart = page.getByTestId('sale-charges-cart');
  await expect(page.getByRole('button', { name: 'Edit total of Shirt', exact: true })).not.toHaveCount(0);
  await page.getByRole('button', { name: /^Checkout/ }).click();
  await expect(cart).toBeVisible();
  await expect(cart.getByRole('button', { name: 'Edit total of Shirt', exact: true })).toHaveCount(0);
  await expect(cart.getByRole('button', { name: 'Remove Shirt' })).toHaveCount(0);
  await expect(cart.getByRole('button', { name: 'Order discount', exact: true })).toHaveCount(0);
  await expect(cart.getByRole('button', { name: 'Add charge', exact: true })).toHaveCount(0);
  await expect(cart.getByText('Shirt', { exact: true })).toBeVisible();
});
