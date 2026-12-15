import { test, expect } from '@playwright/test';

// RegisterPanel with movementInline (TallyUI#2375, #2308): Escape is the step's Back, focus moves
// into the step when it opens and back to its trigger when it closes.
test.describe('RegisterPanel inline movement step', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/register/panel?inline=1');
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
