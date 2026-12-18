import { test, expect, type Locator, type Page } from '@playwright/test';

// CATALOGUE-GUTTER-12 and FILTER-TEXT-BASE. v2 sale-wide.jpg and categories.jpg start the search field, the In Stock
// pill, the first category tile, the first product tile and the crumb's first pressable on one 12 px gutter from the
// catalogue's left edge, with 8 px between tiles; the search text, pill labels and picker rows are 14 px.
// Screenshots are written only when TALLY_SHOT_DIR is set, so CI writes nothing.
const shotDir = process.env.TALLY_SHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (shotDir) await page.screenshot({ path: `${shotDir}/catalogue-gutter-text-${name}.png` });
};
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('no box');
  return found;
};
const near = (actual: number, expected: number, what: string) =>
  expect(Math.abs(actual - expected), `${what}: ${actual} against ${expected}`).toBeLessThanOrEqual(1);
// The catalogue root is the header's parent.
const rootEdges = (page: Page) => page.getByTestId('catalogue-header').evaluate((el) => {
  const rect = (el.parentElement as HTMLElement).getBoundingClientRect();
  return { left: rect.left, right: rect.right };
});
// The search field's bordered frame, the nearest ancestor of the input that draws a left border.
const searchFrameLeft = (page: Page) => page.getByTestId('catalogue-header').getByRole('searchbox').evaluate((el) => {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (parseFloat(getComputedStyle(at).borderLeftWidth) > 0) return at.getBoundingClientRect().left;
  }
  return Number.NaN;
});

for (const [width, height, name] of [[1280, 800, 'wide'], [360, 740, 'phone']] as const) {
  test(`G1, G2: the catalogue keeps one 12 px gutter at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/pos/catalogue-drill-browse');
    await expect(page.getByTestId('category-tile-all')).toBeVisible();
    const root = await rootEdges(page);
    const gutter = root.left + 12;

    // G1, the categories level. No crumb row is drawn at the root of the browse, so its check is at G2.
    near(await searchFrameLeft(page), gutter, 'search field frame left');
    near((await box(page.getByTestId('filter-chip-inStock'))).x, gutter, 'In Stock pill left');
    near((await box(page.getByTestId('category-tile-all'))).x, gutter, 'All products tile left');
    await expect(page.getByTestId('category-crumb')).toHaveCount(0);
    if (name === 'wide') await shot(page, 'wide-categories');

    // G2, the products level of All products: the back tile first, then the products.
    await page.getByTestId('category-tile-all').click();
    const first = page.getByTestId('category-level-parent');
    const second = page.getByTestId('product-tile-Tee');
    await expect(second).toBeVisible();
    await expect(async () => {
      const a = await box(first);
      const b = await box(second);
      near(a.x, gutter, 'first product tile left');
      near(b.x - (a.x + a.width), 8, 'gap between the first and second tile');
      near((await box(page.getByTestId('category-crumb-root'))).x, gutter, 'category crumb first pressable left');
      // The last column's tile right: the columns the row holds at this tile width and 8 px gap.
      const columns = Math.round((root.right - root.left - 16) / (a.width + 8));
      near(a.x + columns * a.width + (columns - 1) * 8, root.right - 12, 'last column tile right');
      // At 360 the row has two columns, so the second tile is the last column: measured, not derived.
      if (columns === 2) near(b.x + b.width, root.right - 12, 'second (last column) tile right');
    }).toPass({ timeout: 5000 });
    await shot(page, `${name}-products`);

    // The products breadcrumb in a product's variations: at phone only the last parent (Back) is drawn.
    await second.click();
    await expect(page.getByTestId('products-breadcrumb-back')).toBeVisible();
    const crumb = page.getByTestId(name === 'wide' ? 'products-breadcrumb-root' : 'products-breadcrumb-back');
    await expect(async () => {
      near((await box(crumb)).x, gutter, 'products breadcrumb first pressable left');
      near((await box(page.getByTestId('variations-parent-tile'))).x, gutter, 'variations first tile left');
    }).toPass({ timeout: 5000 });
  });
}

test('T1: search text, pill labels and picker rows are 14 px at 1280x800', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await expect(page.getByTestId('category-tile-all')).toBeVisible();
  await expect(page.getByTestId('catalogue-header').getByRole('searchbox')).toHaveCSS('font-size', '14px');
  await expect(page.getByTestId('filter-chip-inStock').getByText('In Stock', { exact: true })).toHaveCSS('font-size', '14px');
  await expect(page.getByTestId('filter-chip-featured').getByText('Featured', { exact: true })).toHaveCSS('font-size', '14px');

  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  const brand = page.getByTestId('filter-chip-group-brand');
  await expect(brand.getByText('Brand', { exact: true })).toHaveCSS('font-size', '14px');
  await brand.click();
  await expect(page.getByTestId('filter-chip-group-brand-acme').getByText('Acme', { exact: true })).toHaveCSS('font-size', '14px');
});
