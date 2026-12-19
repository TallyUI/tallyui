import { test, expect } from '@playwright/test';

for (const [width, height] of [[390, 844], [1280, 800]] as const) {
  test(`shows the variant photo and category drill crumb at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/catalogue-drill-browse');
    await expect(page.getByTestId('category-tile-15')).toBeVisible();
    // CAT-PILL-HIDE-IN-LEVEL (v2 filter-bar.tsx:511): the Category pill shows at the root and folds away inside a level.
    const categoryPill = page.getByTestId('filter-chip-category');
    await expect(categoryPill).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`catalogue-drill-browse-root-${width}.png`) });
    await page.getByTestId('category-tile-15').click();
    await expect(categoryPill).toHaveCount(0);
    await expect(page.getByTestId('filter-chip-tag')).toBeVisible();
    await page.getByTestId('product-tile-Tee').click();
    await expect(page.getByTestId('variation-tile-81-photo')).toBeVisible();
    await expect(page.getByTestId('variation-tile-81-square')).toBeVisible();
    await expect(page.getByTestId('variation-tile-81-band')).toBeVisible();
    await expect(page.getByTestId('variation-tile-81-words-fade')).toHaveCSS('background-image', /linear-gradient/);
    await expect(page.getByTestId('variations-parent-tile-face')).toBeVisible();
    await expect(page.getByTestId('variations-parent-tile-stack')).toBeAttached();
    // Like its variants, the parent tile shows the price in the store currency and the stock status.
    const parent = page.getByTestId('variations-parent-tile');
    await expect(parent).toContainText('from €20.00');
    await expect(parent).toContainText('In Stock');
    await expect(parent).not.toContainText('$');
    await expect(parent).not.toContainText('Unknown');
    const back = page.getByTestId('products-breadcrumb-back');
    await expect(back).toBeVisible();
    await expect(page.getByTestId('filter-chip-featured')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('filter-chip-inStock')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(back).toHaveText('Clothing');
    await expect(categoryPill).toHaveCount(0);
    if (width === 1280) {
      await expect(page.getByTestId('products-breadcrumb-root')).toHaveText('Categories');
      await expect(page.getByTestId('products-breadcrumb-here')).toHaveText('Tee');
    } else {
      await expect(page.getByTestId('products-breadcrumb-root')).toHaveCount(0);
      await expect(page.getByTestId('products-breadcrumb-sep-0')).toHaveCount(0);
    }
    await page.screenshot({ path: testInfo.outputPath(`catalogue-drill-browse-${width}.png`) });
    await back.click();
    await expect(page.getByTestId('category-level-parent')).toBeVisible();
    await expect(page.getByTestId('filter-chip-featured')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(categoryPill).toHaveCount(0);
  });
}

test('the quick filter accessory is dimmed and inert in the drill and live outside it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await page.getByTestId('category-tile-15').click();
  const pill = page.getByTestId('demo-quick-filter');
  const accessory = page.getByTestId('product-filter-bar-accessory');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await expect(accessory).not.toHaveAttribute('inert');
  await page.getByTestId('product-tile-Tee').click();
  await expect(accessory).toHaveAttribute('inert', '');
  await expect(accessory).toHaveAttribute('aria-disabled', 'true');
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('filter-chip-inStock').focus();
  await page.keyboard.press('Tab');
  await expect(pill).not.toBeFocused();
  await pill.click({ force: true });
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('drill-accessory-1280.png') });
  await page.getByTestId('products-breadcrumb-back').click();
  await expect(accessory).not.toHaveAttribute('inert');
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-pressed', 'false');
});

test('a dimmed pill shows its reason on hover and on keyboard focus, and a press changes nothing', async ({ page }, testInfo) => {
  const reason = 'A product filter; not used inside a product’s variations.';
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await page.getByTestId('category-tile-15').click();
  await page.getByTestId('product-tile-Tee').click();
  const featured = page.getByTestId('filter-chip-featured');
  const tip = page.getByRole('tooltip');
  await expect(featured).toHaveAttribute('aria-disabled', 'true');
  await expect(featured).toHaveCSS('cursor', 'default');
  await expect(featured).toHaveAccessibleName('Featured');
  await expect(featured).toHaveAccessibleDescription(reason);

  await featured.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);
  await page.screenshot({ path: testInfo.outputPath('dimmed-pill-hover.png') });
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await page.getByTestId('filter-chip-inStock').focus();
  await page.keyboard.press('Tab');
  await expect(featured).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(reason);

  const tiles = page.getByTestId(/^variation-tile-\d+$/);
  const count = await tiles.count();
  const look = async () => featured.evaluate((el) => el.outerHTML);
  const before = await look();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await featured.click({ force: true }); // Playwright will not click an aria-disabled element unforced
  await expect(tiles).toHaveCount(count);
  expect(await look()).toBe(before);
  await page.getByTestId('products-breadcrumb-back').click();
  await expect(page.getByTestId('filter-chip-featured')).toHaveAttribute('aria-pressed', 'false');
});

test('the sync button opens Sync and Clear and Refresh above itself, and Clear and Refresh clears the search', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  const sync = page.getByTestId('catalogue-sync');
  await expect(sync).toBeVisible();
  await expect(sync).toHaveAccessibleName('Press to sync, long press for more options');
  await page.getByRole('searchbox').fill('tee');

  await sync.click({ button: 'right' });
  const menu = page.getByTestId('catalogue-sync-menu');
  await expect(menu).toBeVisible();
  await expect(page.getByTestId('catalogue-sync-menu-sync')).toBeVisible();
  await expect(page.getByTestId('catalogue-sync-menu-clear')).toBeVisible();
  const syncBox = (await sync.boundingBox())!;
  // The dropdown's first frame can sit unpositioned at (0, 0); wait for align="end" to line its right edge up with the button's.
  await expect.poll(async () => {
    const box = await menu.boundingBox();
    return box ? Math.round(box.x + box.width) : null;
  }).toBe(Math.round(syncBox.x + syncBox.width));
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(syncBox.y);

  await page.getByTestId('catalogue-sync-menu-clear').click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await sync.click();
  await expect(menu).toHaveCount(0);
});

test('Clear and Refresh leaves the open category level and puts a picked pill back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await page.getByTestId('category-tile-15').click();
  await expect(page.getByTestId('filter-chip-category')).toHaveCount(0);
  const inStock = page.getByTestId('filter-chip-inStock');
  await inStock.click();
  await expect(inStock).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('catalogue-sync').click({ button: 'right' });
  await page.getByTestId('catalogue-sync-menu-clear').click();
  await expect(page.getByTestId('catalogue-sync-menu')).toHaveCount(0);
  await expect(page.getByTestId('category-tile-15')).toBeVisible();
  await expect(page.getByTestId('filter-chip-category')).toBeVisible();
  await expect(inStock).toHaveAttribute('aria-pressed', 'true');
});

// FILTER-PILL-GLYPHS (v2 sale-wide.jpg, search.jpg): each pill draws v2's glyph, hidden from assistive tech as decoration.
test("each filter pill draws v2's glyph before its label", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');

  const folder = 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2';
  for (const [chip, d] of [
    ['inStock', 'M3 21V8l9-4l9 4v13M13 13h4v8H7v-6h6M13 21v-9a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3'],
    ['featured', 'm12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z'],
    ['onSale', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M14.8 9A2 2 0 0 0 13 8h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1-1.8-1M12 7v10'],
    ['category', folder],
    ['tag', folder],
    ['brand', folder],
  ] as const) {
    const glyph = page.getByTestId(`chip-icon-${chip}`);
    await expect(glyph.locator('svg')).toBeVisible();
    await expect(glyph.locator('svg path')).toHaveAttribute('d', d);
    await expect(glyph).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByTestId(`filter-chip-${chip}`).getByTestId(`chip-icon-${chip}`)).toHaveCount(1);
  }
});

test('(SYNC) the footer sync button ends the line and a press runs the demo sync', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await expect(page.getByTestId('category-tile-15')).toBeVisible();
  const footer = page.getByTestId('catalogue-footer');
  const sync = footer.getByRole('button', { name: 'Sync' });
  await expect(sync).toBeVisible();
  await expect(sync).not.toHaveAttribute('aria-busy', 'true');
  expect(await footer.evaluate((node) =>
    node.lastElementChild?.contains(node.querySelector('[data-testid="catalogue-sync"]')) === true
  )).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('catalogue-drill-browse-sync-1280.png') });
  await sync.click();
  await expect(sync).toHaveAttribute('aria-busy', 'true');
  await expect(sync).not.toHaveAttribute('aria-busy', 'true', { timeout: 5_000 });
});

test('(FOOTER-ORDER) the host caption starts the footer and the tally and sync sit at its right, as v2 sale-wide', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/catalogue-drill-browse');
  await expect(page.getByTestId('category-browse-footer')).toHaveText(/^\d+ categories · \d+ products$/);
  await page.getByTestId('category-tile-15').click();
  const footer = (await page.getByTestId('catalogue-footer').boundingBox())!;
  const caption = (await page.getByTestId('demo-catalogue-caption').boundingBox())!;
  const tally = (await page.getByTestId('category-browse-footer').boundingBox())!;
  const sync = (await page.getByTestId('catalogue-sync').boundingBox())!;
  expect(caption.x).toBeLessThan(tally.x);
  expect(tally.x).toBeLessThan(sync.x);
  expect(caption.x - footer.x).toBeLessThan(32);
  expect(footer.x + footer.width - (sync.x + sync.width)).toBeLessThan(32);
  await page.screenshot({ path: testInfo.outputPath('catalogue-footer-order-1280.png') });
});
