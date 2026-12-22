import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/products-edit');
});

test('renames a product from its Product cell', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const button = row.getByTestId('product-edit-name');
  await expect(button).toHaveText('Wool Beanie');
  await button.click();
  const name = row.getByRole('textbox', { name: 'Name' });
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await name.fill('Wool Hat');
  await name.press('Enter');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-name')).toHaveText('Wool Hat');
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
});

test('Shift+Enter mid-name keeps the caret where the break was', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByTestId('product-edit-name').click();
  const name = row.getByRole('textbox', { name: 'Name' });
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await name.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
  await page.keyboard.type('X');
  await name.press('Shift+Enter');
  await expect(name).toHaveValue('WoolX Beanie');
  expect(await name.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(6);
  await page.keyboard.type('Z');
  await expect(name).toHaveValue('WoolX ZBeanie');
});

test('a pasted multi-line name keeps the caret after the paste', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByTestId('product-edit-name').click();
  const name = row.getByRole('textbox', { name: 'Name' });
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await name.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
  await page.keyboard.insertText('Red\nKnit ');
  await expect(name).toHaveValue('Wool Red Knit Beanie');
  expect(await name.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(14);
  await page.keyboard.type('Z');
  await expect(name).toHaveValue('Wool Red Knit ZBeanie');
});

test('refuses a blank name from the Product cell', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByTestId('product-edit-name').click();
  const name = row.getByRole('textbox', { name: 'Name' });
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await name.fill('   ');
  await name.press('Enter');
  await expect(row.getByTestId('product-edit-error')).toHaveText('Enter a name.');
});

test('a long name shrinks back to one line without losing the screen', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByTestId('product-edit-name').click();
  const name = row.getByRole('textbox', { name: 'Name' });
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  expect((await name.boundingBox())!.height).toBe(44);
  await name.fill('A very long product name '.repeat(30));
  await expect.poll(async () => (await name.boundingBox())!.height).toBeGreaterThan(150);
  await name.fill('Hat');
  await expect.poll(async () => (await name.boundingBox())!.height).toBe(44);
  await name.press('Enter');
  await expect(row.getByTestId('product-edit-name')).toHaveText('Hat');
});

test('saves a trimmed barcode and reads it back on focus', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const barcode = row.getByRole('textbox', { name: 'Barcode' });
  await barcode.focus();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await barcode.fill('  4006381333931  ');
  await barcode.press('Enter');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(barcode).toHaveValue('4006381333931');
  await row.getByRole('textbox', { name: 'Regular price' }).focus();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await barcode.focus();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(barcode).toHaveValue('4006381333931');
});

test("refuses a duplicate barcode with the store's message and keeps the old one", async ({ page }) => {
  const row = page.getByTestId('product-row-scarf');
  const barcode = row.getByRole('textbox', { name: 'Barcode' });
  await barcode.focus();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await barcode.fill('5012345678900');
  await barcode.press('Enter');
  await expect(row.getByTestId('product-edit-notice')).toContainText('is already on another variant.');
  await expect(barcode).toHaveValue('');
});

test("leaves the multi-variant row's barcode read-only", async ({ page }) => {
  const row = page.getByTestId('product-row-tee');
  await expect(row.getByTestId('product-edit-barcode')).toHaveCount(0);
  await expect(row.getByTestId('product-barcode')).toBeVisible();
});

