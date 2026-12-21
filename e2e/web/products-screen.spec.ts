import { expect, test, type Locator, type Page } from '@playwright/test';

const ALL = ['beanie', 'scarf', 'gift-card', 'mug', 'tee'];
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/products-screen');
  await expect(page.getByTestId('products-showing')).toBeVisible();
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function expectRows(page: Page, ids: string[]) {
  await expect(page.getByTestId('products-showing')).toHaveText(`Showing ${ids.length} of 5`);
  for (const id of ALL) {
    await expect(page.getByTestId(`product-row-${id}`)).toHaveCount(ids.includes(id) ? 1 : 0);
  }
}

test.describe('Navigation at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('(W1) the rail marks products current and links back to the POS index', async ({ page }) => {
    const rail = page.getByTestId('nav-rail');
    await expect(rail).toBeVisible();
    await expect(rail.getByTestId('nav-item-products')).toHaveAttribute('aria-current', 'page');
    const ids = await rail
      .locator('[data-testid^="nav-item-"]:not([data-testid$="-badge"])')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')));
    expect(ids).toEqual([
      'nav-item-pos', 'nav-item-products', 'nav-item-orders',
      'nav-item-customers', 'nav-item-reports', 'nav-item-settings',
    ]);
    await rail.getByTestId('nav-item-pos').click();
    await expect(page).toHaveURL((url) => url.pathname === '/pos');
    await expect(page.getByRole('link', { name: 'Customers screen' })).toBeVisible();
  });
});

test.describe('Navigation at 360x640', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('(W2) the menu at the top opens the drawer with a link back to the POS index', async ({ page }) => {
    await expect(page.getByTestId('nav-rail')).toHaveCount(0);
    const menu = page.getByTestId('register-bar-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toBeInViewport({ ratio: 1 });
    const box = (await menu.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(48);
    await menu.click();
    const panel = page.getByTestId('nav-drawer-panel');
    await expect(panel).toBeVisible();
    await panel.getByTestId('nav-item-pos').click();
    await expect(page).toHaveURL((url) => url.pathname === '/pos');
    await expect(page.getByRole('link', { name: 'Customers screen' })).toBeVisible();
  });
});

test("(PRICE-RANGE) the Tee's Price cell reads v2's range once, labelled as one string", async ({ page }) => {
  const price = page.getByTestId('product-row-tee').getByTestId('product-price-range');
  await expect(price).toHaveCount(1);
  await expect(price).toHaveText('€25.00 - €28.00');
  await expect(price).toHaveAttribute('aria-label', '€25.00 - €28.00');
});

test.describe('Phone 360', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('(E-PH) at 360 the list runs edge to edge under a 16 px gutter, as v2', async ({ page }) => {
    const card = page.getByTestId('products-card');
    const box = (await card.boundingBox())!;
    expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 360)).toBeLessThanOrEqual(1);
    await expect(card).toHaveCSS('border-left-width', '0px');
    await expect(card).toHaveCSS('border-top-left-radius', '0px');
    await expect(card).toHaveCSS('border-top-width', '1px');
    const search = (await page.getByTestId('products-search').locator('xpath=..').boundingBox())!;
    expect(Math.abs(search.x - 8)).toBeLessThanOrEqual(1);
    const bar = (await page.getByTestId('product-filter-bar').boundingBox())!;
    expect(Math.abs(bar.y - (search.y + search.height) - 16)).toBeLessThanOrEqual(1);
    const footer = page.getByTestId('products-showing').locator('xpath=..');
    const footerBox = (await footer.boundingBox())!;
    expect(Math.abs(footerBox.y - (box.y + box.height) - 8)).toBeLessThanOrEqual(1);
    await expect(footer).toHaveCSS('padding-top', '0px');
    await expect(footer).toHaveCSS('padding-left', '16px');
    await expect(footer).toHaveCSS('padding-bottom', '16px');
  });

  test("(PHONE-PRICE-RANGE) at 360 the Tee's row reads v2's lowest – highest, not from", async ({ page }) => {
    await expect(page.getByTestId('product-table-list')).toBeVisible();
    const tee = page.getByTestId('product-row-tee');
    await expect(tee.getByTestId('product-price-range')).toHaveText('€25.00–€28.00');
    await expect(tee.getByTestId('product-price-range')).toHaveAttribute('aria-label', '€25.00 – €28.00');
    await expect(tee).not.toContainText('from');
  });

  test("(PHONE-SALE-TAG) at 360 the mug's row shows its struck regular price before the price, and its sub line is not clipped", async ({ page }) => {
    await expect(page.getByTestId('product-table-list')).toBeVisible();
    const mug = page.getByTestId('product-row-mug');
    const regular = mug.getByText('€12.00', { exact: true });
    await expect(regular).toBeVisible();
    await expect(regular).toHaveCSS('text-decoration-line', 'line-through');
    // A screen reader hears the sale price once and first, then "(was …)": the struck price is aria-hidden and the
    // words are visually hidden text after the sale price (a generic div may not carry an aria-label).
    const price = regular.locator('xpath=..');
    const spoken = await price.ariaSnapshot();
    expect(spoken).toMatch(/€9\.00 \(was €12\.00\)/);
    expect(spoken).not.toMatch(/€12\.00[^]*€9\.00/);
    const words = price.getByText('(was €12.00)', { exact: true });
    await expect(words).toHaveCount(1);
    const box = await words.boundingBox();
    expect(box === null || (box.width <= 1 && box.height <= 1)).toBe(true);
    const sub = mug.getByTestId('product-list-sub');
    await expect(sub).toHaveText('MUG · Kitchen, Gifts');
    expect(await sub.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});

test.describe('Phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("T-phone: at 390 the products draw as v2's touch rows with every column's data", async ({ page }) => {
    await expect(page.getByTestId('product-table-list')).toBeVisible();
    await expect(page.getByTestId('product-table-head-name')).toHaveCount(0);
    await expectRows(page, ['beanie', 'gift-card', 'mug', 'tee']);
    const beanie = page.getByTestId('product-row-beanie');
    await expect(beanie.getByTestId('product-list-sub')).toHaveText('BEANIE · Hats');
    await expect(beanie.getByText(/18/)).toBeVisible();
    await expect(beanie.getByText('(52)')).toBeVisible();
    const tee = page.getByTestId('product-row-tee');
    await expect(tee.getByTestId('product-list-sub')).toHaveText('Clothing');
    await expect(tee.getByTestId('product-list-option')).toHaveText('Size: XS, S, M, L, XL');
    await expect(tee.getByTestId('product-list-variations')).toHaveText('5 variations');
  });
});

