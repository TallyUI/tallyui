import { test, expect, type Locator, type Page } from '@playwright/test';

const sizes = [
  { width: 360, height: 640 },
  { width: 1280, height: 800 },
];

/** A formatted amount ("€12.50") in minor units. */
const minor = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100);

/** The amount printed beside a label in the cart's rows (a CartTotal row, or a CartLine's name and its total). */
async function amountBeside(label: Locator) {
  return minor(await label.locator('xpath=following-sibling::*[1]').innerText());
}

const NAME_LABEL = { Fee: 'Fee Name', Shipping: 'Shipping Method Title', 'Custom item': 'Name' } as const;

async function addCharge(page: Page, kind: 'Fee' | 'Shipping' | 'Custom item', name: string, amount: string, noTax = false) {
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  const form = page.getByTestId('charge-form');
  await form.getByRole('button', { name: kind, exact: true }).click();
  await form.getByRole('textbox', { name: NAME_LABEL[kind], exact: true }).fill(name);
  await form.getByRole('textbox', { name: 'Amount' }).fill(amount);
  if (noTax) await form.getByRole('switch', { name: 'No tax' }).click();
  await form.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(form).toHaveCount(0);
}

test.describe('Cart charges (order.create 5)', () => {
  for (const size of sizes) {
    test(`adds a fee, shipping and a custom item, removes the fee, and prints shipping on the receipt at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/pos/sale-charges');

      await page.getByRole('button', { name: 'Add Shirt' }).click();
      await addCharge(page, 'Fee', 'Bag', '0.20');
      await addCharge(page, 'Shipping', 'Delivery', '5.00');
      await addCharge(page, 'Custom item', 'Gift wrap', '3.00', true);

      await expect(page.getByTestId('cart-fee-0')).toContainText('Bag');
      await expect(page.getByTestId('cart-fee-0')).toContainText('€0.20');
      await expect(page.getByTestId('cart-shipping-0')).toContainText('Delivery');
      await expect(page.getByTestId('cart-shipping-0')).toContainText('€5.00');
      await expect(page.getByText('Gift wrap', { exact: true })).toBeVisible();

      // Total = the product's line + 0.20 + 5.00 + 3.00 + the tax rows the footer shows (prices exclude tax).
      const footer = page.getByTestId('cart-footer');
      const shirt = await amountBeside(page.getByText('Shirt', { exact: true }).locator('xpath=..'));
      const taxRows = await footer.getByTestId(/^cart-total-tax-\d+$/).all();
      expect(taxRows.length).toBeGreaterThan(0);
      let tax = 0;
      for (const row of taxRows) tax += minor(await row.locator('xpath=*[last()]').innerText());
      // The fixture's one rate, 25%, on the shirt, the fee and the shipping; the "No tax" custom item adds none.
      expect(Math.abs(tax - 0.25 * (shirt + 20 + 500))).toBeLessThanOrEqual(1);
      const checkout = footer.getByTestId('cart-checkout');
      const total = minor((await checkout.innerText()).replace(/^Checkout\s*/, ''));
      expect(total).toBe(shirt + 20 + 500 + 300 + tax);
      await expect(footer.getByText('Total', { exact: true })).toHaveCount(0);
      await expect(footer.getByRole('button', { name: 'Cash', exact: true })).toHaveCount(0);

      // Remove sits in v2's line strip, opened by pressing the row's Total. Through the keyboard: scrolling the cart
      // closes an open strip (v2) unless focus is inside its buttons, and a pointer click scrolls Remove into view first.
      const bag = page.getByTestId('cart-fee-0');
      await bag.getByRole('button', { name: 'Edit total of Bag', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(bag.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(bag.getByRole('button', { name: 'Remove Bag', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('cart-fee-0')).toHaveCount(0);
      await expect(page.getByTestId('cart-shipping-0')).toContainText('Delivery');

      const due = (await checkout.innerText()).replace(/^Checkout\s*/, '');
      await checkout.click();
      // The tender pane opens on Cash. A quick-cash chip only sets the entry; Take records the leg, and
      // Complete sale is enabled once nothing is due. The first quick amount is the exact total.
      const pane = page.getByTestId('tender-pane');
      await pane.getByTestId('tender-method-cash').click();
      await pane.getByRole('button', { name: `Exact ${due}`, exact: true }).click();
      await pane.getByRole('button', { name: `Take ${due} in Cash`, exact: true }).click();
      // Wide shows the ledger in the cart column; v2's phone checkout is the pane alone, ledger included.
      if (size.width >= 768) {
        await expect(page.getByTestId('sale-charges-cart').getByTestId('tender-ledger-lead')).toContainText('Paid in full');
      } else {
        await expect(pane.getByText(/^Paid in full · \d/)).toBeVisible();
        await expect(page.getByTestId('sale-charges-cart')).toHaveCount(0);
      }
      await pane.getByRole('button', { name: 'Complete sale' }).click();

      const receipt = page.getByTestId('sale-receipt');
      const delivery = receipt.getByLabel(/^Delivery: /);
      const subtotal = receipt.getByLabel(/^Subtotal: /);
      const receiptTotal = receipt.getByLabel(/^Total: /);
      await expect(delivery).toHaveAttribute('aria-label', 'Delivery: €5.00');
      await expect(subtotal).toBeVisible();
      await expect(receiptTotal).toBeVisible();
      await expect(receipt.getByLabel(/^Bag: /)).toHaveCount(0);
      expect((await delivery.boundingBox())!.y).toBeGreaterThan((await subtotal.boundingBox())!.y);
      expect((await delivery.boundingBox())!.y).toBeLessThan((await receiptTotal.boundingBox())!.y);
    });
  }
});

test.describe('Cart charges (order.create 4)', () => {
  for (const size of sizes) {
    test(`offers no Add charge at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/pos/sale-charges?v=4');

      await page.getByRole('button', { name: 'Add Shirt' }).click();
      await expect(page.getByRole('button', { name: 'Order discount' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add charge', exact: true })).toHaveCount(0);
    });
  }
});

test('the tender pane is a card surface, so its filled keys keep an edge (v2 tender-pane.tsx:1051)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByTestId('cart-footer').getByTestId('cart-checkout').click();
  const pane = page.getByTestId('tender-pane');
  await expect(pane).toBeVisible();
  // sale-charges hosts the pane in a bare ScrollView, so the card colour can only come from the pane itself.
  expect(await pane.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  const key = await pane.getByTestId('tender-keypad-key-1').evaluate((el) => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, border: style.borderTopWidth };
  });
  expect(key).toEqual({ background: 'rgb(243, 244, 246)', border: '0px' });
});

