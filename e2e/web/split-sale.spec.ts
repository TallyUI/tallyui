import { test, expect, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

/** POSLayout's column crossfade (pos-layout.tsx useColumnFade, CROSSFADE) has reached full opacity, and every cart row's
 *  add pulse (cart-row-motion.tsx, the green tint over a row the picker sits in) has gone back to clear, so a parity
 *  screenshot shows the settled screen, not a frame of the fade. */
async function settled(page: Page) {
  await expect(page.getByTestId('pos-column-fade')).toHaveCSS('opacity', '1');
  for (const tint of await page.locator('[data-testid^="cart-row-"][data-testid$="-added"]').all()) {
    await expect(tint).toHaveCSS('opacity', '0');
  }
}

// The split sale screen: v2's checkout column (pos-columns.tsx:118-162). At tender the checkout pane takes the products
// column's place, the catalogue unmounts, and the cart stays on the right as the Payments ledger.
test.describe('Split sale at 1280x800', () => {
  test('checkout takes the products column and the cart becomes the ledger', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/split-sale');

    const tile = page.getByTestId('product-tile-Shirt');
    await tile.click();
    await page.getByTestId('cart-checkout').click();

    const column = page.getByTestId('pos-checkout-column');
    await expect(column).toBeVisible();
    await expect(tile).not.toBeAttached();

    const ledger = page.getByTestId('cart-payments');
    await expect(ledger).toBeVisible();
    const columnBox = await column.boundingBox();
    const ledgerBox = await ledger.boundingBox();
    expect(columnBox!.x + columnBox!.width).toBeLessThanOrEqual(ledgerBox!.x + 1);

    await settled(page);
    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/tender-checkout-column.png') });
  });

  // The demo's settings: EUR, prices exclude tax, 25% default rate. Shirt is €12.50 net, so two Shirts are €25.00 net plus
  // €6.25 tax, €31.25; one Mug is €8.00 plus €2.00, €10.00; the sale is €41.25. One of the two Shirts is
  // floor(3125 × 1 / 2) = 1562 minor (split-units.ts unitsMinor), €15.62; what is left is €41.25 − €15.62 = €25.63.
  const SHIRT_PICK = '€15.62';
  const REMAINING = '€25.63';

  /** Shirt twice and Mug once, check out, press Split, pick one Shirt. */
  async function pickOneShirt(page: Page) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/split-sale');
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('product-tile-Mug').click();
    await page.getByTestId('cart-checkout').click();
    await page.getByTestId('tender-split-chip').click();
    await expect(pickUnits(page)).toHaveText(['0 of 2', '0 of 1']);
    await page.getByRole('button', { name: /^One more Shirt/ }).click();
    await expect(pickUnits(page)).toHaveText(['1 of 2', '0 of 1']);
    await expect(page.locator('[data-testid^="cart-line-"][data-testid$="-pick-amount"]')).toHaveText([SHIRT_PICK]);
    await expect(page.getByTestId('tender-entry-amount')).toHaveText(SHIRT_PICK);
    await expect(page.getByRole('columnheader').first()).toHaveText('This payment');
  }
  const pickUnits = (page: Page) => page.locator('[data-testid^="cart-line-"][data-testid$="-pick-units"]');
  const keyIn = async (page: Page, digits: string) => {
    await page.getByTestId('tender-keypad-key-clear').click();
    for (const digit of digits) await page.getByTestId(`tender-keypad-key-${digit}`).click();
  };

  test('pays a split sale by item', async ({ page }) => {
    await pickOneShirt(page);
    await settled(page);
    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/tender-split-picker/after-light.png') });

    // A card entry one cent under the pick is refused; the exact chip takes it.
    await page.getByTestId('tender-method-external').click();
    await keyIn(page, '1561');
    await expect(page.getByTestId('tender-entry-amount')).toHaveText('€15.61');
    await expect(page.getByTestId('tender-take')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tender-entry-hint')).toHaveText(`This payment is ${SHIRT_PICK} for the picked items`);
    await page.getByTestId('tender-quick-balance').click();
    await expect(page.getByTestId('tender-entry-amount')).toHaveText(SHIRT_PICK);
    await expect(page.getByTestId('tender-take')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tender-take').click();

    const ledger = page.getByTestId('cart-payments');
    const legs = ledger.locator('[data-testid^="tender-leg-"][data-testid$="-status"]');
    await expect(legs).toHaveCount(1);
    await expect(legs).toHaveText(['Captured']);
    await expect(ledger.getByTestId('tender-ledger')).toContainText(SHIRT_PICK);
    await expect(ledger.getByTestId('tender-ledger-remaining')).toHaveText(REMAINING);
    await page.getByTestId('tender-split-chip').click();
    await expect(pickUnits(page)).toHaveText(['0 of 1', '0 of 1']);

    // The rest in cash, all remaining units picked, at a chip above it: the headline shows change.
    await page.getByRole('button', { name: /^One more Shirt/ }).click();
    await page.getByRole('button', { name: /^One more Mug/ }).click();
    await page.getByTestId('tender-method-cash').click();
    await page.getByTestId('tender-quick-3000').click();
    await expect(page.getByTestId('tender-entry-hint')).toHaveText('Change €4.37');
    await page.getByTestId('tender-take').click();
    await expect(page.getByTestId('tender-change')).toHaveText('Change €4.37');
    // #1955 Q3: the split's sub-line lists the two ledger rows (title, applied amount) in ledger order, centred under the caption.
    const rows = await legs.evaluateAll((els) => els.map((el) => [...el.parentElement!.children].slice(0, 2).map((c) => c.textContent)));
    expect(rows.map(([, amount]) => amount)).toEqual([SHIRT_PICK, REMAINING]);
    await expect(page.getByTestId('tender-paid-tenders')).toHaveText(rows.map(([title, amount]) => `${title} ${amount}`).join(' · '));
    // The text's own extent (a Range over it), not the element box: a stretched Text's box is centred wherever its text sits.
    const centre = (id: string) => page.getByTestId(id).evaluate((el) => {
      const range = document.createRange(); range.selectNodeContents(el); const box = range.getBoundingClientRect(); return [box.x + box.width / 2, box.width];
    });
    const [caption] = await centre('tender-caption');
    for (const id of ['tender-change', 'tender-paid-tenders']) expect(Math.abs((await centre(id))[0] - caption), `${id} ${await centre(id)}`).toBeLessThanOrEqual(1);
    await expect(ledger.getByTestId('tender-ledger-lead')).toContainText('Paid in full');
    await page.getByTestId('tender-complete').click();
    await expect(page.getByTestId('sale-receipt')).toBeVisible();
  });

  test('pays a split sale by item, dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await pickOneShirt(page);
    await settled(page);
    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/tender-split-picker/after-dark.png') });
  });
});

