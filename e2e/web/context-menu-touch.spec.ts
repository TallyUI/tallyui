import { test, expect, type Locator, type Page } from '@playwright/test';

// #2081: since #2080 the ContextMenu renders a full-screen overlay that closes it on a press. On touch the menu opens
// during the long press, so the overlay mounts under the finger before the touch ends; these prove the lift does
// not close it (mouse long press is C1-C4 in menu-outside-press.spec.ts), and that a tap away still does.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

// Playwright has no long press: a Chromium touch held through CDP, as touch-outside-dismiss.spec.ts swipes.
// react-native-web's long-press delay is 450 ms, so 900 ms is well past it.
async function touchLongPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function openByTouch(page: Page) {
  await page.goto('/ui/context-menu');
  await touchLongPress(page, page.getByText('Right-click here', { exact: true }));
  const item = page.getByText('Select All', { exact: true });
  await expect(item).toBeVisible();
  // Still open well after the finger lifted: a close on the lift would have landed by now.
  await page.waitForTimeout(500);
  await expect(item).toBeVisible();
  return item;
}

test.describe('ContextMenu touch long press (#2081)', () => {
  test('T1: a touch long press opens the menu and it stays open after the finger lifts', async ({ page }) => {
    await openByTouch(page);
  });

  test('T2: after the long press, a tap far from the menu closes it', async ({ page }) => {
    const item = await openByTouch(page);
    const viewport = page.viewportSize()!;
    const tap = { x: viewport.width - 10, y: viewport.height - 10 };
    // The tap must land clear of the menu, or the test proves nothing.
    const menu = page.getByRole('menu').filter({ hasText: 'Select All' });
    const box = (await menu.boundingBox())!;
    const inside = tap.x >= box.x && tap.x <= box.x + box.width && tap.y >= box.y && tap.y <= box.y + box.height;
    expect(inside).toBe(false);
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(item).not.toBeVisible();
  });

  test('T3: after the long press, a touch tap on an item still picks it and closes the menu', async ({ page }) => {
    const item = await openByTouch(page);
    const box = (await item.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(item).not.toBeVisible();
  });
});
