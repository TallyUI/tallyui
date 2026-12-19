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

test('E3 Shift+F10 and the Menu key open the menu where a long press does; Escape returns focus', async ({ page }) => {
  const trigger = page.getByRole('button').filter({ hasText: 'Right-click here' });
  await expect(trigger).toHaveAttribute('tabindex', '0');
  const menu = page.getByRole('menu').filter({ hasText: 'Select All' });
  await longPress(page, trigger);
  await expect(menu).toBeVisible();
  await expect(menu).toHaveCSS('opacity', '1');
  const pressed = (await menu.boundingBox())!;
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await trigger.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu).toBeFocused();
  await expect(menu).toHaveCSS('opacity', '1');
  const keyed = (await menu.boundingBox())!;
  expect(Math.abs(keyed.x - pressed.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(keyed.y - pressed.y)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await expect(menu).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('E4 Shift+F10 opens the context menu inside a dialog; Escape keeps the dialog open', async ({ page }) => {
  await page.goto('/ui/dialog');
  await page.getByRole('button', { name: 'Open dialog with overlays', exact: true }).click();
  await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
  const trigger = page.getByTestId('nested-context-menu-trigger');
  const content = page.getByTestId('nested-context-menu-content');
  await trigger.focus();
  await page.keyboard.press('Shift+F10');
  await expect(content).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(content).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
});

// v2 AnchoredSubTrigger: an open sub menu's trigger rests on bg-muted (#f3f4f6); focus still paints bg-accent (#eaf4ff).
test('E5 an open sub menu keeps a resting highlight on More Tools', async ({ page }) => {
  const trigger = page.getByText('Right-click for nested menu', { exact: true });
  const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
  const save = page.getByRole('menuitem', { name: 'Save As...', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  await expect(page.getByRole('menu').filter({ hasText: 'Undo' })).toBeFocused();
  await expect(more).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(more).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(save).toBeFocused();
  await expect(more).toHaveCSS('background-color', 'rgb(243, 244, 246)');
  await page.keyboard.press('ArrowLeft');
  await expect(more).toBeFocused();
  await expect(more).toHaveCSS('background-color', 'rgb(234, 244, 255)');
});

test('E6 a click opens More Tools and it rests on bg-muted once focus enters the sub menu', async ({ page }) => {
  const trigger = page.getByText('Right-click for nested menu', { exact: true });
  const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
  const save = page.getByRole('menuitem', { name: 'Save As...', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  await more.click();
  await expect(save).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(more).toHaveCSS('background-color', 'rgb(234, 244, 255)');
  await save.focus();
  await expect(more).toHaveCSS('background-color', 'rgb(243, 244, 246)');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Save As...', { exact: true })).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(more).toHaveCSS('background-color', 'rgb(234, 244, 255)');
});