test('dark: the tender pane is the card colour and its filled keys sit one step up (v2 muted = card + 0.05 L)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByTestId('cart-footer').getByTestId('cart-checkout').click();
  const pane = page.getByTestId('tender-pane');
  await expect(pane).toBeVisible();
  expect(await pane.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(22, 27, 34)'); // card, #161b22
  const key = await pane.getByTestId('tender-keypad-key-1').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(key).toBe('rgb(34, 39, 46)'); // muted, #22272e
});

test('Add charge › Shipping picks a Shipping Method, as v2 add-shipping.tsx (D7)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  const form = page.getByTestId('charge-form');
  await form.getByRole('button', { name: 'Shipping', exact: true }).click();
  const method = form.getByTestId('charge-form-method');
  await expect(method).toHaveText('Select Shipping Method');
  await method.click();
  const flatRate = page.getByTestId('charge-form-method-flat_rate');
  await expect(flatRate).toBeVisible();
  await page.screenshot({ path: 'test-results/d7-shipping-method.png' });
  await flatRate.click();
  await expect(method).toHaveText('Flat rate');
  await form.getByRole('textbox', { name: 'Shipping Method Title' }).fill('Courier');
  await form.getByRole('textbox', { name: 'Amount' }).fill('5.00');
  await form.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('cart-shipping-0')).toContainText('Courier');
});
