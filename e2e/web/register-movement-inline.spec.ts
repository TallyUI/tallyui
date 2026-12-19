import { test, expect } from '@playwright/test';

// RegisterPanel with movementInline (TallyUI#2375, #2308): Escape is the step's Back, focus moves
// into the step when it opens and back to its trigger when it closes.
test.describe('RegisterPanel inline movement step', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/register/panel?dialog=1&inline=1');
    await expect(page.getByTestId('register-panel')).toBeVisible();
  });

  test('E1: Escape closes the Paid in step, keeps the panel open and refocuses Paid in', async ({ page }) => {
    await page.getByTestId('register-panel-paid-in').click();
    await expect(page.getByTestId('movement-amount')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('movement-sheet')).toHaveCount(0);
    await expect(page.getByTestId('register-panel')).toBeVisible();
    await expect(page.getByTestId('register-panel-paid-in')).toBeFocused();
  });

  test('E2: No sale focuses Back, and Enter on Back refocuses No sale', async ({ page }) => {
    await page.getByTestId('register-panel-no-sale').click();
    await expect(page.getByTestId('movement-back')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('movement-sheet')).toHaveCount(0);
    await expect(page.getByTestId('register-panel-no-sale')).toBeFocused();
  });

  test('E3: a recorded Paid out closes the step and refocuses Paid out', async ({ page }) => {
    await page.getByTestId('register-panel-paid-out').click();
    await page.getByTestId('movement-amount').fill('5');
    await page.getByTestId('movement-reason').fill('Stamps');
    await page.getByTestId('movement-confirm').click();
    await expect(page.getByTestId('movement-sheet')).toHaveCount(0);
    await expect(page.getByTestId('register-panel-paid-out')).toBeFocused();
  });

  test('E4: with no step showing, Escape closes the panel', async ({ page }) => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('register-panel')).not.toBeVisible();
  });
});

// v2 register.jpg: content 16 px in from the sheet's edges, the footer rule across the full sheet,
// the footer buttons 16 px from its bottom and right, the ✕ a 44 px target in the top-right corner.
for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
  test.describe(`RegisterPanel side sheet at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });
    test('side edges', async ({ page }) => {
      await page.goto('/pos/register/panel');
      const sheet = page.getByTestId('register-panel');
      await expect.poll(async () => {
        const box = (await sheet.boundingBox())!;
        return Math.abs(box.x + box.width - viewport.width);
      }, { message: 'side sheet right edge' }).toBeLessThanOrEqual(1);
      const { s, disc, paidIn, noSale, footer, close, last, x } = await sheet.evaluate(panel => {
        const box = (id: string) => {
          const { x, y, width, height } = panel.querySelector(`[data-testid="register-panel-${id}"]`)!.getBoundingClientRect();
          return { x, y, width, height };
        };
        const buttons = panel.querySelector('[data-testid="register-panel-footer"] [data-testid="register-panel-close"]')!.parentElement!;
        const { x, y, width, height } = panel.getBoundingClientRect();
        const lastButton = buttons.lastElementChild!.getBoundingClientRect();
        return {
          s: { x, y, width, height }, disc: box('mark'), paidIn: box('paid-in'), noSale: box('no-sale'), footer: box('footer'),
          close: box('close'), last: { x: lastButton.x, y: lastButton.y, width: lastButton.width, height: lastButton.height }, x: box('dismiss'),
        };
      });
      const right = (b: typeof s) => s.x + s.width - (b.x + b.width);
      expect(Math.abs(disc.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(paidIn.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(right(noSale) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(footer.x - s.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(footer.width - s.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(s.y + s.height - (last.y + last.height) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(right(close) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(right(last) - 16)).toBeLessThanOrEqual(2);
      // On a phone the footer buttons stack full width; on a wide sheet they sit on the right.
      if (viewport.width < 640) expect(Math.abs(last.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(x.height - 44)).toBeLessThanOrEqual(1);
      expect(right(x)).toBeLessThanOrEqual(8);
      expect(x.y - s.y).toBeLessThanOrEqual(8);
    });
  });
}
