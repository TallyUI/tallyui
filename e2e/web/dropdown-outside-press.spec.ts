import { test, expect, type Locator, type Page } from '@playwright/test';

// #2038: every DropdownMenu closes on a press outside it, as v2's anchored menus do (MenuScrim). The menu's overlay
// covers the page, so a locator click on a control behind it would wait on Playwright's hit-target check; press the
// control's own point with the mouse instead, as a user would.
async function pressAt(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe('DropdownMenu outside press (#2038)', () => {
  test('O1: a press far from the open menu closes it', async ({ page }) => {
    await page.goto('/ui/dropdown-menu');
    await page.getByText('Open Menu', { exact: true }).click();
    await expect(page.getByText('Profile', { exact: true })).toBeVisible();
    const viewport = page.viewportSize()!;
    await page.mouse.click(viewport.width - 10, viewport.height - 10);
    await expect(page.getByText('Profile', { exact: true })).not.toBeVisible();
  });

  test('O2: a press on another menu trigger only closes the open menu, as in v2', async ({ page }) => {
    await page.goto('/ui/dropdown-menu');
    await page.getByText('Open Menu', { exact: true }).click();
    await expect(page.getByText('Profile', { exact: true })).toBeVisible();
    await pressAt(page, page.getByText('Actions', { exact: true }));
    await expect(page.getByText('Profile', { exact: true })).not.toBeVisible();
    await expect(page.getByText('Paste', { exact: true })).not.toBeVisible();
  });

  test('O3: a press inside a Dialog away from its nested menu closes the menu and leaves the Dialog open', async ({ page }) => {
    await page.goto('/ui/dialog');
    await page.getByRole('button', { name: 'Open dialog with overlays', exact: true }).click();
    await page.getByTestId('nested-dropdown-menu-trigger').click();
    await expect(page.getByText('Nested menu item', { exact: true })).toBeVisible();
    await pressAt(page, page.getByText('Dialog with overlays', { exact: true }));
    await expect(page.getByText('Nested menu item', { exact: true })).not.toBeVisible();
    await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
  });
});