test("(GLYPHS) each filter pill draws v2's glyph before its label", async ({ page }) => {
  const folder = 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2';
  for (const [chip, d] of [
    ['inStock', 'M3 21V8l9-4l9 4v13M13 13h4v8H7v-6h6M13 21v-9a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3'],
    ['onSale', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M14.8 9A2 2 0 0 0 13 8h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1-1.8-1M12 7v10'],
    ['category', folder],
    ['tag', folder],
  ] as const) {
    const glyph = page.getByTestId(`chip-icon-${chip}`);
    await expect(glyph.locator('svg')).toBeVisible();
    await expect(glyph.locator('svg path')).toHaveAttribute('d', d);
    await expect(glyph).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByTestId(`filter-chip-${chip}`).getByTestId(`chip-icon-${chip}`)).toHaveCount(1);
  }
});

test('T1: In Stock is on at load and hides the out-of-stock scarf', async ({ page }) => {
  await expect(page.getByTestId('filter-chip-inStock')).toHaveAttribute('aria-pressed', 'true');
  await expectRows(page, ['beanie', 'gift-card', 'mug', 'tee']);
});

test('T2: In Stock off shows every product', async ({ page }) => {
  await page.getByTestId('filter-chip-inStock').click();
  await expectRows(page, ALL);
  await expect(page.getByTestId('product-row-scarf')).toBeVisible();
});

test('T3: the search narrows to the mug', async ({ page }) => {
  await page.getByTestId('products-search').fill('mug');
  await expectRows(page, ['mug']);
  await expect(page.getByTestId('product-row-mug')).toContainText('Enamel Mug');
});

test('T4: On Sale keeps only the mug', async ({ page }) => {
  await expect(page.getByTestId('products-search')).toHaveValue('');
  await page.getByTestId('filter-chip-onSale').click();
  await expectRows(page, ['mug']);
});

test('T5: the Hats category keeps only the beanie', async ({ page }) => {
  await page.getByTestId('filter-chip-category').click();
  await page.getByTestId('filter-chip-category-hats').click();
  await expectRows(page, ['beanie']);
  await expect(page.getByTestId('product-row-beanie')).toContainText('Wool Beanie');
});

test('T5b: the Winter tag keeps the beanie, and the scarf once In Stock is off', async ({ page }) => {
  await page.getByTestId('filter-chip-tag').click();
  await page.getByTestId('filter-chip-tag-winter').click();
  await expectRows(page, ['beanie']);
  await expect(page.getByTestId('filter-chip-tag')).toHaveText('Winter');
  await page.getByTestId('filter-chip-inStock').click();
  await expectRows(page, ['beanie', 'scarf']);
});

