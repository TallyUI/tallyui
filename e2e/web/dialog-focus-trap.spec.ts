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

test('FTE1: Escape and Got it return focus to the dialog trigger', async ({ page }) => {
  await page.goto('/ui/dialog');
  const trigger = page.getByTestId('open-basic-dialog');
  const panel = page.getByTestId('demo-basic-dialog');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await focusInside(page, 'demo-basic-dialog')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Got it' }).click();
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

async function focusInsideOverlayDialog(page: Page): Promise<boolean> {
  return page.getByTestId('nested-select-trigger').evaluate((trigger) => {
    const panel = trigger.closest('[role="dialog"]');
    return !!panel && panel.contains(document.activeElement);
  });
}

test.describe('Overlays in a Dialog', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/ui/dialog');
    await page.getByRole('button', { name: 'Open dialog with overlays', exact: true }).click();
  });

  test('FTE2: the nested Select handles arrows and returns focus on Escape', async ({ page }) => {
    const trigger = page.getByTestId('nested-select-trigger');
    const content = page.getByTestId('nested-select-content');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(content).toHaveRole('listbox');
    await expect(content).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(content.getByRole('option', { name: 'Small' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(content).toBeHidden();
    await expect(trigger).toBeFocused();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInsideOverlayDialog(page), `focus after Tab ${i + 1}`).toBe(true);
    }
  });

  test('FTE3: Tab stays in the dialog after Escape closes the DropdownMenu', async ({ page }) => {
    await page.getByTestId('nested-dropdown-menu-trigger').click();
    const item = page.getByText('Nested menu item', { exact: true });
    await expect(item).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(item).toBeHidden();
    await expect(page.getByTestId('nested-select-trigger')).toBeVisible();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInsideOverlayDialog(page), `focus after Tab ${i + 1}`).toBe(true);
    }
  });

  test('FTE4: Tab stays in the dialog or the open Combobox list', async ({ page }) => {
    const dialog = page.getByRole('dialog').filter({
      has: page.getByTestId('nested-select-trigger'),
    });
    await page.getByPlaceholder('Nested combobox', { exact: true }).click();
    await expect(page.getByText('One', { exact: true })).toBeVisible();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const inside =
        (await focusInsideOverlayDialog(page)) ||
        (await focusInside(page, 'nested-combobox-content'));
      expect(inside, `focus after Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 3 && (await dialog.isVisible()); i++) {
      await page.keyboard.press('Escape');
    }
    await expect(dialog).toBeHidden();
  });
});
