import { test, expect, type Locator, type Page } from '@playwright/test';

// ContextMenu opens on long press (react-native-web's default delay is 450 ms), as in overlay-anchor.spec.ts.
async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

test.use({ viewport: { width: 1280, height: 800 } });

test('CM-E1 the panel is at least 200 px wide with 6 px padding and 44 px rows with 14 px text', async ({ page }) => {
  await page.goto('/ui/context-menu');
  const trigger = page.getByText('Right-click here', { exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveCSS('padding-top', '6px');
  expect((await menu.boundingBox())!.width).toBeGreaterThanOrEqual(200);
  for (const name of ['Cut', 'Copy', 'Paste', 'Select All']) {
    const row = menu.getByRole('menuitem', { name, exact: true });
    await expect(row.getByText(name, { exact: true })).toHaveCSS('font-size', '14px');
    expect((await row.boundingBox())!.height).toBeCloseTo(44, 0);
  }
});

test('CM-E2 checkbox and radio rows are 44 px tall', async ({ page }) => {
  await page.goto('/ui/context-menu');
  const trigger = page.getByText('File manager area', { exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  for (const name of ['Show Hidden Files', 'Show Extensions']) {
    const row = menu.getByRole('checkbox', { name, exact: true });
    expect((await row.boundingBox())!.height).toBeCloseTo(44, 0);
  }
  for (const name of ['List', 'Grid', 'Columns']) {
    const row = menu.getByRole('radio', { name, exact: true });
    expect((await row.boundingBox())!.height).toBeCloseTo(44, 0);
  }
});

test('CM-E3 More Tools is 44 px tall with a chevron at the right edge', async ({ page }) => {
  await page.goto('/ui/context-menu');
  const trigger = page.getByText('Right-click for nested menu', { exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await longPress(page, trigger);
  const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
  const chevron = more.locator('svg');
  await expect(chevron).toBeVisible();
  const row = (await more.boundingBox())!;
  const icon = (await chevron.boundingBox())!;
  expect(row.height).toBeCloseTo(44, 0);
  expect(Math.abs(row.x + row.width - (icon.x + icon.width))).toBeLessThanOrEqual(12);
});