test('a 13-digit barcode fits its box at 1280', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const barcode = row.getByRole('textbox', { name: 'Barcode' });
  await expect(barcode).toHaveValue('5012345678900');
  expect(await barcode.evaluate((el: HTMLInputElement) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('saves a regular price and reads it back on focus', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(regular).toHaveValue('18.00');
  await expect(row.getByText('At Shop')).toBeVisible();
  await regular.fill('19.50');
  await regular.press('Enter');
  await expect(regular).toHaveValue('19.50');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.blur();
  await regular.focus();
  await expect(regular).toHaveValue('19.50');
});

test('shows the store snapshot when it differs from the displayed price', async ({ page }) => {
  const row = page.getByTestId('product-row-scarf');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(regular).toHaveValue('60.00');
  await regular.press('Tab');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.focus();
  await expect(regular).toHaveValue('60.00');
});

test('shows the fresh price and a dismissible notice on conflict', async ({ page }) => {
  await page.getByTestId('products-edit-store-change').click();
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByRole('textbox', { name: 'Regular price' });
  await regular.focus();
  await expect(row.getByText('At Shop')).toBeVisible();
  await regular.fill('21.00');
  await regular.press('Enter');
  const notice = row.getByTestId('product-edit-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('The store has changed this to');
  await expect(notice).toContainText('Nothing was saved.');
  await expect(regular).toHaveValue('19.00');
  await row.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('shows a notice for a missing product', async ({ page }) => {
  const row = page.getByTestId('product-row-gift-card');
  await row.getByRole('textbox', { name: 'Regular price' }).focus();
  await expect(row.getByTestId('product-edit-notice').getByText('This product is no longer in the store.')).toBeVisible();
});

test('edits stock on hand at the snapshot location', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const stock = row.getByRole('textbox', { name: 'Stock on hand' });
  await stock.focus();
  await expect(stock).toHaveValue('52');
  await expect(row.getByText('At Shop')).toBeVisible();
  await stock.fill('50');
  await stock.press('Enter');
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(stock).toHaveValue('50');
});

for (const width of [1280, 360]) {
  test(`regular and sale price boxes do not overlap and fit their columns at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pos/products-edit');
    for (const id of ['product-row-beanie', 'product-row-scarf', 'product-row-gift-card']) {
      const row = page.getByTestId(id);
      const regularInput = row.getByTestId('product-edit-basePrice');
      const saleInput = row.getByTestId('product-edit-salePrice');
      if (width === 360) await saleInput.scrollIntoViewIfNeeded();
      const regular = (await regularInput.boundingBox())!;
      const sale = (await saleInput.boundingBox())!;
      expect(regular.x + regular.width).toBeLessThanOrEqual(sale.x + 0.5);
      const regularCell = (await regularInput.locator('xpath=ancestor::*[@role="cell"][1]').boundingBox())!;
      const saleCell = (await saleInput.locator('xpath=ancestor::*[@role="cell"][1]').boundingBox())!;
      for (const [input, cell] of [[regular, regularCell], [sale, saleCell]] as const) {
        expect(input.x).toBeGreaterThanOrEqual(cell.x - 0.5);
        expect(input.x + input.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
      }
    }
  });
}

test('the edit table scrolls sideways at 360 and its rows keep their 1280 height', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const scroll = page.getByTestId('products-edit-scroll');
  const wideHeight = (await row.boundingBox())!.height;

  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  const narrowHeight = (await row.boundingBox())!.height;
  expect(Math.abs(narrowHeight - wideHeight)).toBeLessThanOrEqual(0.5);
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  // The content is about 1272 px wide on macOS and wider with other fonts, so 1280 px is too close to tell.
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.reload();
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
});

test('stock input spans the centred Stock cell with centred digits', async ({ page }) => {
  const stock = page.getByTestId('product-edit-stockOnHand').first();
  await expect(stock).toHaveCSS('text-align', 'center');
  const cell = stock.locator('xpath=ancestor::*[@role="cell"][1]');
  const cellBox = (await cell.boundingBox())!;
  const cellCentre = cellBox.x + cellBox.width / 2;
  const box = (await stock.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - cellCentre)).toBeLessThanOrEqual(2);
  expect(box.width).toBeGreaterThanOrEqual(cellBox.width - 2 * 12 - 2);
  expect(box.width).toBeLessThanOrEqual(cellBox.width - 2 * 12 + 1);
  const toggle = (await cell.getByTestId('product-manage-stock').boundingBox())!;
  const manage = cell.getByText('Manage', { exact: true });
  const label = (await manage.boundingBox())!;
  const rowCentre = (Math.min(toggle.x, label.x) + Math.max(toggle.x + toggle.width, label.x + label.width)) / 2;
  expect(Math.abs(rowCentre - cellCentre)).toBeLessThanOrEqual(2);
  // font-medium, as v2's Label (monorepo packages/components/src/label/index.web.tsx).
  await expect(manage).toHaveCSS('font-weight', '500');
});

test('locks a sale price absent from the snapshot', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  await row.getByRole('textbox', { name: 'Sale price' }).focus();
  await expect(row.getByTestId('product-edit-locked')).toBeVisible();
});

test('leaves the multi-variant row read-only', async ({ page }) => {
  const row = page.getByTestId('product-row-tee');
  await expect(row).toBeVisible();
  await expect(row.getByTestId('product-edit-basePrice')).toHaveCount(0);
});

test.describe('the edit sheet', () => {
  const sheet = (page: Page) => page.getByTestId('product-edit-sheet');
  async function openSheet(page: Page, id: string) {
    await page.getByTestId('products-edit-open-' + id).click();
    await expect(sheet(page)).toBeVisible();
    await expect(page.getByTestId('product-edit-sheet-busy')).toHaveCount(0);
  }
  async function closeSheet(page: Page) {
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
  }

  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 667 }]) {
    test(`Name label and input at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openSheet(page, 'beanie');
      const panel = sheet(page);
      let previous: Awaited<ReturnType<typeof panel.boundingBox>> = null;
      await expect.poll(async () => {
        const box = await panel.boundingBox();
        const settled = box !== null && previous !== null && box.x === previous.x && box.y === previous.y &&
          box.width === previous.width && box.height === previous.height;
        previous = box;
        return settled;
      }).toBe(true);
      const row = panel.getByTestId('product-edit-sheet-row-name');
      const label = (await row.getByText('Name', { exact: true }).boundingBox())!;
      const input = (await row.getByTestId('product-edit-sheet-input-name').boundingBox())!;
      if (viewport.width === 1280) {
        expect(input.x).toBeGreaterThan(label.x + label.width);
        expect(input.y).toBeLessThan(label.y + label.height);
        expect(label.y).toBeLessThan(input.y + input.height);
      } else {
        expect(input.y).toBeGreaterThan(label.y + label.height);
      }
    });
  }

  test('the name input is the sheet\'s white', async ({ page }) => {
    await openSheet(page, 'beanie');
    const fill = await sheet(page).evaluate(el => getComputedStyle(el).backgroundColor);
    const name = page.getByTestId('product-edit-sheet-input-name');
    expect(await name.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(fill);
  });

  test('opens the sheet from a row and saves a name', async ({ page }) => {
    await expect(page.getByTestId('products-edit-open-beanie')).toHaveAccessibleName('Edit Wool Beanie');
    await openSheet(page, 'beanie');
    const name = page.getByTestId('product-edit-sheet-input-name');
    await expect(name).toHaveValue('Wool Beanie');
    await name.fill('Wool Hat');
    await page.getByTestId('product-edit-sheet-save-name').click();
    await expect(page.getByTestId('product-edit-sheet-save-name')).toBeDisabled();
    await expect(page.getByTestId('product-edit-sheet-busy')).toHaveCount(0);
    await expect(name).toHaveValue('Wool Hat');
    await expect(page.getByTestId('product-edit-sheet-notice-name')).toHaveCount(0);
    await expect(page.getByTestId('product-row-beanie').getByTestId('product-edit-name')).toHaveText('Wool Hat');
    await closeSheet(page);
    await openSheet(page, 'beanie');
    await expect(name).toHaveValue('Wool Hat');
  });

  test("shows the store's name on a conflict and saves nothing", async ({ page }) => {
    await page.getByTestId('products-edit-store-rename').click();
    await openSheet(page, 'beanie');
    const name = page.getByTestId('product-edit-sheet-input-name');
    await expect(name).toHaveValue('Wool Beanie');
    await name.fill('Wool Hat');
    await page.getByTestId('product-edit-sheet-save-name').click();
    const notice = page.getByTestId('product-edit-sheet-notice-name');
    await expect(notice).toContainText('The store has changed this to');
    await expect(notice).toContainText('Nothing was saved.');
    await expect(notice).toContainText('Wool Beanie Classic');
    await expect(name).toHaveValue('Wool Hat');
    await closeSheet(page);
    await openSheet(page, 'beanie');
    await expect(name).toHaveValue('Wool Beanie Classic');
  });

  test('asks before a status that takes the product off the till', async ({ page }) => {
    await openSheet(page, 'scarf');
    const select = page.getByTestId('product-edit-sheet-status-select');
    await expect(select).toContainText('Published');
    await select.click();
    await page.getByTestId('product-edit-sheet-status-select-draft').click();
    await expect(select).toContainText('Draft');
    await page.getByTestId('product-edit-sheet-save-status').click();
    const confirm = page.getByTestId('product-edit-sheet-status-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Take this product off the till?');
    await expect(confirm).toContainText("removes Cashmere Scarf from the till's product list");
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    await closeSheet(page);
    await openSheet(page, 'scarf');
    await expect(select).toContainText('Published');
  });

  test("shows the SKU read-only with the store's reason", async ({ page }) => {
    await openSheet(page, 'beanie');
    await expect(page.getByTestId('product-edit-sheet-readonly-sku')).toContainText('The SKU is edited on the variant.');
    await expect(page.getByTestId('product-edit-sheet-input-sku')).toHaveCount(0);
  });

  test("saves categories in the store's order", async ({ page }) => {
    await openSheet(page, 'scarf');
    const category = (id: string) => page.getByTestId('product-edit-sheet-category-' + id);
    await expect(category('scarves')).toBeChecked();
    await category('hats').click();
    await page.getByTestId('product-edit-sheet-save-categories').click();
    await expect(page.getByTestId('product-edit-sheet-save-categories')).toBeDisabled();
    await expect(page.getByTestId('product-edit-sheet-busy')).toHaveCount(0);
    await closeSheet(page);
    await openSheet(page, 'scarf');
    await expect(category('hats')).toBeChecked();
    await expect(category('scarves')).toBeChecked();
    await expect(category('winter')).not.toBeChecked();
  });
});

test.describe('stock input under a coarse pointer', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true });

  test('the stock input takes taps along its bottom edge and the Manage switch takes taps at its centre', async ({ page }) => {
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
    const input = page.getByTestId('product-edit-stockOnHand').first();
    const cell = input.locator('xpath=ancestor::*[@role="cell"][1]');
    await expect(cell.getByTestId('min-target-band').first()).toBeAttached();

    const hits = await cell.evaluate((el) => {
      const box = el.querySelector('[data-testid="product-edit-stockOnHand"]')!.getBoundingClientRect();
      const switchBox = el.querySelector('[data-testid="product-manage-stock"]')!.getBoundingClientRect();
      const y = box.y + box.height - 2;
      return [box.x + 4, box.x + box.width / 2, box.x + box.width - 4, switchBox.x + switchBox.width / 2].map((x) =>
        document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'));
    });
    for (const hit of hits) expect(hit).toBe('product-edit-stockOnHand');

    const hitsSwitch = await cell.getByTestId('product-manage-stock').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return hit?.closest('[data-testid="product-manage-stock"]') != null;
    });
    expect(hitsSwitch).toBe(true);
  });
});

