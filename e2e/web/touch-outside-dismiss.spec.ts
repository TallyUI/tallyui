import { test, expect, type Locator, type Page } from '@playwright/test';

// #2046: on touch, a swipe that starts outside an open Popover or Combobox scrolls the page and leaves it
// open; a tap outside still closes it (v2 / Radix DismissableLayer waits for the click on touch).
// A short phone screen: both demo pages fit in 844 px, and the swipe must really scroll.
test.use({ viewport: { width: 390, height: 400 }, hasTouch: true, isMobile: true });

// Start in the ScrollView's right padding, clear of both contents (checked in each test).
const outsideX = (page: Page) => page.viewportSize()!.width - 10;
const FROM_Y = 380;

// The page's ScrollView: the element under the swipe that scrolls.
const scrollTop = (page: Page) =>
  page.evaluate(([x, y]) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement;
    return el?.scrollTop ?? -1;
  }, [outsideX(page), FROM_Y]);

// Playwright has no swipe: a Chromium touch drag through CDP, which scrolls and sends pointercancel.
// Up from the bottom at the top of the page, down from the top at the end of it.
async function swipe(page: Page, up: boolean) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: outsideX(page), y }] });
  const fromY = up ? FROM_Y : FROM_Y - 200;
  await touch('touchStart', fromY);
  for (let step = 1; step <= 8; step++) await touch('touchMove', fromY + (up ? -25 : 25) * step);
  await touch('touchEnd');
}

async function swipeKeepsOpenThenTapCloses(page: Page, content: Locator) {
  await expect(content).toBeVisible();
  await expect.poll(async () => (await content.boundingBox())?.y ?? 0).toBeGreaterThan(0);
  const box = (await content.boundingBox())!;
  expect(box.x + box.width).toBeLessThan(outsideX(page));
  const before = await scrollTop(page);
  expect(before).toBeGreaterThanOrEqual(0);
  const up = before === 0;
  // The swipe's pointerdown must land outside the content, or the test proves nothing. The listener is
  // installed (awaited) before the swipe, and an unset value fails.
  await content.evaluate(el => document.addEventListener('pointerdown', e => {
    (window as Window & { __downInside?: boolean }).__downInside = el.contains(e.target as Node);
  }, { capture: true, once: true }));
  await swipe(page, up);
  await expect.poll(() => page.evaluate(() => (window as Window & { __downInside?: boolean }).__downInside))
    .toBe(false);
  // It scrolled the swipe's way: down the page after an up-swipe, back up after a down-swipe. -1 (no scroller) fails.
  await expect.poll(async () => {
    const now = await scrollTop(page);
    return now >= 0 && (up ? now > before : now < before);
  }).toBe(true);
  await expect(content).toBeVisible();
  await page.touchscreen.tap(outsideX(page), FROM_Y);
  await expect(content).toBeHidden();
}

test('(T1) Popover: a swipe from outside scrolls and keeps it open; a tap outside closes it', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await page.goto('/ui/popover');
  await page.getByText('Open Popover', { exact: true }).tap();
  await swipeKeepsOpenThenTapCloses(page, page.getByRole('dialog').filter({ hasText: 'Popover Content' }));
});

test('(T2) Combobox: a swipe from outside scrolls and keeps it open; a tap outside closes it', async ({ page }) => {
  await page.goto('/ui/combobox');
  await page.getByTestId('combobox-fixed-trigger').getByRole('combobox').tap();
  await swipeKeepsOpenThenTapCloses(page, page.getByTestId('combobox-fixed-content'));
});
