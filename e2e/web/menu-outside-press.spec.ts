import { test, expect, type Locator, type Page } from '@playwright/test';

// #2071: Select and ContextMenu close on a press outside them, as DropdownMenu does since #2038 (v2's MenuScrim), and
// ContextMenu closes on Escape. The overlay covers the page, so press a control's own point with the mouse, as a user would.
async function pressAt(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function pressFar(page: Page) {
  const viewport = page.viewportSize()!;
  await page.mouse.click(viewport.width - 10, viewport.height - 10);
}

// ContextMenu opens on long press (react-native-web's default delay is 450 ms), as in overlay-anchor.spec.ts.
async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

async function openDialog(page: Page) {
  await page.goto('/ui/dialog');
  await page.getByRole('button', { name: 'Open dialog with overlays', exact: true }).click();
  await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
}

test.describe('Select and ContextMenu outside press (#2071)', () => {
  test('S1: a press far from the open select closes the list', async ({ page }) => {
    await page.goto('/ui/select');
    await page.getByText('Pick a fruit', { exact: true }).click();
    await expect(page.getByText('Banana', { exact: true })).toBeVisible();
    await pressFar(page);
    await expect(page.getByText('Banana', { exact: true })).not.toBeVisible();
  });

  test('S2: a press on the dialog title closes the nested select and leaves the dialog open', async ({ page }) => {
    await openDialog(page);
    await page.getByTestId('nested-select-trigger').click();
    await expect(page.getByTestId('nested-select-content')).toBeVisible();
    await pressAt(page, page.getByText('Dialog with overlays', { exact: true }));
    await expect(page.getByTestId('nested-select-content')).not.toBeVisible();
    await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
  });

  test('C1: a press far from the open context menu closes it', async ({ page }) => {
    await page.goto('/ui/context-menu');
    await longPress(page, page.getByText('Right-click here', { exact: true }));
    await expect(page.getByText('Select All', { exact: true })).toBeVisible();
    await pressFar(page);
    await expect(page.getByText('Select All', { exact: true })).not.toBeVisible();
  });

  test('C2: Escape closes the open context menu', async ({ page }) => {
    await page.goto('/ui/context-menu');
    await longPress(page, page.getByText('Right-click here', { exact: true }));
    await expect(page.getByText('Select All', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Select All', { exact: true })).not.toBeVisible();
  });

  test('C3: a press on the dialog title closes the nested context menu and leaves the dialog open', async ({ page }) => {
    await openDialog(page);
    await longPress(page, page.getByTestId('nested-context-menu-trigger'));
    await expect(page.getByTestId('nested-context-menu-content')).toBeVisible();
    await pressAt(page, page.getByText('Dialog with overlays', { exact: true }));
    await expect(page.getByTestId('nested-context-menu-content')).not.toBeVisible();
    await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
  });

  test('C4: one Escape closes the nested context menu and leaves the dialog open', async ({ page }) => {
    await openDialog(page);
    await longPress(page, page.getByTestId('nested-context-menu-trigger'));
    await expect(page.getByTestId('nested-context-menu-content')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nested-context-menu-content')).not.toBeVisible();
    await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
  });
});
