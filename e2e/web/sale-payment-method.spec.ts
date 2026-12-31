import { expect, test } from '@playwright/test';
import { parityShot } from './parity-shot';

for (const size of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
  test(`a payment recorded by hand is changed to another method at ${size.width}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize(size);
    await page.goto('/pos/order-detail');
    const row = page.getByTestId('sale-payment-payment-1');
    await expect(row).toContainText('Cash');
    const change = page.getByTestId('sale-payment-change-payment-1');
    await change.scrollIntoViewIfNeeded();
    await change.click();

    const sheet = page.getByTestId('tender-change-sheet');
    const confirm = page.getByTestId('tender-change-confirm');
    await expect(sheet).toContainText('Cash, $113.62');
    await expect(sheet).toContainText('This changes the record only. No money is taken or given back.');
    await expect(confirm).toBeDisabled();
    // Everything the cashier needs is on the screen, the button at the bottom included.
    for (const part of [sheet, confirm, page.getByTestId('tender-change-dismiss'), sheet.getByRole('radio')]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }
    // Only the other method is offered.
    await expect(sheet.getByRole('radio')).toHaveCount(1);
    await sheet.getByRole('radio', { name: 'Card terminal' }).click();
    await expect(confirm).toHaveText('Change to Card terminal');
    await page.screenshot({ path: parityShot(`docs/v2-parity/sale-payment-method-${size.width}.png`) });

    await confirm.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('sale-payments-message')).toHaveText('Payment changed to Card terminal.');
    await expect(row).toContainText('Card terminal');
    await expect(page.getByTestId('sale-payment-changed-payment-1')).toHaveText('Changed from Cash');

    // And back, from the keyboard: Escape closes the sheet without a change.
    await change.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('sale-payment-changed-payment-1')).toHaveText('Changed from Cash');
    expect(errors).toEqual([]);
  });
}
