import { test, expect, type Page } from '@playwright/test';

const openAll = (page: Page) => page.getByTestId('category-tile-all').click();

test.describe('Wide sale (TU#2851)', () => {
  for (const [width, height] of [[360, 740], [767, 800]] as const) {
    test(`at ${width} the register bar with its menu heads the screen and the tabs sit at the bottom, as v2's phone sale`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const bar = page.getByTestId('register-bar');
      await expect(bar).toHaveCount(1);
      await expect(bar).toBeVisible();
      const box = (await bar.boundingBox())!;
      expect(Math.abs(box.y)).toBeLessThanOrEqual(1);
      await expect(bar.getByTestId('register-bar-name')).toHaveText('Demo Store · Front counter');

      const tabs = page.getByTestId('pos-tab-bar');
      await expect(tabs).toBeVisible();
      const tabsBox = (await tabs.boundingBox())!;
      expect(Math.abs(tabsBox.y + tabsBox.height - height)).toBeLessThanOrEqual(2);
      await expect(page.getByTestId('pos-cart-column')).toHaveCount(0);

      await openAll(page);
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await expect(page.getByTestId('pos-tab-cart-count')).toHaveText('1');
      await page.getByTestId('pos-tab-cart').click();
      await expect(page.getByTestId('wide-sale-customer-row')).toBeVisible();
      await expect(page.getByTestId('cart-checkout')).toBeVisible();
      await expect(bar).toBeVisible();
      const cartBarBox = (await bar.boundingBox())!;
      expect(Math.abs(cartBarBox.y)).toBeLessThanOrEqual(1);

      await page.getByTestId('register-bar-menu').click();
      await expect(page.getByTestId('nav-drawer-panel')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('nav-drawer')).toHaveCount(0);
    });
  }

  for (const [width, height] of [[768, 800], [1280, 800]] as const) {
    test(`at ${width} the register bar still heads the cart column and there is no bottom tab bar`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const column = page.getByTestId('pos-cart-column');
      await expect(column.getByTestId('register-bar')).toBeVisible();
      await expect(page.getByTestId('register-bar')).toHaveCount(1);
      await expect(page.getByTestId('pos-tab-bar')).toHaveCount(0);
      await expect(page.getByTestId('register-bar-menu')).toHaveCount(0);
    });
  }

  // v2 cart/index.tsx:175 and sale-wide.jpg: the register bar heads the cart column only, so the catalogue's search row
  // starts at the top of the screen beside it, and the bar stays over the cart column at tender (tender.jpg).
  for (const [width, height] of [[1280, 800], [1024, 768]] as const) {
    test(`at ${width} the register bar heads the cart column and the search row starts at the top`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const column = page.getByTestId('pos-cart-column');
      const bar = column.getByTestId('register-bar');
      await expect(bar).toBeVisible();
      await expect(page.getByTestId('register-bar')).toHaveCount(1);
      await expect(bar.getByTestId('register-bar-name')).toHaveText('Demo Store · Front counter');
      await expect(bar.getByTestId('register-bar-cashier')).toBeVisible();
      await expect(bar.getByTestId('register-bar-menu')).toHaveCount(0);
      const columnBox = (await column.boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(Math.abs(barBox.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(barBox.x - columnBox.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(barBox.x + barBox.width - (columnBox.x + columnBox.width))).toBeLessThanOrEqual(1);
      const search = (await page.getByRole('searchbox', { name: 'Search products' }).boundingBox())!;
      expect(search.y).toBeLessThan(barBox.height);
      expect(search.x + search.width).toBeLessThanOrEqual(columnBox.x + 1);
      // The cart starts under the bar.
      const cart = (await page.getByTestId('wide-sale-cart').boundingBox())!;
      expect(cart.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 1);

      await openAll(page);
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('cart-checkout').click();
      await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
      const atTender = (await column.getByTestId('register-bar').boundingBox())!;
      expect(Math.abs(atTender.y)).toBeLessThanOrEqual(1);
    });

    test(`at ${width} the catalogue opens on v2's poster category tiles with its search controls, filter pills and one footer tally`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const all = page.getByTestId('category-tile-all');
      const tiles = [all, page.getByTestId('category-tile-clothing'), page.getByTestId('category-tile-kitchen')];
      for (const tile of tiles) await expect(tile).toBeVisible();
      const shirt = page.getByTestId('product-tile-Shirt');
      const mug = page.getByTestId('product-tile-Mug');
      await expect(shirt).toHaveCount(0);
      const allBox = (await all.boundingBox())!;
      const pillTops: number[] = [];
      let previousX = -Infinity;
      for (const chip of ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand']) {
        const pill = page.getByTestId(`filter-chip-${chip}`);
        await expect(pill).toBeVisible();
        const box = (await pill.boundingBox())!;
        expect(box.x).toBeGreaterThan(previousX);
        previousX = box.x;
        pillTops.push(box.y);
        expect(box.y + box.height).toBeLessThanOrEqual(allBox.y);
      }
      expect(Math.max(...pillTops) - Math.min(...pillTops)).toBeLessThanOrEqual(1);

      const search = (await page.getByRole('searchbox', { name: 'Search products' }).boundingBox())!;
      const column = (await page.getByTestId('pos-cart-column').boundingBox())!;
      for (const id of ['camera-scan-button', 'view-toggle', 'demo-product-settings']) {
        const control = page.getByTestId(id);
        await expect(control).toBeVisible();
        const box = (await control.boundingBox())!;
        expect(Math.abs(box.y + box.height / 2 - (search.y + search.height / 2))).toBeLessThanOrEqual(4);
        expect(box.x).toBeGreaterThanOrEqual(search.x + search.width);
        expect(box.x + box.width).toBeLessThanOrEqual(column.x);
      }

      const footer = page.getByTestId('catalogue-footer');
      const tally = footer.getByTestId('category-browse-footer');
      const sync = footer.getByTestId('catalogue-sync');
      await expect(tally).toHaveText('2 categories · 2 products');
      await expect(page.getByTestId('sale-catalogue-tally')).toHaveCount(0);
      await expect(page.getByText(/categories · /)).toHaveCount(1);
      await expect(tally).toBeVisible();
      await expect(sync).toBeVisible();
      const tallyBox = (await tally.boundingBox())!;
      const syncBox = (await sync.boundingBox())!;
      for (const tile of tiles) {
        const box = (await tile.boundingBox())!;
        expect(tallyBox.y).toBeGreaterThanOrEqual(box.y + box.height);
      }
      expect(syncBox.x).toBeGreaterThanOrEqual(tallyBox.x + tallyBox.width);
      expect(Math.abs(syncBox.y + syncBox.height / 2 - (tallyBox.y + tallyBox.height / 2))).toBeLessThanOrEqual(1);

      await all.click();
      await expect(shirt).toBeVisible();
      await expect(mug).toBeVisible();
      await expect(page.getByTestId('category-crumb')).toBeVisible();
      await expect(tally).toHaveText('Showing 2 of 2');

      const featured = page.getByTestId('filter-chip-featured');
      await featured.click();
      await expect(tally).toHaveText('Showing 1 of 2');
      await expect(shirt).toBeVisible();
      await expect(mug).toHaveCount(0);
      await featured.click();
      await expect(tally).toHaveText('Showing 2 of 2');
      await page.getByTestId('filter-chip-tag').click();
      await page.getByTestId('filter-chip-tag-gift').click();
      // The hook's term pick narrows products itself, so Catalogue's total is 1.
      await expect(tally).toHaveText('Showing 1 of 1');
      await expect(mug).toBeVisible();
      await expect(shirt).toHaveCount(0);
    });
  }

  // v2 sale-wide.jpg and cart-header.tsx: the cart opens on the Customer row (Guest chip with its address pin, then + and
  // the sliders) right under the register bar, one line high whatever the customer's name.
  for (const [width, height] of [[1280, 800], [1024, 768]] as const) {
    test(`at ${width} the cart opens on v2's Customer row under the register bar`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const column = page.getByTestId('pos-cart-column');
      const barBox = (await column.getByTestId('register-bar').boundingBox())!;
      const columnBox = (await column.boundingBox())!;
      const row = page.getByTestId('wide-sale-customer-row');
      const chip = row.getByTestId('customer-dropdown-chip');
      const pin = row.getByTestId('customer-dropdown-address');
      const add = row.getByTestId('wide-sale-add');
      const settings = row.getByTestId('wide-sale-cart-settings');
      for (const control of [chip, pin, add, settings]) await expect(control).toBeVisible();
      await expect(chip).toHaveText('Guest');
      const rowBox = (await row.boundingBox())!;
      expect(Math.abs(rowBox.y - (barBox.y + barBox.height))).toBeLessThanOrEqual(1);
      expect(Math.abs(rowBox.x - columnBox.x)).toBeLessThanOrEqual(2);
      const cartBox = (await page.getByTestId('wide-sale-cart').boundingBox())!;
      expect(Math.abs(rowBox.y - cartBox.y)).toBeLessThanOrEqual(1);
      const pinBox = (await pin.boundingBox())!;
      const addBox = (await add.boundingBox())!;
      const settingsBox = (await settings.boundingBox())!;
      expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(addBox.x);
      expect(addBox.x + addBox.width).toBeLessThanOrEqual(settingsBox.x);
      expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(columnBox.x + columnBox.width);
      // v2 moves the order discount and charge buttons into the + menu.
      await expect(page.getByRole('button', { name: 'Order discount' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add charge' })).toHaveCount(0);

      await chip.click();
      await page.getByTestId('customer-dropdown-option-priya').click();
      await expect(chip).toContainText('Priya Shah-Ramaswamy Venkataraman-Krishnamurthy');
      const priyaRow = (await row.boundingBox())!;
      expect(Math.abs(priyaRow.height - rowBox.height)).toBeLessThanOrEqual(1);
      expect(Math.abs((await settings.boundingBox())!.x - settingsBox.x)).toBeLessThanOrEqual(1);

      await add.click();
      const menu = page.getByTestId('wide-sale-add-menu');
      await expect(menu).toBeVisible();
      await menu.getByTestId('wide-sale-menu-fee').click();
      const addDialog = page.getByTestId('wide-sale-add-dialog');
      await expect(addDialog.getByText('Add Fee', { exact: true })).toBeVisible();
      // v2 usePanelSide('cart'): the sheet docks left, opposite the cart (fee.jpg).
      await expect.poll(async () => Math.abs((await addDialog.boundingBox())?.x ?? 999)).toBeLessThanOrEqual(1);
      expect((await addDialog.boundingBox())!.x + (await addDialog.boundingBox())!.width).toBeLessThanOrEqual((await page.getByTestId('pos-cart-column').boundingBox())!.x + 1);
      await page.keyboard.press('Escape');
      await expect(addDialog).toBeHidden();

      await pin.click();
      const editor = page.getByTestId('address-editor-dialog');
      await expect(editor).toBeVisible();
      await editor.getByTestId('address-editor-done').click();
      await expect(editor).toBeHidden();

      await settings.click();
      const settingsDialog = page.getByTestId('wide-sale-cart-settings-dialog');
      await expect(settingsDialog.getByText('Cart Settings', { exact: true })).toBeVisible();
      // v2 usePanelSide('cart'): the sheet docks left, opposite the cart (fee.jpg).
      await expect.poll(async () => Math.abs((await settingsDialog.boundingBox())?.x ?? 999)).toBeLessThanOrEqual(1);
      expect((await settingsDialog.boundingBox())!.x + (await settingsDialog.boundingBox())!.width).toBeLessThanOrEqual((await page.getByTestId('pos-cart-column').boundingBox())!.x + 1);
      await page.keyboard.press('Escape');
      await expect(settingsDialog).toBeHidden();
    });
  }

  // As in v2's sale-wide.jpg, the cart body (pos-layout.tsx, min-h-0 flex-1) fills the column under the register bar,
  // so the strip ends at the screen's foot.
  for (const [width, height] of [[1280, 800], [1024, 768]] as const) {
    test(`at ${width} the cart body fills the column, so the open-sale strip sits on the column's foot`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      const column = page.getByTestId('pos-cart-column');
      const strip = page.getByTestId('open-sale-tabs');
      await expect(strip).toBeVisible();
      const columnBox = (await column.boundingBox())!;
      let stripBox = (await strip.boundingBox())!;
      expect(Math.abs(stripBox.y + stripBox.height - (columnBox.y + columnBox.height))).toBeLessThanOrEqual(1);

      await openAll(page);
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      stripBox = (await strip.boundingBox())!;
      const checkoutBox = (await page.getByTestId('cart-checkout').boundingBox())!;
      expect(checkoutBox.y + checkoutBox.height).toBeLessThanOrEqual(stripBox.y + 1);
      expect(checkoutBox.y).toBeGreaterThan(columnBox.y + columnBox.height / 2);
    });

    test(`at ${width} the cart foot has v2's ⋮ Order details left of Checkout`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/wide-sale');
      await openAll(page);
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      const more = page.getByTestId('cart-foot-more');
      const checkout = page.getByTestId('cart-checkout');
      await expect(more).toBeVisible();
      await expect(checkout).toBeVisible();
      await expect(more).toHaveAccessibleName('Order details');

      const moreBox = (await more.boundingBox())!;
      const checkoutBox = (await checkout.boundingBox())!;
      const columnBox = (await page.getByTestId('pos-cart-column').boundingBox())!;
      expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(checkoutBox.x);
      expect(Math.abs(moreBox.y + moreBox.height / 2 - (checkoutBox.y + checkoutBox.height / 2))).toBeLessThanOrEqual(1);
      expect(moreBox.x).toBeGreaterThanOrEqual(columnBox.x);
      expect(moreBox.y).toBeGreaterThanOrEqual(columnBox.y);
      expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(columnBox.x + columnBox.width);
      expect(moreBox.y + moreBox.height).toBeLessThanOrEqual(columnBox.y + columnBox.height);

      await more.click();
      const sheet = page.getByTestId('order-note-sheet');
      await expect(sheet).toBeVisible();
      await expect(sheet.getByText('Order details', { exact: true })).toBeVisible();
      await expect.poll(async () => (await sheet.boundingBox())?.x ?? -1).toBeLessThanOrEqual(1);
      await expect.poll(async () => (await sheet.boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(-1);
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
    });
  }

  test('at 1280 the open-sale strip\'s count cell opens the open-sales list over the cart, as v2', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/wide-sale');
    const strip = page.getByTestId('open-sale-tabs');
    const count = page.getByTestId('open-sales-count');
    const tabs = strip.locator('[data-testid^="open-sale-tab-"][role="tab"]');
    await openAll(page);
    for (let parked = 1; parked <= 10 && !(await count.isVisible()); parked += 1) {
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('new-sale-tab').click();
      await expect(tabs).toHaveCount(parked);
    }
    await expect(count, '10 parked sales still do not overflow the strip at 1280').toBeVisible();

    const column = page.getByTestId('pos-cart-column');
    const columnBox = (await column.boundingBox())!;
    const stripBox = (await strip.boundingBox())!;
    expect(stripBox.x).toBeGreaterThanOrEqual(columnBox.x - 1);
    expect(stripBox.y).toBeGreaterThanOrEqual(columnBox.y - 1);
    expect(stripBox.x + stripBox.width).toBeLessThanOrEqual(columnBox.x + columnBox.width + 1);
    expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(columnBox.y + columnBox.height + 1);

    await expect(count).toHaveAttribute('aria-expanded', 'false');
    await count.click();
    const list = page.getByTestId('open-sales-list');
    await expect(list).toBeVisible();
    await expect(count).toHaveAttribute('aria-expanded', 'true');
    const listBox = (await list.boundingBox())!;
    const cartBox = (await page.getByTestId('wide-sale-cart').boundingBox())!;
    // v2 cart/tabs.tsx: the list covers the cart beside the strip, not a part of it.
    expect(Math.abs(listBox.x - cartBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(listBox.y - cartBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(listBox.width - cartBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(listBox.height - cartBox.height)).toBeLessThanOrEqual(1);
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(stripBox.y + 1);
    const rows = list.locator('[data-testid^="open-sales-row-"]');
    await expect(rows).toHaveCount(await tabs.count());
    const id = (await rows.first().getAttribute('data-testid'))!.replace('open-sales-row-', '');
    await expect(page.getByTestId(`open-sales-items-${id}`)).toHaveText('Shirt');
    await expect(page.getByTestId(`open-sales-amount-${id}`)).toContainText('€');
    await page.screenshot({ path: testInfo.outputPath('wide-sale-open-sales-1280.png') });

    await rows.first().click();
    await expect(list).toBeHidden();
    await expect(page.getByTestId(`open-sale-tab-${id}`)).toHaveAttribute('aria-selected', 'true');

    await count.click();
    await expect(list).toBeVisible();
    await page.getByTestId('open-sales-close').click();
    await expect(list).toBeHidden();
    await expect(count).toHaveAttribute('aria-expanded', 'false');
  });

  // v2 land-answer.ts / sale-completion.ts isSaleComplete completes the sale on the final payment.
  test('at 1280 the cash leg that pays the sale in full completes it, as v2', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/wide-sale');
    await openAll(page);
    await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('cart-checkout').click();
    await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
    await page.getByTestId('tender-quick-exact').click();
    await page.getByTestId('tender-take').click();
    await expect(page.getByTestId('sale-receipt')).toBeVisible();
    await expect(page.getByTestId('wide-sale-receipt-cart')).toBeVisible();
    await expect(page.getByTestId('cart-checkout-title')).toBeVisible();
    await expect(page.getByTestId('cart-payments')).toBeVisible();
    await expect(page.getByTestId('tender-ledger-lead')).toContainText('Paid in full');
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await expect(page.getByTestId('cart-checkout')).toHaveCount(0);
    await expect(page.locator('[role="tab"][aria-selected="true"][data-testid^="open-sale-tab-"]')).toContainText('Paid · receipt');
  });
});
