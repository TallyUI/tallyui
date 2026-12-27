import { expect, test, type Locator, type Page } from '@playwright/test';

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
  await row.getByTestId('product-edit-basePrice').click();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await page.keyboard.press('Escape');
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
  const spare = (el: HTMLElement) => el.clientWidth - el.scrollWidth;
  expect(await barcode.evaluate(spare), 'own font').toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // The text element clips (numberOfLines={1}), so a figure cut short shows here.
  for (const id of ['product-edit-stockOnHand', 'product-edit-basePrice', 'product-edit-salePrice']) {
    const figure = row.getByTestId(id).locator('> *');
    await expect(figure).toHaveCSS('overflow-x', 'hidden');
    expect(await figure.evaluate(spare), id).toBeGreaterThanOrEqual(0);
  }
  // Linux falls back to a wider font than the Mac's. 1265 is 1280 less a 15 px scroll bar.
  await barcode.evaluate((el) => { el.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif'; });
  for (const width of [1280, 1265]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction((w) => window.innerWidth === w, width);
    expect(await barcode.evaluate(spare), `wide font at ${width}`).toBeGreaterThanOrEqual(0);
  }
});

test.describe('the barcode shows every digit', () => {
  // The one-line field of be847787b, measured in this page at 1280 px.
  const TODAY = { height: 42, fontSize: '16px' };
  const DIGITS_20 = '50123456789012345678';
  const WIDE_FONT = 'Verdana, "DejaVu Sans", sans-serif';
  const field = (row: Locator) => row.getByTestId('product-edit-barcode');
  const beanie = (page: Page) => page.getByTestId('product-row-beanie');
  const settled = (row: Locator) => expect(row.getByTestId('product-edit-busy')).toHaveCount(0);

  // The demo's table keeps at least its content width (about 990 px) and scrolls, so a narrow window cannot test 900 px.
  const setTableWidth = (page: Page, width: number) => page.getByTestId('products-edit-scroll').evaluate((el, px) => {
    const parent = el.firstElementChild!.firstElementChild as HTMLElement;
    parent.style.flex = 'none';
    parent.style.width = px + 'px';
  }, width);

  /** Checks that no digit is cut off and that the hidden copy lies exactly under the field; returns the field's height. */
  async function wholeHeight(row: Locator, font?: string) {
    const [box, copy] = await field(row).evaluate((el, family) => {
      const other = el.parentElement!.querySelector<HTMLElement>('[data-testid="product-barcode-measure"]')!;
      if (family) for (const node of [el, other]) node.style.fontFamily = family;
      return [el, other].map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        const { fontFamily, fontSize, lineHeight, padding, borderWidth } = getComputedStyle(node);
        return { x, y, width, height, fontFamily, fontSize, lineHeight, padding, borderWidth,
          cutRight: Math.max(0, node.scrollWidth - node.clientWidth), cutBelow: Math.max(0, node.scrollHeight - node.clientHeight) };
      });
    }, font);
    expect(box).toEqual(copy);
    expect(box).toMatchObject({ cutRight: 0, cutBelow: 0 });
    return box.height;
  }

  test('W1 W3 W5 one line for 13 digits and for none at 1280, more for 20', async ({ page }) => {
    const row = beanie(page);
    expect(Math.abs(await wholeHeight(row) - TODAY.height)).toBeLessThanOrEqual(1);
    await expect(field(row)).toHaveCSS('font-size', TODAY.fontSize);
    await expect(field(row)).toHaveCSS('resize', 'none');
    const empty = page.getByTestId('product-row-scarf');
    await expect(field(empty)).toHaveValue('');
    const oneLine = await wholeHeight(empty);
    expect(Math.abs(oneLine - TODAY.height)).toBeLessThanOrEqual(1);
    await setTableWidth(page, 1280);
    await field(row).fill(DIGITS_20);
    expect(await wholeHeight(row)).toBeGreaterThan(oneLine + 10);
  });

  test('W2 every digit in a 1180 px table, in the page font and a wide one', async ({ page }) => {
    const row = beanie(page);
    const oneLine = await wholeHeight(row);
    await setTableWidth(page, 1180);
    await wholeHeight(row);
    await wholeHeight(row, WIDE_FONT);
    await setTableWidth(page, 900);
    expect(await wholeHeight(row, WIDE_FONT)).toBeGreaterThan(oneLine + 10);
  });

  test('W4 follows the width of its column without a render', async ({ page }) => {
    const row = beanie(page);
    const oneLine = await wholeHeight(row);
    // Only the box's own style changes, so no onLayout runs and React does not render.
    const setBox = (width: string) => field(row).evaluate((el, value) => { el.parentElement!.style.maxWidth = el.parentElement!.style.minWidth = value; }, width);
    await setBox('90px');
    expect(await wholeHeight(row)).toBeGreaterThan(oneLine + 10);
    await setBox('');
    expect(await wholeHeight(row)).toBe(oneLine);
  });

  test('W6 grows and shrinks with the typed text', async ({ page }) => {
    const row = beanie(page);
    const oneLine = await wholeHeight(row);
    await setTableWidth(page, 1180);
    await field(row).click();
    await settled(row);
    await page.keyboard.press('End');
    await page.keyboard.type('1234567');
    await expect(field(row)).toHaveValue('50123456789001234567');
    expect(await wholeHeight(row)).toBeGreaterThan(oneLine + 10);
    for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
    await expect(field(row)).toHaveValue('50123456');
    expect(await wholeHeight(row)).toBe(oneLine);
  });

  test('W7 a read-only number wraps', async ({ page }) => {
    const plain = page.getByTestId('product-row-tee').getByTestId('product-barcode');
    const oneLine = (await plain.boundingBox())!.height;
    await setTableWidth(page, 900);
    // The demo has no read-only row with a barcode.
    const cut = await plain.evaluate((el, text) => { el.textContent = text; return el.scrollWidth - el.clientWidth; }, DIGITS_20);
    expect(cut).toBeLessThanOrEqual(0);
    expect((await plain.boundingBox())!.height).toBeGreaterThan(oneLine + 10);
  });

  test('a scan right after Tab replaces the number and saves once, and Tab moves on', async ({ page }) => {
    const row = beanie(page);
    await row.getByTestId('product-edit-name').focus();
    // Typed while the store is still read: Tab has selected the old number, as in a one-line field.
    await page.keyboard.press('Tab');
    await page.keyboard.type('4006381333931');
    await settled(row);
    const saves = await field(row).evaluateHandle(countSaves);
    await page.keyboard.press('Enter');
    await expect(field(row)).not.toBeFocused();
    await settled(row);
    await expect(field(row)).toHaveValue('4006381333931');
    expect(await saves.evaluate((finish) => finish())).toBe(1);
    await field(row).click();
    await settled(row);
    await page.keyboard.press('Tab');
    await expect(row.getByTestId('product-edit-stockOnHand')).toBeFocused();
  });

  test('a click during the read keeps the caret where it landed', async ({ page }) => {
    const input = field(beanie(page));
    await input.evaluate((el: HTMLTextAreaElement) => el.addEventListener('mouseup', () => {
      el.dataset.caret = el.selectionStart + ' ' + el.selectionEnd;
    }));
    await input.click({ position: { x: 14, y: 20 } });
    await expect(input).toHaveAttribute('data-caret', '0 0');
  });

  test('typing does not widen a table that is as wide as its content', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const row = beanie(page);
    // The end of the row's store read adds texts under its price and stock cells, which widen the table by themselves.
    await field(row).click();
    await expect(row.getByTestId('product-edit-location')).toBeVisible();
    const width = (await row.boundingBox())!.width;
    await field(row).fill(DIGITS_20.repeat(2));
    await wholeHeight(row);
    expect((await row.boundingBox())!.width).toBe(width);
  });

  test('a paste loses its line breaks and Shift+Enter adds nothing', async ({ page }) => {
    const row = beanie(page);
    await field(row).click();
    await settled(row);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('50123\n45678901\n');
    await expect(field(row)).toHaveValue('5012345678901');
    await field(row).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
    await page.keyboard.press('Shift+Enter');
    await expect(field(row)).toHaveValue('5012345678901');
    await page.keyboard.type('X');
    await expect(field(row)).toHaveValue('50123X45678901');
  });
});

