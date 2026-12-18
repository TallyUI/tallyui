import { test, expect, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

// D5-3: a device-capture method on the simulated reader. Send records one pending leg and shows the terminal leg view
// until the reader settles; the leg counts as paid only once captured, and Complete sale stays the cashier's press.
test.describe('Terminal payment at 1280x800', () => {
  const send = async (page: Page, reader: 'sim-approve' | 'sim-decline' | 'sim-cancel') => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/terminal-sale');
    await page.getByTestId(`demo-reader-${reader}`).click();
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('cart-checkout').click();
    const total = await page.getByTestId('cart-payments').getByTestId('tender-ledger-remaining').textContent();
    expect(total).toMatch(/^€\d+\.\d\d$/);
    await page.getByTestId('tender-method-reader').click();
    await expect(page.getByTestId('reader-connection-status')).toContainText('· Connected');
    await page.getByTestId('tender-take').click();
    return total!;
  };

  test('approve, then Complete sale shows the receipt', async ({ page }) => {
    await send(page, 'sim-approve');
    // The simulated approval lands on its own timer, so only the end state is asserted.
    await expect(page.getByTestId('cart-payments').locator('[data-testid^="tender-leg-"][data-testid$="-status"]')).toHaveText(['Captured']);
    await expect(page.getByTestId('terminal-leg')).toBeHidden();
    await expect(page.getByTestId('tender-complete')).toBeEnabled();
    await page.getByTestId('tender-complete').click();
    await expect(page.getByTestId('sale-receipt')).toBeVisible();
  });

  test('decline, then choose another way and pay cash', async ({ page }) => {
    await send(page, 'sim-decline');
    await expect(page.getByTestId('terminal-leg-status')).toContainText('Payment failed');
    await page.getByTestId('terminal-leg-another').click();
    await page.getByTestId('tender-method-cash').click();
    await page.getByTestId('tender-take').click();
    await page.getByTestId('tender-complete').click();
    await expect(page.getByTestId('sale-receipt')).toBeVisible();
  });

  test('Cancel on terminal voids the leg and keeps the balance', async ({ page }) => {
    const total = await send(page, 'sim-cancel');
    await expect(page.getByTestId('terminal-leg-cancel')).toBeVisible();
    // The column crossfade (pos-layout.tsx useColumnFade) and the cart rows' add pulse (cart-row-motion.tsx) have settled.
    await expect(page.getByTestId('pos-column-fade')).toHaveCSS('opacity', '1');
    for (const tint of await page.locator('[data-testid^="cart-row-"][data-testid$="-added"]').all()) {
      await expect(tint).toHaveCSS('opacity', '0');
    }
    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/tender-terminal.png') });
    await page.getByTestId('terminal-leg-cancel').click();
    await expect(page.getByTestId('terminal-leg-status')).toHaveText('Payment cancelled');
    await page.getByTestId('terminal-leg-another').click();
    await expect(page.getByTestId('cart-payments').getByTestId('tender-ledger-remaining')).toHaveText(total);
  });
});
