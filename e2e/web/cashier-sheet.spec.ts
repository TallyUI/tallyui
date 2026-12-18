import { test, expect, type Page } from '@playwright/test';

test.describe('CashierSheet demo wiring', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/register/cashier');
    await page.getByTestId('register-bar-cashier').click();
    await expect(page.getByTestId('cashier-sheet-store')).toBeVisible();
  });

  test('E1: Switch on the Store row reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-store-switch').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Switch store');
  });

  test('E2: Switch on the Register row reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-register-switch').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Switch register');
  });

  test('E3: a hand-to row passes its cashier id', async ({ page }) => {
    await page.getByTestId('cashier-sheet-hand-to-sam').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Hand to sam');
  });

  test('E4: the drawer door reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-drawer').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Drawer');
  });

  test('E5: Paying holds Switch and shows the payment notice', async ({ page }) => {
    // The open sheet's scrim covers the toggle, so the hold comes from the URL (the toggle is on before the sheet opens).
    await page.goto('/pos/register/cashier?paying=1');
    await page.getByTestId('register-bar-cashier').click();
    await expect(page.getByTestId('cashier-sheet-store-switch')).toBeDisabled();
    await expect(page.getByText('Finish the payment first', { exact: true })).toBeVisible();
  });

  test('E6: Another account… reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-another-account').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Another account');
  });

  test("E7: the foot's WordPress Admin link reaches the app", async ({ page }) => {
    await expect(page.getByTestId('cashier-sheet-foot').getByTestId('cashier-sheet-foot-admin')).toBeVisible();
    await expect(page.getByTestId('cashier-sheet-foot').getByTestId('cashier-sheet-foot-desktop')).toBeVisible();
    await page.getByTestId('cashier-sheet-foot-admin').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: WordPress Admin');
  });

  test("E8: the foot's Desktop App link reaches the app", async ({ page }) => {
    await page.getByTestId('cashier-sheet-foot-desktop').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Desktop App');
  });

  test.describe('1280×560', () => {
    test.use({ viewport: { width: 1280, height: 560 } });
    test('E9: on a short window the body scrolls and the Register row is reachable', async ({ page }) => {
      const bodyScrollTop = () => page.evaluate(() => document.querySelector('[data-testid="cashier-sheet-body"]')!.scrollTop);
      // The wheel, not the click, proves the user can scroll: Playwright's click scrolls its target into view by script.
      expect(await bodyScrollTop()).toBe(0);
      await page.getByTestId('cashier-sheet-body').hover();
      await page.mouse.wheel(0, 400);
      await expect.poll(bodyScrollTop).toBeGreaterThan(0);
      await page.getByTestId('cashier-sheet-register-switch').click();
      await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Switch register');
      const { footBottom, innerHeight } = await page.evaluate(() => ({
        footBottom: document.querySelector('[data-testid="cashier-sheet-foot"]')!.getBoundingClientRect().bottom,
        innerHeight: window.innerHeight,
      }));
      // The foot stayed on screen.
      expect(footBottom).toBeLessThanOrEqual(innerHeight);
    });
  });

  // v2's footer (dialog/index.tsx:308-380): Sign out left of Close from 640 px, Close above Sign out on a phone.
  // `test.use` sets each viewport before the beforeEach opens the sheet. Both boxes are read in one frame, as the sheet may still be sliding in.
  const boxes = (page: Page) => page.evaluate(() => {
    const box = (id: string) => { const { x, y, width } = document.querySelector(`[data-testid="cashier-sheet-${id}"]`)!.getBoundingClientRect(); return { x, y, width }; };
    const { x, width } = document.querySelector('[data-testid="cashier-sheet"]')!.getBoundingClientRect();
    return { signOut: box('sign-out'), close: box('close'), sheet: { x, width } };
  });
  for (const [row, width, height] of [['E-a', 1280, 800], ['E-b', 640, 800]] as const) {
    test.describe(`${width}×${height}`, () => {
      test.use({ viewport: { width, height } });
      test(`${row}: Sign out sits flush left, Close flush right, on one row`, async ({ page }) => {
        const { signOut, close, sheet } = await boxes(page);
        expect(signOut.x + signOut.width).toBeLessThanOrEqual(close.x);
        expect(Math.abs(signOut.y - close.y)).toBeLessThan(4);
        expect(Math.abs((signOut.x - sheet.x) - (sheet.x + sheet.width - close.x - close.width))).toBeLessThan(2);
      });
    });
  }

  test.describe('390×844', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('E-c: Close sits above Sign out on a phone', async ({ page }) => {
      const { signOut, close } = await boxes(page);
      expect(close.y).toBeLessThan(signOut.y);
    });
  });

  test('E-d: the header ✕ closes the sheet', async ({ page }) => {
    await page.getByTestId('cashier-sheet-x').click();
    await expect(page.getByTestId('cashier-sheet')).toBeHidden();
  });
});
