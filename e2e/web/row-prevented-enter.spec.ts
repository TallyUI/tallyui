import { expect, test, type CDPSession } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

/** Types a code as a wedge scanner does: a key every few ms, then Enter. */
async function scan(cdp: CDPSession, code: string) {
  for (const key of [...code, 'Enter']) {
    const digit = key !== 'Enter';
    const params = { key, code: digit ? `Digit${key}` : 'Enter', windowsVirtualKeyCode: digit ? key.charCodeAt(0) : 13 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: digit ? key : '\r' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  }
}

type AppWindow = Window & { appHeard?: number; appScanner?: (event: KeyboardEvent) => void };

// #3420: an app with its own scanner listener prevents the scanner's Enter; the clicked row still has the focus.
test('a scan whose Enter the app prevents does not select the focused row again', async ({ page }) => {
  await page.goto('/pos/product-table');
  const row = page.getByTestId('product-row-shirt');
  // Read by its label: the badge keeps the count before, faded out, in its text.
  const count = page.getByTestId('product-row-in-cart-shirt');
  await row.getByText('Shirt', { exact: true }).click();
  await expect(count).toHaveAttribute('aria-label', '1 in cart');
  await expect(row).toBeFocused();

  await page.evaluate(() => {
    const app = window as AppWindow;
    app.appHeard = 0;
    app.appScanner = (event) => { if (event.key === 'Enter') { app.appHeard! += 1; event.preventDefault(); } };
    window.addEventListener('keydown', app.appScanner, true);
  });
  await scan(await page.context().newCDPSession(page), '4006381333931');
  expect(await page.evaluate(() => (window as AppWindow).appHeard)).toBe(1);
  await page.waitForTimeout(500);
  await expect(count).toHaveAttribute('aria-label', '1 in cart');
  await expect(row).toBeFocused();

  await page.evaluate(() => window.removeEventListener('keydown', (window as AppWindow).appScanner!, true));
  await page.keyboard.press('Enter');
  await expect(count).toHaveAttribute('aria-label', '2 in cart');
});
