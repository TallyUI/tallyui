import { test, expect } from '@playwright/test';

test('ComboboxInput, Input.Field and Textarea match the SearchInput placeholder tone', async ({ page }, testInfo) => {
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  const search = page.getByRole('searchbox').first();
  const reference = await search.evaluate((el) => getComputedStyle(el, '::placeholder').color);
  expect(reference).not.toBe(await search.evaluate((el) => getComputedStyle(el).color));

  await page.getByTestId('filter-chip-group-brand').click();
  const brandSearch = page.getByTestId('filter-chip-group-brand-search');
  await expect(brandSearch).toBeVisible();
  await testInfo.attach('filter-chip-group-brand-menu.png', {
    body: await page.getByTestId('filter-chip-group-brand-menu').screenshot(),
    contentType: 'image/png',
  });
  expect(await brandSearch.evaluate((el) => getComputedStyle(el, '::placeholder').color)).toBe(reference);

  for (const tag of ['input', 'textarea']) {
    await page.goto(`/ui/${tag}`);
    const fields = page.locator(`${tag}[placeholder]`);
    await expect(fields.first()).toBeVisible();
    const colours = await fields.evaluateAll((els) => els.map((el) => getComputedStyle(el, '::placeholder').color));
    expect(colours.length).toBeGreaterThanOrEqual(1);
    for (const colour of colours) expect(colour).toBe(reference);
  }
});
