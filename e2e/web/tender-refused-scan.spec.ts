import { test, expect, type Page } from '@playwright/test';

// A barcode scanned into the tender pane is refused as too large. The Enter that ends the scan goes to the tile the cashier
// pressed last, and Chromium turns Enter on a focused button into a press: that press must not set the whole balance again.
// The demo's Mug is €8.00 net plus 25% tax: a €10.00 sale.
const amount = (page: Page) => page.getByTestId('tender-entry-amount');
const refusal = (page: Page) => page.getByTestId('tender-entry-refused');

async function openTender(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/split-sale');
  await page.getByTestId('product-tile-Mug').click();
  await page.getByTestId('cart-checkout').click();
  await expect(amount(page)).toHaveText('€10.00');
}

test.describe('a barcode scanned into the tender pane', () => {
  test('without a scan, Enter on the focused tile presses it', async ({ page }) => {
    await openTender(page);
    const card = page.getByTestId('tender-method-external');
    await card.focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveAttribute('aria-selected', 'true');
  });

  test('its Enter leaves the refusal, and Clear takes it away', async ({ page }) => {
    await openTender(page);
    const cash = page.getByTestId('tender-method-cash');
    await cash.click();
    await expect(cash).toBeFocused();
    await page.keyboard.type('9780201379624');
    await expect(refusal(page)).toBeVisible();
    await page.keyboard.press('Enter');
    // Two frames, so a press that did get through has been drawn.
    await page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
    await expect(refusal(page)).toBeVisible();
    await expect(amount(page)).toHaveText('€0.00');
    await expect(page.getByTestId('tender-take')).toBeDisabled();

    await page.keyboard.press('Tab');
    await expect(refusal(page)).toBeVisible();
    await page.getByTestId('tender-keypad-key-clear').click();
    await expect(refusal(page)).toHaveCount(0);
    await expect(amount(page)).toHaveText('€0.00');
  });
});
