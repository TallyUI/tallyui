import { test, expect, type Locator, type Page } from '@playwright/test';

// ContextMenu opens on long press (react-native-web's default delay is 450 ms), as in overlay-anchor.spec.ts.
async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ui/context-menu');
});

test('E1 navigation and Escape in the basic context menu', async ({ page }) => {
  await longPress(page, page.getByText('Right-click here', { exact: true }));
  const menu = page.getByRole('menu').filter({ hasText: 'Select All' });
  await expect(menu).toBeFocused();
  for (const [key, name] of [
    ['ArrowDown', 'Cut'], ['ArrowDown', 'Copy'], ['End', 'Select All'], ['Home', 'Cut'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByText('Select All', { exact: true })).not.toBeVisible();
});

test('E2 ArrowLeft and Escape return focus to More Tools', async ({ page }) => {
  const trigger = page.getByText('Right-click for nested menu', { exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
  const save = page.getByRole('menuitem', { name: 'Save As...', exact: true });
  const undo = page.getByText('Undo', { exact: true });
  await expect(page.getByRole('menu').filter({ hasText: 'Undo' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(more).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(save).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Save As...', { exact: true })).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(save).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(page.getByText('Save As...', { exact: true })).toHaveCount(0);
  await expect(undo).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(undo).not.toBeVisible();
});
