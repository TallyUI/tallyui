import { test, expect, type Locator, type Page } from '@playwright/test';

async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

test.use({ viewport: { width: 1280, height: 800 } });

test('MC-E1 View Options shows checked boxes and aligns all three labels', async ({ page }) => {
  await page.goto('/ui/dropdown-menu');
  await page.getByText('View Options', { exact: true }).click();
  const statusBar = page.getByRole('checkbox', { name: 'Status Bar', exact: true });
  const sidePanel = page.getByRole('checkbox', { name: 'Side Panel', exact: true });
  const toolbar = page.getByRole('checkbox', { name: 'Toolbar', exact: true });
  await expect(statusBar.locator('svg')).toBeVisible();
  await expect(toolbar.locator('svg')).toBeVisible();
  await expect(sidePanel.locator('svg')).toHaveCount(0);
  const checked = await statusBar.evaluate((row) => getComputedStyle(row.firstElementChild!).backgroundColor);
  const unchecked = await sidePanel.evaluate((row) => getComputedStyle(row.firstElementChild!).backgroundColor);
  expect(checked).not.toBe(unchecked);
  for (const [row, name] of [[statusBar, 'Status Bar'], [sidePanel, 'Side Panel'], [toolbar, 'Toolbar']] as const) {
    const box = (await row.boundingBox())!;
    const label = (await row.getByText(name, { exact: true }).boundingBox())!;
    expect(box.height).toBeCloseTo(44, 0);
    expect(Math.abs(label.x - box.x - 38)).toBeLessThanOrEqual(1);
  }
});

test('MC-E2 Side Panel shows a check after toggling and reopening View Options', async ({ page }) => {
  await page.goto('/ui/dropdown-menu');
  const trigger = page.getByText('View Options', { exact: true });
  const sidePanel = page.getByRole('checkbox', { name: 'Side Panel', exact: true });
  await trigger.click();
  await sidePanel.click();
  await trigger.click();
  await expect(sidePanel.locator('svg')).toBeVisible();
});

test('MC-E3 Sort By shows a check only on Date', async ({ page }) => {
  await page.goto('/ui/dropdown-menu');
  await page.getByText('Sort By: date', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Date', exact: true }).locator('svg')).toBeVisible();
  for (const name of ['Name', 'Size', 'Type']) {
    const row = page.getByRole('radio', { name, exact: true });
    await expect(row).toBeVisible();
    await expect(row.locator('svg')).toHaveCount(0);
  }
});

test('MC-E4 the File manager context menu checks Show Extensions and List', async ({ page }) => {
  await page.goto('/ui/context-menu');
  const trigger = page.getByText('File manager area', { exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('checkbox', { name: 'Show Extensions', exact: true }).locator('svg')).toBeVisible();
  await expect(menu.getByRole('radio', { name: 'List', exact: true }).locator('svg')).toBeVisible();
  for (const [role, name] of [['checkbox', 'Show Hidden Files'], ['radio', 'Grid']] as const) {
    const row = menu.getByRole(role, { name, exact: true });
    await expect(row).toBeVisible();
    await expect(row.locator('svg')).toHaveCount(0);
  }
});