// v2's phone Pay by item (split-payments.mdx #by-item): the bill does not fit beside the keypad, so Pick items shows it in
// the pane and Back to keypad returns. The figures are the 1280 test's: one of two Shirts is €15.62, leaving €25.63.
test.describe('Split sale on a phone (390x844)', () => {
  test('picks items in the pane and takes them', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/split-sale');
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('product-tile-Mug').click();
    // The stacked layout's Browse / Cart switch (pos-layout.tsx) has no test id; Cart is its only exact 'Cart' text.
    await page.getByText('Cart', { exact: true }).click();
    await page.getByTestId('cart-checkout').click();

    const pane = page.getByTestId('tender-pane');
    await pane.getByTestId('tender-split-chip').click();
    const toggle = pane.getByTestId('tender-pick-items');
    await expect(toggle).toHaveText('Pick items');
    await expect(toggle).not.toHaveAttribute('aria-pressed');
    await toggle.click();
    const list = pane.getByTestId('tender-pick-list');
    await expect(list).toBeVisible();
    await expect(pane.getByTestId('tender-keypad')).toHaveCount(0);
    await expect(toggle).toHaveText('Back to keypad');

    await list.getByRole('button', { name: /^One more Shirt/ }).click();
    await expect(list.locator('[data-testid^="cart-line-"][data-testid$="-pick-units"]')).toHaveText(['1 of 2', '0 of 1']);
    await expect(pane.getByTestId('tender-entry-amount')).toHaveText('€15.62');
    // No settled(page): the stacked layout draws no column fade (pos-layout.tsx checkout('stacked')).
    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/tender-pick-items-phone.png') });

    await toggle.click();
    await expect(pane.getByTestId('tender-keypad')).toBeVisible();
    await expect(list).toHaveCount(0);
    await pane.getByTestId('tender-take').click();
    const legs = pane.locator('[data-testid^="tender-leg-"][data-testid$="-status"]');
    await expect(legs).toHaveText(['Captured']);
    await expect(pane.getByTestId('tender-ledger')).toContainText('€15.62');
    // The pane's own ledger has no Remaining row (tender-ledger.tsx draws it only in the cart column): the headline says it.
    await expect(pane.getByTestId('tender-caption')).toHaveText('Remaining');
    await expect(pane.getByTestId('tender-paid')).toHaveText('€15.62 of €41.25 paid');
    await expect(pane.getByTestId('tender-entry-amount')).toHaveText('€25.63');
  });
});