test('saves a regular price and reads it back on focus', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByTestId('product-edit-basePrice');
  await regular.click();
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('18.00');
  await expect(row.getByText('At Shop')).toBeVisible();
  await page.keyboard.type('19.50');
  await page.getByTestId('product-edit-basePrice-done').click();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(regular).toHaveText('€19.50');
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.click();
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('19.50');
  await page.keyboard.press('Escape');
});

test('Q8 Tab saves a keypad price and moves on, Shift+Tab moves back', async ({ page }) => {
  // The scarf: the beanie's sale price locks once the store has been read.
  const row = page.getByTestId('product-row-scarf');
  const regular = row.getByTestId('product-edit-basePrice');
  const sale = row.getByTestId('product-edit-salePrice');
  await regular.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('60.00');
  await page.keyboard.type('18');
  await page.keyboard.press('Tab');
  await page.keyboard.type('15');
  await expect(sale).toBeFocused();
  await expect(page.getByTestId('product-edit-basePrice-dialog')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(regular).toHaveText('€18.00');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('product-edit-salePrice-dialog')).toBeVisible();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(regular).toBeFocused();
  await expect(page.getByTestId('product-edit-salePrice-dialog')).toHaveCount(0);
  await expect(regular).toHaveText('€18.00');
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
});

