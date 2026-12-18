import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  await page.getByTestId('filter-chip-group-brand').click();
});

test('P1: brand picker rows are 44 px tall', async ({ page }) => {
  for (const term of ['acme', 'zest']) {
    const box = (await page.getByTestId(`filter-chip-group-brand-${term}`).boundingBox())!;
    expect(Math.abs(box.height - 44)).toBeLessThanOrEqual(1);
  }
});

test('P2: a press on the search field above the input line focuses the input', async ({ page }, testInfo) => {
  // locator.click waits for the opened menu to settle where the popover places it.
  const field = page.getByTestId('filter-chip-group-brand-search-field');
  const search = page.getByTestId('filter-chip-group-brand-search');
  await field.click({ position: { x: 40, y: 3 } });
  await expect(search).toBeFocused();
  // The field's 12 px side padding is outside the input: the field's own press focuses it.
  await search.blur();
  await expect(search).not.toBeFocused();
  await field.click({ position: { x: 5, y: 23 } });
  await expect(search).toBeFocused();
  await testInfo.attach('picker-rows-1280.png', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByTestId('filter-chip-group-brand-acme').click();
  await expect(page.getByTestId('filter-chip-group-brand')).toHaveAccessibleName('Acme');
});
