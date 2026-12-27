import { test, expect, type Locator, type Page } from '@playwright/test';

// ContextMenu opens on long press (react-native-web's default delay is 450 ms), as in overlay-anchor.spec.ts.
async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

// The sub menu opens inside its menu, and the menu that grew is placed again up to 150 ms after the first sub item is
// visible (#3382). A position read before that is wrong after it, so wait until it is the same at three reads.
async function settled(item: Locator) {
  const seen: (number | undefined)[] = [];
  await expect.poll(async () => {
    seen.push((await item.boundingBox())?.y);
    const last = seen.slice(-3);
    return last.length === 3 && last[0] !== undefined && last.every((y) => y === last[0]);
  }, { intervals: [250] }).toBe(true);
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
    await share.hover({ position: { x: 10, y: 14 } });
    await expect(page.getByRole('menuitem', { name: 'Email' })).toBeVisible();
    await settled(share);
    const link = page.getByRole('menuitem', { name: 'Copy Link' });
    const trigger = (await share.boundingBox())!;
    const target = (await link.boundingBox())!;
    const startX = trigger.x + 4;
    const startY = trigger.y + (target.y > trigger.y ? trigger.height - 4 : 4);
    const endX = target.x + target.width / 2;
    const endY = target.y + target.height / 2;
    await page.mouse.move(startX, startY);
    expect(await page.evaluate(
      ({ x, y, element }) => document.elementFromPoint(x, y)?.closest('[role="menuitem"]') === element,
      { x: startX, y: startY, element: await share.elementHandle() },
    )).toBe(true);
    for (let step = 1; step <= 12; step++) {
      const t = step / 12;
      await page.mouse.move(startX + (endX - startX) * t, startY + (endY - startY) * t);
      expect(await share.getAttribute('aria-expanded')).toBe('true');
    }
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
    await more.hover({ position: { x: 10, y: 14 } });
    await expect(page.getByRole('menuitem', { name: 'Save As...', exact: true })).toBeVisible();
    await settled(more);
    const print = page.getByRole('menuitem', { name: 'Print', exact: true });
    const trigger = (await more.boundingBox())!;
    const target = (await print.boundingBox())!;
    const startX = trigger.x + 4;
    const startY = trigger.y + (target.y > trigger.y ? trigger.height - 4 : 4);
    const endX = target.x + target.width / 2;
    const endY = target.y + target.height / 2;
    await page.mouse.move(startX, startY);
    expect(await page.evaluate(
      ({ x, y, element }) => document.elementFromPoint(x, y)?.closest('[role="menuitem"]') === element,
      { x: startX, y: startY, element: await more.elementHandle() },
    )).toBe(true);
    for (let step = 1; step <= 12; step++) {
      const t = step / 12;
      await page.mouse.move(startX + (endX - startX) * t, startY + (endY - startY) * t);
      expect(await more.getAttribute('aria-expanded')).toBe('true');
    }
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