test('a hardware keyboard alone edits a price and the button keeps the focus', async ({ page }) => {
  const row = page.getByTestId('product-row-scarf');
  const regular = row.getByTestId('product-edit-basePrice');
  const value = page.getByTestId('product-edit-basePrice-value');
  const dialog = page.getByTestId('product-edit-basePrice-dialog');
  await regular.focus();
  await page.keyboard.press('Enter');
  await expect(value).toHaveText('60.00');
  await page.keyboard.type('19.57');
  await expect(value).toHaveText('19.57');
  await page.keyboard.press('Backspace');
  await expect(value).toHaveText('19.5');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(regular).toHaveText('€19.50');
  await expect(regular).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(value).toHaveText('19.50');
  await page.keyboard.type('7');
  await expect(value).toHaveText('7');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(regular).toHaveText('€19.50');
  await expect(regular).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.getByTestId('product-edit-salePrice')).toBeFocused();
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
});

test('a hardware keyboard alone edits stock and the button keeps the focus', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const stock = row.getByTestId('product-edit-stockOnHand');
  const value = page.getByTestId('product-edit-stockOnHand-value');
  const dialog = page.getByTestId('product-edit-stockOnHand-dialog');
  await stock.focus();
  await page.keyboard.press('Enter');
  await expect(value).toHaveText('52');
  await page.keyboard.type('479');
  await page.keyboard.press('Backspace');
  await expect(value).toHaveText('47');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(stock).toHaveText('47');
  await expect(stock).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(value).toHaveText('47');
  await page.keyboard.type('3');
  await expect(value).toHaveText('3');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(stock).toHaveText('47');
  await expect(stock).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(stock).not.toBeFocused();
  await expect(row.locator(':focus')).toHaveCount(1);
});

test('shows the store snapshot when it differs from the displayed price', async ({ page }) => {
  const row = page.getByTestId('product-row-scarf');
  const regular = row.getByTestId('product-edit-basePrice');
  await regular.click();
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('60.00');
  await page.getByTestId('product-edit-basePrice-done').click();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await regular.click();
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('60.00');
  await page.keyboard.press('Escape');
});