test('the edit sheet ends with Sync at the start and Close at the end, as v2', async ({ page }) => {
  await page.getByTestId('products-edit-open-beanie').click();
  const sheet = page.getByTestId('product-edit-sheet');
  const foot = page.getByTestId('product-edit-sheet-footer');
  await expect(foot).toBeVisible();
  const sync = page.getByTestId('products-edit-sync');
  const close = page.getByTestId('product-edit-sheet-footer-close');
  const syncBox = (await sync.boundingBox())!;
  const closeBox = (await close.boundingBox())!;
  expect(Math.abs(syncBox.y - closeBox.y)).toBeLessThan(2);
  expect(syncBox.x).toBeLessThan(closeBox.x);
  const footBox = (await foot.boundingBox())!;
  const sheetBox = (await sheet.boundingBox())!;
  expect(Math.abs(footBox.y + footBox.height - (sheetBox.y + sheetBox.height))).toBeLessThanOrEqual(24);
  await sync.click();
  await expect(page.getByTestId('product-edit-sheet-busy')).toHaveCount(0);
  await expect(page.getByTestId('product-edit-sheet-input-name')).toHaveValue('Wool Beanie');
  await close.click();
  await expect(sheet).toHaveCount(0);
});

test('on a phone the foot stacks Close above Sync', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('products-edit-open-beanie').click();
  await expect(page.getByTestId('product-edit-sheet-footer')).toBeVisible();
  const sheet = page.getByTestId('product-edit-sheet');
  let previous: Awaited<ReturnType<typeof sheet.boundingBox>> = null;
  await expect.poll(async () => {
    const box = await sheet.boundingBox();
    const settled =
      box !== null &&
      previous !== null &&
      box.x === previous.x &&
      box.y === previous.y &&
      box.width === previous.width &&
      box.height === previous.height;
    previous = box;
    return settled;
  }).toBe(true);
  const closeBox = (await page.getByTestId('product-edit-sheet-footer-close').boundingBox())!;
  const syncBox = (await page.getByTestId('products-edit-sync').boundingBox())!;
  expect(closeBox.y).toBeLessThan(syncBox.y);
  expect(Math.abs(syncBox.width - closeBox.width)).toBeLessThan(2);
  expect(Math.abs(syncBox.x - closeBox.x)).toBeLessThanOrEqual(1);
});
