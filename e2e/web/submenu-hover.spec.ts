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

test.describe('DropdownMenu', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/ui/dropdown-menu');
    await page.getByText('Actions', { exact: true }).click();
  });

  test('E1 hovering Share opens its sub menu', async ({ page }) => {
    const share = page.getByRole('menuitem', { name: 'Share via...' });
    await share.hover();
    await expect(page.getByRole('menuitem', { name: 'Email' })).toBeVisible();
    await expect(share).toHaveAttribute('aria-expanded', 'true');
  });

  test('E2 a diagonal move from Share to Copy Link keeps the sub menu open', async ({ page }) => {
    const share = page.getByRole('menuitem', { name: 'Share via...' });
    const box = (await share.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await expect(page.getByRole('menuitem', { name: 'Email' })).toBeVisible();
    const link = page.getByRole('menuitem', { name: 'Copy Link' });
    const target = (await link.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.waitForTimeout(400);
    await expect(link).toBeVisible();
    await expect(share).toHaveAttribute('aria-expanded', 'true');
  });

  test('E3 clicking Share after hover keeps Email visible', async ({ page }) => {
    const share = page.getByRole('menuitem', { name: 'Share via...' });
    const email = page.getByRole('menuitem', { name: 'Email' });
    await share.hover();
    await expect(email).toBeVisible();
    await share.click();
    await expect(email).toBeVisible();
  });

  test('E4 hovering Paste closes the Share sub menu', async ({ page }) => {
    const email = page.getByRole('menuitem', { name: 'Email' });
    await page.getByRole('menuitem', { name: 'Share via...' }).hover();
    await expect(email).toBeVisible();
    await page.getByRole('menuitem', { name: 'Paste', exact: true }).hover();
    await expect(email).toHaveCount(0);
  });
});

test.describe('ContextMenu', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/ui/context-menu');
    const trigger = page.getByText('Right-click for nested menu', { exact: true });
    await trigger.scrollIntoViewIfNeeded();
    await longPress(page, trigger);
  });

  test('E5 hovering More Tools opens its sub menu', async ({ page }) => {
    const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
    await more.hover();
    await expect(page.getByRole('menuitem', { name: 'Save As...', exact: true })).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
  });

  test('E6 a diagonal move from More Tools to Print keeps the sub menu open', async ({ page }) => {
    const more = page.getByRole('menuitem', { name: 'More Tools', exact: true });
    const box = (await more.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await expect(page.getByRole('menuitem', { name: 'Save As...', exact: true })).toBeVisible();
    const print = page.getByRole('menuitem', { name: 'Print', exact: true });
    const target = (await print.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.waitForTimeout(400);
    await expect(print).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
  });

  test('E7 hovering Redo closes More Tools', async ({ page }) => {
    const save = page.getByRole('menuitem', { name: 'Save As...', exact: true });
    await page.getByRole('menuitem', { name: 'More Tools', exact: true }).hover();
    await expect(save).toBeVisible();
    await page.getByRole('menuitem', { name: 'Redo', exact: true }).hover();
    await expect(save).toHaveCount(0);
  });
});
