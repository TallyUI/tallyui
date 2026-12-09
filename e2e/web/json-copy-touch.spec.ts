import { test, expect, type Page } from '@playwright/test';

// #2002: copyOnHover hides a copy button only where the device can hover; a touch-only browser always shows it.
async function openJson(page: Page) {
  await page.goto('/pos/order-detail');
  await page.getByTestId('record-tabs-tab-json').click();
  const copy = page.getByTestId('record-tabs-json-copy-root');
  await expect(copy).toBeAttached();
  return copy;
}

const opacity = (page: Page) => page.getByTestId('record-tabs-json-copy-root').evaluate(el => getComputedStyle(el).opacity);

test('(J1) desktop: the copy button shows only while its row is hovered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openJson(page);
  await expect.poll(() => opacity(page)).toBe('0');
  await page.getByTestId('record-tabs-json-toggle-root').hover();
  await expect.poll(() => opacity(page)).toBe('1');
});

test.describe('touch-only phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('(J2) the copy button shows with no hover, and a tap copies', async ({ page }) => {
    const copy = await openJson(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    await expect.poll(() => opacity(page)).toBe('1');
    await copy.tap();
    await expect(page.getByTestId('order-detail-copied')).toHaveText('Copied to clipboard');
  });
});
