import { test, expect, type Page } from '@playwright/test';

// #2004: ToastClose hides its ✕ only where the device can hover; a touch-only browser always shows it.
// The innermost element holding both the "Default Toast" title and a ✕ is that toast; the ✕ text sits in the Pressable.
const defaultToast = (page: Page) =>
  page
    .locator('div')
    .filter({ has: page.getByText('Default Toast', { exact: true }) })
    .filter({ has: page.getByText('✕', { exact: true }) })
    .last();
const closeButton = (page: Page) => defaultToast(page).getByText('✕', { exact: true }).locator('..');

async function openToasts(page: Page) {
  await page.goto('/ui/toast');
  await expect(closeButton(page)).toBeAttached();
}

const opacity = (page: Page) => closeButton(page).evaluate(el => getComputedStyle(el).opacity);

test('(T1) desktop: the close button shows only while its toast is hovered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openToasts(page);
  await expect.poll(() => opacity(page)).toBe('0');
  await defaultToast(page).hover();
  await expect.poll(() => opacity(page)).toBe('1');
});

test.describe('touch-only phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('(T2) the close button shows with no hover', async ({ page }) => {
    await openToasts(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    await expect.poll(() => opacity(page)).toBe('1');
  });
});
