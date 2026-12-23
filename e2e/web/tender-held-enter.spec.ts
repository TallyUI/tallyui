import { test, expect, type Page } from '@playwright/test';

// #3151: a held Enter on Take records one payment. In Chromium this also holds without the guard on the button: it is
// disabled for a moment after each payment and loses the focus. The guard itself is tested in tender-held-enter.test.tsx.
// The demo's Mug is €8.00 net plus 25% tax: a €10.00 sale.
const ledger = (page: Page) => page.getByTestId('cart-payments');
const legs = (page: Page) => ledger(page).locator('[data-testid^="tender-leg-"][data-testid$="-status"]');
const remaining = (page: Page) => ledger(page).getByTestId('tender-ledger-remaining');

async function openTender(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/split-sale');
  await page.getByTestId('product-tile-Mug').click();
  await page.getByTestId('cart-checkout').click();
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€10.00');
}

/** Holds Enter on Take: Playwright sends every `down` after the first as a repeat. */
async function holdEnterOnTake(page: Page) {
  const frames = () => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
  const take = page.getByTestId('tender-take');
  await take.focus();
  await expect(take).toBeFocused();
  await page.keyboard.down('Enter');
  await expect(legs(page)).not.toHaveCount(0);
  for (let i = 0; i < 3; i++) {
    await frames();
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await frames();
}

test.describe('Enter held on Take', () => {
  test('T3: a 2-way split by card records one €5.00', async ({ page }) => {
    await openTender(page);
    await page.getByTestId('tender-method-external').click();
    await page.getByTestId('tender-split-chip').click();
    await page.getByTestId('tender-split-even-2').click();
    await expect(page.getByTestId('tender-entry-amount')).toHaveText('€5.00');
    await holdEnterOnTake(page);
    await expect(legs(page)).toHaveCount(1);
    await expect(remaining(page)).toHaveText('€5.00');
  });

  test('T5: €4.00 typed in cash records one payment and leaves €6.00', async ({ page }) => {
    await openTender(page);
    for (const digit of '400') await page.getByTestId(`tender-keypad-key-${digit}`).click();
    await expect(page.getByTestId('tender-entry-amount')).toHaveText('€4.00');
    await holdEnterOnTake(page);
    await expect(legs(page)).toHaveCount(1);
    await expect(remaining(page)).toHaveText('€6.00');
  });

  test('C4: paying in full leaves Complete sale to a new press', async ({ page }) => {
    await openTender(page);
    await holdEnterOnTake(page);
    await expect(legs(page)).toHaveCount(1);
    await expect(ledger(page).getByTestId('tender-ledger-lead')).toContainText('Paid in full');
    await expect(page.getByTestId('tender-complete')).toBeVisible();
    await expect(page.getByTestId('sale-receipt')).toHaveCount(0);
  });
});