test('T5c: the Tag pill sits right after Category, and its picker lists the three tags by name', async ({ page }) => {
  const category = (await page.getByTestId('filter-chip-category').boundingBox())!;
  const tag = page.getByTestId('filter-chip-tag');
  const box = (await tag.boundingBox())!;
  expect(box.x).toBeGreaterThan(category.x + category.width - 1);
  expect(Math.abs(box.y + box.height / 2 - (category.y + category.height / 2))).toBeLessThanOrEqual(2);
  await expect(tag).toHaveText('Tag');
  await tag.click();
  await expect(page.getByTestId('filter-chip-tag-gift-idea')).toBeVisible();
  await expect(page.getByTestId('filter-chip-tag-gift-idea')).toHaveText('Gift idea');
  await expect(page.getByTestId('filter-chip-tag-organic')).toBeVisible();
  await expect(page.getByTestId('filter-chip-tag-organic')).toHaveText('Organic');
  await expect(page.getByTestId('filter-chip-tag-winter')).toBeVisible();
  await expect(page.getByTestId('filter-chip-tag-winter')).toHaveText('Winter');
});

test('T6: screenshots in the default state, light and dark', async ({ page }) => {
  await expectRows(page, ['beanie', 'gift-card', 'mug', 'tee']);
  test.skip(process.env.TALLYUI_SHOTS !== '1', 'set TALLYUI_SHOTS=1 to retake the tracked screenshots');
  const dir = 'docs/v2-parity/screens/tallyui/products-screen';
  await page.screenshot({ path: `${dir}/tallyui-light.jpg`, type: 'jpeg', quality: 70 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/pos/products-screen');
  await expectRows(page, ['beanie', 'gift-card', 'mug', 'tee']);
  await page.screenshot({ path: `${dir}/tallyui-dark.jpg`, type: 'jpeg', quality: 70 });
});

test('T7: the table sits in a bordered card with Showing under it', async ({ page }) => {
  const card = page.getByTestId('products-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('product-row-beanie')).toHaveCount(1);
  await expect(card.getByTestId('products-showing')).toHaveCount(0);
  await expect(card).toHaveCSS('border-top-width', '1px');
  const cardBox = await card.boundingBox();
  const showingBox = await page.getByTestId('products-showing').boundingBox();
  expect(showingBox!.y).toBeGreaterThanOrEqual(cardBox!.y + cardBox!.height - 1);
  const footer = (await page.getByTestId('products-showing').locator('xpath=..').boundingBox())!;
  expect(Math.abs(footer.y - (cardBox!.y + cardBox!.height) - 8)).toBeLessThanOrEqual(1);
  const search = (await page.getByTestId('products-search').locator('xpath=..').boundingBox())!;
  const bar = (await page.getByTestId('product-filter-bar').boundingBox())!;
  expect(Math.abs(bar.y - (search.y + search.height) - 12)).toBeLessThanOrEqual(1);
});

test('T8: the tee shows its Size line and "5 variations" with the chevron after', async ({ page }) => {
  const tee = page.getByTestId('product-row-tee');
  await expect(tee.getByTestId('product-variant-option')).toHaveText('Size: XS, S, M, L, XL');
  const count = tee.getByTestId('product-variation-count');
  await expect(count).toHaveText('5 variations');
  const variations = tee.getByTestId('product-variations');
  await expect(variations).toBeVisible();
  const chevron = variations.locator('svg');
  await expect(chevron).toBeVisible();
  const line = tee.getByTestId('product-variant-option');
  const label = line.getByText('Size:');
  expect(await label.evaluate((node) => getComputedStyle(node).fontSize)).toBe(
    await line.evaluate((node) => getComputedStyle(node).fontSize),
  );
  const countBox = await count.boundingBox();
  const chevronBox = await chevron.boundingBox();
  expect(chevronBox!.x).toBeGreaterThan(countBox!.x + countBox!.width - 1);
  await expect(page.getByTestId('product-row-beanie').getByTestId('product-variant-option')).toHaveCount(0);
});

test('T9: opens sorted by Product name ascending with the up arrow, and a click reverses it', async ({ page }) => {
  const header = page.locator('[aria-sort]').filter({ has: page.getByTestId('product-table-sort-name') });
  const rows = page.locator('[data-testid^="product-row-"]');
  const rowIds = () => rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')!.slice('product-row-'.length)));

  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.getByTestId('product-table-sort-name-asc')).toBeVisible();
  await expect.poll(rowIds).toEqual(['mug', 'gift-card', 'tee', 'beanie']);

  await page.getByTestId('product-table-sort-name').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(page.getByTestId('product-table-sort-name-desc')).toBeVisible();
  await expect.poll(rowIds).toEqual(['beanie', 'tee', 'gift-card', 'mug']);
});

// The horizontal centre of a box, or of the union of an element's text nodes (a Range, so a wide cell or icon does not count).
const centreX = (box: { x: number; width: number }) => box.x + box.width / 2;
const textCentreX = (locator: Locator) => locator.evaluate((element) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let left = Infinity;
  let right = -Infinity;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
  }
  return (left + right) / 2;
});

