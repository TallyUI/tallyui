// Guard R8a/R8g parity: Order details shows Tax exempt and Custom fields,
// both Paid in flows show a keypad, and wide tender keeps the cart lines read-only.
import { expect, test, type Locator } from '@playwright/test';
import { parityShot } from './parity-shot';

const SHOTS = 'docs/v2-parity/screens/tallyui/demo-v2-switches';

// The sheet is still sliding in, so both boxes must come from one frame.
async function voidAndClose(footer: Locator) {
  await expect(footer.getByTestId('sale-note-void')).toBeVisible();
  await expect(footer.getByTestId('order-note-close')).toBeVisible();
  return footer.evaluate((element) => {
    const voidRect = element.querySelector('[data-testid="sale-note-void"]')!.getBoundingClientRect();
    const closeRect = element.querySelector('[data-testid="order-note-close"]')!.getBoundingClientRect();
    return {
      voidBox: { x: voidRect.x, y: voidRect.y, width: voidRect.width, height: voidRect.height },
      closeBox: { x: closeRect.x, y: closeRect.y, width: closeRect.width, height: closeRect.height },
    };
  });
}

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
  await page.goto('/pos/register/panel?dialog=1');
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

test('S5: Order details has Form and JSON tabs; JSON shows the order, Form brings the note back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const colorScheme of ['light', 'dark'] as const) {
    // The scheme is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/sale-note');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').click();
    const form = page.getByTestId('order-note-tabs-panel-form');
    await expect(page.getByTestId('order-note-tabs-tab-form')).toHaveAttribute('aria-selected', 'true');
    await expect(form.getByTestId('order-note-input')).toBeVisible();
    await page.getByTestId('order-note-tabs-tab-json').click();
    await page.getByTestId('order-note-tabs-json-toggle-root.lineItems').click();
    await page.getByTestId('order-note-tabs-json-toggle-root.lineItems.0').click();
    await expect(page.getByTestId('order-note-tabs-panel-json').getByText('"Shirt"').first()).toBeVisible();
    await expect(form.getByTestId('order-note-input')).toBeHidden();
    await page.getByTestId('order-note-tabs-tab-form').click();
    await expect(form.getByTestId('order-note-input')).toBeVisible();
    await expect(page.getByTestId('order-note-close')).toBeVisible();
    // The sheet's slide-in is not a Web Animation, so there is nothing to wait on.
    await page.waitForTimeout(400);
    await page.screenshot({ path: parityShot(`${SHOTS}/tallyui-note-sheet-json-${colorScheme}.jpg`), type: 'jpeg', quality: 70 });
  }
});

test('S6: Order details has Print beside Close; Print closes the sheet and hands off to the host', async ({ page }) => {
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  const footer = page.getByTestId('order-note-footer');
  await expect(footer.getByTestId('order-note-close')).toBeVisible();
  await expect(footer.getByTestId('order-note-print')).toBeVisible();
  await footer.getByTestId('order-note-print').click();
  await expect(page.getByTestId('order-note-sheet')).toBeHidden();
  await expect(page.getByTestId('sale-note-print-requested')).toBeVisible();
});

test("S6b: Order details leads its footer with v2's outlined red Void, left of Close at Close's 44 px height; it hands off to the host", async ({ page }) => {
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  const footer = page.getByTestId('order-note-footer');
  const voidButton = footer.getByTestId('sale-note-void');
  await expect(voidButton).toBeVisible();
  await expect(voidButton).toHaveText('Void');
  const { voidBox, closeBox } = await voidAndClose(footer);
  expect(Math.abs(voidBox.height - closeBox.height)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(voidBox.height - 44)).toBeLessThanOrEqual(0.5);
  expect(voidBox.x).toBeLessThan(closeBox.x);
  await expect(voidButton).toHaveCSS('border-top-width', '1px');
  await voidButton.click();
  await expect(page.getByTestId('sale-note-void-requested')).toBeVisible();
});

test("S6c: on a phone Void runs full width at Close's height, as v2's phone DialogFooter", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  const footer = page.getByTestId('order-note-footer');
  const { voidBox, closeBox } = await voidAndClose(footer);
  expect(Math.abs(voidBox.width - closeBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(voidBox.x - closeBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(voidBox.height - closeBox.height)).toBeLessThanOrEqual(0.5);
});

test("S7: the cart foot's ⋮ and Checkout sit 8 px apart, as v2's sale-wide", async ({ page }) => {
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const more = (await page.getByTestId('cart-foot-more').boundingBox())!;
  const checkout = (await page.getByTestId('cart-checkout').boundingBox())!;
  expect(Math.abs(checkout.x - (more.x + more.width) - 8)).toBeLessThanOrEqual(1);
});

test("S8: Order details keys are v2's muted 13 px regular property keys", async ({ page }) => {
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  const taxRow = page.getByTestId('order-tax-exempt-row');
  const hint = taxRow.getByText('Removes all tax from this order, including fees and shipping.', { exact: true });
  const title = page.getByTestId('order-note-sheet').getByText('Order details', { exact: true });
  const hintColor = await hint.evaluate(el => getComputedStyle(el).color);
  const titleColor = await title.evaluate(el => getComputedStyle(el).color);
  for (const key of [page.getByTestId('order-note-row').getByText('Customer note', { exact: true }), taxRow.getByText('Tax exempt', { exact: true })]) {
    await expect(key).toHaveCSS('font-weight', '400');
    expect(await key.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(13, 1);
    const color = await key.evaluate(el => getComputedStyle(el).color);
    expect(color).toBe(hintColor);
    expect(color).not.toBe(titleColor);
  }
});
