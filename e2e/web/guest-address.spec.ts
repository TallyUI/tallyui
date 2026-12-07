import { test, expect, type Page } from '@playwright/test';

// VP-5.2 S2 on /pos/guest-address: London (20% VAT) with an AU rate (10%); US is the country the demo's platform cannot place.
const REFUSED = 'cannot tell which tax applies';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // Reduced motion, so the dialog does not scale while it is pressed.
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** Opens the route, adds one Shirt (£10.00 ex VAT) and checks the GB total. */
async function start(page: Page, query = '') {
  await page.goto(`/pos/guest-address${query}`);
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await expect(page.getByTestId('cart-checkout')).toHaveText('Checkout £12.00');
}

/** From the pin, adds a billing address in `country` with a city. */
async function enterBilling(page: Page, country: string, city: string) {
  await page.getByTestId('customer-dropdown-address').click();
  await expect(page.getByTestId('address-editor-dialog')).toBeVisible();
  await page.getByTestId('address-editor-billing-add').click();
  await page.getByTestId('address-editor-billing-country').click();
  await page.getByTestId(`address-editor-billing-country-${country}`).click();
  await expect(page.getByTestId('address-editor-billing-country')).toContainText(country === 'US' ? 'United States' : 'Australia');
  await page.getByTestId('address-editor-billing-city').fill(city);
}

test('E1 at order.create 11 a US address is refused on Done, the dialog stays open and the total is unchanged', async ({ page }) => {
  await start(page);
  await enterBilling(page, 'US', 'Austin');
  await page.getByTestId('address-editor-done').click();
  await expect(page.getByTestId('guest-address-error')).toContainText(REFUSED);
  await expect(page.getByTestId('address-editor-dialog')).toBeVisible();
  await expect(page.getByTestId('cart-checkout')).toHaveText('Checkout £12.00');
});

test('E2 a US address accepted at 8 meets 11: Edit is blocked with the reason, Checkout is refused, and Remove then Done clears it', async ({ page }) => {
  await start(page, '?orderCreate=8');
  await expect(page.getByTestId('guest-address-cap')).toHaveText('Server order.create 8');
  await enterBilling(page, 'US', 'Austin');
  await page.getByTestId('address-editor-done').click();
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  await page.getByTestId('guest-address-cap').click();
  await expect(page.getByTestId('guest-address-cap')).toHaveText('Server order.create 11');

  // The pin stays reachable (an address is held) and carries the reason.
  const pin = page.getByTestId('customer-dropdown-address');
  await expect(pin).toBeEnabled();
  await pin.click();
  const edit = page.getByTestId('address-editor-billing-edit');
  await expect(edit).toBeDisabled();
  const hint = await edit.getAttribute('aria-describedby');
  expect(hint).toBeTruthy();
  await expect(page.locator(`[id="${hint}"]`)).toContainText(REFUSED);
  await expect(page.getByTestId('address-editor-billing-remove')).toBeEnabled();

  // Closed without Done: Done with the US address unchanged would be refused (use-sale.ts setAddresses).
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  await expect(page.getByTestId('cart-checkout')).toHaveText('Checkout £12.00');

  await page.getByTestId('cart-checkout').click();
  await expect(page.getByTestId('cart-footer').getByRole('alert')).toContainText(REFUSED);
  await expect(page.getByTestId('tender-entry-amount')).toHaveCount(0);

  await pin.click();
  await page.getByTestId('address-editor-billing-remove').click();
  await page.getByTestId('address-editor-done').click();
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  await page.getByTestId('cart-checkout').click();
  await expect(page.getByTestId('tender-entry-amount')).toBeVisible();
});

test('E3 at order.create 11 an AU billing address is accepted and re-taxes the Shirt to £11.00', async ({ page }) => {
  await start(page);
  await enterBilling(page, 'AU', 'Sydney');
  await page.getByTestId('address-editor-done').click();
  await expect(page.getByTestId('address-editor-dialog')).toHaveCount(0);
  await expect(page.getByTestId('cart-checkout')).toHaveText('Checkout £11.00');
});
