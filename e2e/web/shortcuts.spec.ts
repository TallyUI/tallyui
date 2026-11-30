import { test, expect } from '@playwright/test';

// #1545 ruling (c) in a real browser: react-native-web's TextInput stops keydown propagation,
// so ShortcutProvider listens in the capture phase. Ruling (a): an open picker blocks chords.
test.describe('Shortcut chords', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/ui/shortcuts');
    await expect(page.getByText('checkout: 0', { exact: true })).toBeVisible();
  });

  test('E1: Alt+P checks out from inside the field and leaves its value alone', async ({ page }) => {
    const field = page.getByLabel('Shortcut field');
    await field.click();
    await field.pressSequentially('abc');
    await page.keyboard.press('Alt+P');
    await expect(page.getByText('checkout: 1', { exact: true })).toBeVisible();
    await expect(field).toHaveValue('abc');
  });

  test('E2: the field keeps Alt+ArrowRight', async ({ page }) => {
    await page.getByLabel('Shortcut field').focus();
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForTimeout(200);
    await expect(page.getByText('next: 0', { exact: true })).toBeVisible();
  });

  test('E3: outside the field Alt+ArrowRight runs cart.next', async ({ page }) => {
    await page.getByText('Shortcut chords', { exact: true }).click();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(page.getByText('next: 1', { exact: true })).toBeVisible();
  });

  test('E4: an open picker blocks Alt+P; closed, it runs again', async ({ page }) => {
    await page.getByText('Open picker', { exact: true }).click();
    await expect(page.getByText('Picker content', { exact: true })).toBeVisible();
    await page.keyboard.press('Alt+P');
    await page.waitForTimeout(200);
    await expect(page.getByText('checkout: 0', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Picker content', { exact: true })).not.toBeVisible();
    await page.keyboard.press('Alt+P');
    await expect(page.getByText('checkout: 1', { exact: true })).toBeVisible();
  });
});
