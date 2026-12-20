import { test, expect, type Page } from '@playwright/test';

// DIALOG-FOCUS-TRAP: Tab and Shift+Tab stay inside an open modal dialog, as v2's Radix dialog keeps them.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function focusInside(page: Page, panelId: string): Promise<boolean> {
  return page.evaluate((id) => {
    const panel = document.querySelector(`[data-testid="${id}"]`);
    return !!panel && panel.contains(document.activeElement);
  }, panelId);
}

for (const { route, trigger, panelId, button } of [
  { route: '/ui/dialog', trigger: 'open-basic-dialog', panelId: 'demo-basic-dialog', button: 'Got it' },
  { route: '/ui/alert-dialog', trigger: 'open-destructive-alert', panelId: 'demo-destructive-alert', button: 'Cancel' },
]) {
  test(`${panelId}: Tab and Shift+Tab never leave the open dialog`, async ({ page }) => {
    await page.goto(route);
    await page.getByTestId(trigger).click();
    const panel = page.getByTestId(panelId);
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: button }).focus();
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await focusInside(page, panelId), `focus after ${key}`).toBe(true);
    }
  });
}