test('shows the fresh price and a dismissible notice on conflict', async ({ page }) => {
  await page.getByTestId('products-edit-store-change').click();
  const row = page.getByTestId('product-row-beanie');
  const regular = row.getByTestId('product-edit-basePrice');
  await regular.click();
  await expect(row.getByText('At Shop')).toBeVisible();
  await page.keyboard.type('21.00');
  await page.getByTestId('product-edit-basePrice-done').click();
  const notice = row.getByTestId('product-edit-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('The store has changed this to');
  await expect(notice).toContainText('Nothing was saved.');
  await expect(regular).toHaveText('€19.00');
  await row.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('shows a notice for a missing product', async ({ page }) => {
  const row = page.getByTestId('product-row-gift-card');
  await row.getByTestId('product-edit-basePrice').click();
  await expect(row.getByTestId('product-edit-notice').getByText('This product is no longer in the store.')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('edits stock on hand at the snapshot location', async ({ page }) => {
  const row = page.getByTestId('product-row-beanie');
  const stock = row.getByTestId('product-edit-stockOnHand');
  await stock.click();
  await expect(page.getByTestId('product-edit-stockOnHand-value')).toHaveText('52');
  await expect(row.getByText('At Shop')).toBeVisible();
  await page.keyboard.type('50');
  await page.getByTestId('product-edit-stockOnHand-done').click();
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  await expect(stock).toHaveText('50');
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
  await row.getByTestId('product-edit-salePrice').click();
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

  test('B1 stock takes keyboard input above the sheet, Escape leaves it open and Done saves on the variant', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.goto('/pos/products-edit');
    await openSheet(page, 'beanie');
    // The demo only gives stock to variants. Hold Sync's read to exercise the sheet before the product locks.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.getByTestId('products-edit-sync').click();
    await sheet(page).getByTestId('product-edit-stockOnHand').click();
    await page.clock.runFor(64);
    const value = page.getByTestId('product-edit-stockOnHand-value');
    await page.keyboard.type('42');
    await expect(value).toHaveText('42');
    await expect(value).toBeVisible();
    await page.getByTestId('product-edit-stockOnHand-done').click({ trial: true });
    await page.keyboard.press('Escape');
    await page.clock.resume();
    await expect(value).toHaveCount(0);
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByTestId('product-edit-sheet-row-stock').getByTestId('product-edit-locked')).toBeVisible();
    await closeSheet(page);

    const row = page.getByTestId('product-row-beanie');
    const stock = row.getByTestId('product-edit-stockOnHand');
    await stock.click();
    await expect(row.getByText('At Shop')).toBeVisible();
    await expect(value).toHaveText('52');
    const saves = await stock.evaluateHandle(countSaves);
    await page.keyboard.type('42');
    await page.getByTestId('product-edit-stockOnHand-done').click();
    await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
    expect(await saves.evaluate((finish) => finish())).toBe(1);
    await stock.click();
    await expect(value).toHaveText('42');
    await page.keyboard.press('Escape');
  });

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

// The demo's store is in memory. Count entries into saving in this cell after the read has finished.
function countSaves(trigger: Element) {
  const cell = trigger.closest('[role="cell"]')!;
  let saves = 0;
  let busy = false;
  const observer = new MutationObserver(() => {
    const next = !!cell.querySelector('[data-testid="product-edit-busy"]');
    if (next && !busy) saves++;
    busy = next;
  });
  observer.observe(cell, { childList: true, subtree: true });
  return () => { observer.disconnect(); return saves; };
}

test('B2 phone price sheet saves once on scrim press without pressing the button underneath', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  const row = page.getByTestId('product-row-beanie');
  const price = row.getByTestId('product-edit-basePrice');
  const under = page.getByTestId('products-edit-store-change');
  const presses = await under.evaluateHandle((button) => {
    let count = 0;
    button.addEventListener('click', () => count++);
    return () => count;
  });
  await price.click();
  const panel = page.getByTestId('product-edit-basePrice-dialog');
  await expect(panel).toBeVisible();
  await expect.poll(async () => {
    const box = (await panel.boundingBox())!;
    return Math.abs(box.y + box.height - 740);
  }).toBeLessThan(1);
  expect((await panel.boundingBox())!.width).toBe(390);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  const saves = await price.evaluateHandle(countSaves);
  await page.keyboard.type('23.50');
  const box = (await under.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.getByTestId('product-edit-basePrice-overlay').click({ position: { x, y } });
  await expect(panel).toHaveCount(0);
  await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
  expect(await saves.evaluate((finish) => finish())).toBe(1);
  expect(await presses.evaluate((count) => count())).toBe(0);
  await expect(row.getByTestId('product-edit-notice')).toHaveCount(0);
  await price.click();
  await expect(page.getByTestId('product-edit-basePrice-value')).toHaveText('23.50');
  await page.keyboard.press('Escape');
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

for (const { keys, typed, held } of [
  { keys: ['5', '2', '0', 'Backspace'], typed: '52', held: '51' },
  { keys: ['4', '0'], typed: '40', held: '40' },
]) {
  test(`stock typed as ${keys.join(' ')} during the read leaves ${held} at a store that sold one`, async ({ page }) => {
    await page.goto('/pos/products-edit?read=1500&sold=1');
    const row = page.getByTestId('product-row-beanie');
    const stock = row.getByTestId('product-edit-stockOnHand');
    const value = page.getByTestId('product-edit-stockOnHand-value');
    await expect(stock).toHaveText('52');
    await stock.click();
    for (const key of keys) await page.keyboard.press(key);
    await expect(value).toHaveText(typed);
    await expect(row.getByTestId('product-edit-busy')).not.toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
    await expect(stock).toHaveText(held);
    // The typed 40 can still be on its way to the store here.
    await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
    // The next read shows what the store holds.
    await stock.click();
    await expect(row.getByTestId('product-edit-busy')).not.toHaveCount(0);
    await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
    await expect(value).toHaveText(held);
  });
}