test("T-geom: v2's 80 px centred thumb, centred Stock and text-sm secondary text", async ({ page }) => {
  await page.getByTestId('filter-chip-inStock').click();
  await expectRows(page, ALL);
  const mug = page.getByTestId('product-row-mug');
  const imageCell = mug.locator('[role="cell"]').first();
  const img = imageCell.locator('img');
  await expect(img).toHaveCount(1);
  // RN-web draws the picture inside the 1 px bordered Image root, so the root (the img's parent) is the 80 px thumb.
  const imgBox = (await img.locator('xpath=..').boundingBox())!;
  expect(Math.abs(imgBox.width - 80)).toBeLessThanOrEqual(1);
  expect(Math.abs(imgBox.height - 80)).toBeLessThanOrEqual(1);
  expect(Math.abs(centreX(imgBox) - centreX((await imageCell.boundingBox())!))).toBeLessThanOrEqual(1);

  const quantity = mug.getByTestId('product-stock-quantity');
  const stockCell = quantity.locator('xpath=ancestor::*[@role="cell"][1]');
  const cellCentre = centreX((await stockCell.boundingBox())!);
  expect(Math.abs(await textCentreX(page.getByTestId('product-table-head-stock')) - cellCentre)).toBeLessThanOrEqual(2);
  expect(Math.abs(await textCentreX(quantity) - cellCentre)).toBeLessThanOrEqual(2);
  const toggle = (await mug.getByTestId('product-manage-stock').boundingBox())!;
  const manage = mug.getByText('Manage', { exact: true });
  const label = (await manage.boundingBox())!;
  const rowLeft = Math.min(toggle.x, label.x);
  const rowRight = Math.max(toggle.x + toggle.width, label.x + label.width);
  expect(Math.abs((rowLeft + rowRight) / 2 - cellCentre)).toBeLessThanOrEqual(2);

  // text-sm, as v2: the theme's v2 scale (packages/theme/src/scale.css) resolves it to 14 px x 0.929, up from text-xs's 12 px.
  await expect(manage).toHaveCSS('font-size', '13.006px');
  await expect(manage).toHaveCSS('font-weight', '500');
  await expect(page.getByTestId('product-row-tee').getByTestId('product-variation-count')).toHaveCSS('font-size', '13.006px');
  // v2's count is a ghost Button whose text is font-ui, weight 500.
  await expect(page.getByTestId('product-row-tee').getByTestId('product-variation-count')).toHaveCSS('font-weight', '500');
});

test('T10: Sync sits after the count below the card and leaves the count unchanged', async ({ page }) => {
  const sync = page.getByTestId('products-sync');
  const showing = page.getByTestId('products-showing');
  await expect(sync).toBeVisible();
  await expect(sync).toHaveAccessibleName('Sync');
  const button = (await sync.boundingBox())!;
  const count = (await showing.boundingBox())!;
  const card = (await page.getByTestId('products-card').boundingBox())!;
  expect(button.x).toBeGreaterThanOrEqual(count.x + count.width);
  expect(Math.abs(button.y + button.height / 2 - (count.y + count.height / 2))).toBeLessThanOrEqual(4);
  expect(button.y).toBeGreaterThanOrEqual(card.y + card.height);
  expect(button.y + button.height).toBeLessThan(card.y + card.height + 60);
  const before = await showing.innerText();
  await sync.click();
  await expect(showing).toHaveText(before);
});

test('T-search: the search box is 640 px at 1280 and full width at 390', async ({ page }) => {
  const box = () => page.getByTestId('products-search').locator('xpath=..').boundingBox();
  expect(Math.abs((await box())!.width - 640)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId('products-search')).toBeVisible();
  const phone = (await box())!;
  expect(phone.width).toBeLessThan(390);
  expect(phone.width).toBeGreaterThanOrEqual(390 - 2 * 8 - 2);
});

test('T-H1: no header bar: neither the root "pos" bar nor a "Products screen" title draws, as v2', async ({ page }) => {
  await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Products screen', { exact: true })).toHaveCount(0);
  const frame = (await page.getByTestId('products-search').locator('xpath=..').boundingBox())!;
  expect(frame.y).toBeLessThan(24);
});
