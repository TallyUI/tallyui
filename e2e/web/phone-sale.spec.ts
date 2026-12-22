import { test, expect, type Locator, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

const openAll = (page: Page) => page.getByTestId('category-tile-all').click();

for (const height of [844, 500]) {
  test(`Take stays in view at 390x${height}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height });
    await page.goto('/pos/phone-sale');
    await openAll(page);
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('pos-tab-cart').click();
    await page.getByTestId('cart-checkout').click();

    const take = page.getByTestId('tender-take');
    await expect(take).toBeInViewport({ ratio: 1 });
    if (height === 500) {
      const scroll = page.getByTestId('tender-scroll');
      const before = (await take.boundingBox())!;
      expect(await scroll.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
      await scroll.evaluate((node) => { node.scrollTop = node.scrollHeight; });
      expect(await scroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      expect(await take.boundingBox()).toEqual(before);
      for (const key of ['clear', '0', 'backspace']) {
        const box = (await page.getByTestId(`tender-keypad-key-${key}`).boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(before.y);
      }
    }
  });
}

// v2's register bar heads the phone sale screen and the Customer row heads the Cart tab.
// The Products / Cart bottom tab bar (pos-phone-tab-bar.tsx)
// keeps both panes mounted. The cart ends in v2's checkout foot with the open-sale tabs under it (sale-phone.jpg),
// and Checkout is the whole phone body.
test.describe('Phone sale at 390x844', () => {
  test('bottom tabs switch between the catalogue and the cart', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/phone-sale');

    const bar = page.getByTestId('pos-tab-bar');
    await expect(bar).toBeVisible();
    const box = await bar.boundingBox();
    expect(Math.abs(box!.y + box!.height - 844)).toBeLessThanOrEqual(2);
    // v2's bar is ~64 px (sale-phone.jpg), with the icon top ~13 px below the bar's top edge.
    expect(box!.height).toBeGreaterThanOrEqual(62);
    expect(box!.height).toBeLessThanOrEqual(66);
    const iconBox = await page.getByTestId('pos-tab-products').locator('svg').first().boundingBox();
    expect(iconBox!.width).toBe(18);
    expect(iconBox!.height).toBe(18);
    expect(iconBox!.y - box!.y).toBeGreaterThanOrEqual(11);
    expect(iconBox!.y - box!.y).toBeLessThanOrEqual(15);

    const registerBar = page.getByTestId('register-bar');
    await expect(registerBar).toBeVisible();
    const registerBox = await registerBar.boundingBox();
    expect(Math.abs(registerBox!.y)).toBeLessThanOrEqual(2);
    await expect(page.getByTestId('register-bar-name')).toHaveText('Demo Store · Front counter');
    await expect(page.getByTestId('register-bar-cashier')).toBeVisible();
    await expect(page.getByTestId('register-bar-pill')).toHaveCount(0);
    await page.getByTestId('register-bar-menu').click();
    await expect(page.getByTestId('nav-drawer-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);

    await expect(page.getByTestId('pos-tab-products')).toHaveAttribute('aria-selected', 'true');
    await openAll(page);
    const tile = page.getByTestId('product-tile-Shirt');
    await expect(tile).toBeVisible();
    await tile.click();
    await expect(page.getByTestId('pos-tab-cart-count')).toHaveText('1');

    await page.getByTestId('pos-tab-cart').click();
    await expect(page.getByTestId('pos-tab-cart')).toHaveAttribute('aria-selected', 'true');
    const customerRow = page.getByTestId('phone-sale-customer-row');
    await expect(customerRow).toBeVisible();
    await expect(customerRow).toContainText('Customer');
    const chip = customerRow.getByTestId('customer-dropdown-chip');
    await expect(chip).toHaveText('Guest');
    const customerBox = await customerRow.boundingBox();
    const qtyBox = await page.getByRole('columnheader', { name: 'Qty' }).boundingBox();
    expect(customerBox!.y + customerBox!.height).toBeLessThanOrEqual(qtyBox!.y + 1);
    expect(customerBox!.height).toBeGreaterThanOrEqual(44);

    await expect(page.getByTestId('cart-footer')).toBeVisible();
    await expect(tile).toBeAttached();
    await expect(tile).toBeHidden();

    // v2's foot: ⋮ and one Checkout button, no Cash / Card terminal pair; the open-sale tabs sit on the tab bar.
    await expect(page.getByTestId('cart-checkout')).toBeVisible();
    await expect(page.getByTestId('cart-checkout')).toContainText('Checkout');
    await expect(page.getByTestId('cart-foot-more')).toBeVisible();
    await expect(page.getByText('Card terminal').filter({ visible: true })).toHaveCount(0);
    const strip = page.getByTestId('open-sale-tabs');
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    const barBox = await bar.boundingBox();
    expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(barBox!.y + 2);

    await page.screenshot({ path: parityShot('docs/v2-parity/screens/tallyui/sale-phone.png') });

    await chip.click();
    await page.getByTestId('customer-dropdown-option-alice').click();
    await expect(chip.getByText('Alice Martin', { exact: true })).toBeVisible();

    // + parks the sale through the drafts collection; its tab switches back to it.
    const tabs = strip.locator('[role="tab"][data-testid^="open-sale-tab-"]');
    await page.getByTestId('new-sale-tab').click();
    await expect(page.getByTestId('pos-tab-cart-count')).toBeHidden();
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'false');
    await tabs.first().click();
    await expect(page.getByTestId('pos-tab-cart-count')).toHaveText('1');

    // Checkout is the whole phone body: no tab bar.
    await page.getByTestId('cart-checkout').click();
    await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
    await expect(bar).toBeHidden();
  });

  // v2 sale-phone.jpg starts the strip with a count cell while its tabs overflow; v2 cart/tabs.tsx: "The list comes out of
  // the strip and covers the cart beside it; the strip stays put".
  test('the open-sale strip shows v2\'s count cell when its tabs overflow, and it opens the open-sales list over the cart', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/phone-sale');
    const count = page.getByTestId('open-sales-count');
    const strip = page.getByTestId('open-sale-tabs');
    const tabs = strip.locator('[data-testid^="open-sale-tab-"][role="tab"]');
    await openAll(page);
    for (let parked = 1; parked <= 6 && !(await count.isVisible()); parked += 1) {
      await page.getByTestId('pos-tab-products').click();
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('pos-tab-cart').click();
      await page.getByTestId('new-sale-tab').click();
      await expect(tabs).toHaveCount(parked);
    }
    await expect(count, '6 parked sales still do not overflow the strip at 390 wide').toBeVisible();

    const stripBox = (await strip.boundingBox())!;
    const countBox = (await count.boundingBox())!;
    expect(Math.abs(countBox.x - stripBox.x)).toBeLessThanOrEqual(2);
    const tabCount = await tabs.count();
    await expect(page.getByTestId('open-sales-count-pill')).toHaveText(String(tabCount));
    await expect(count).toHaveAttribute('aria-expanded', 'false');
    await page.screenshot({ path: 'test-results/phone-sale-count-closed.png' });

    await count.click();
    const list = page.getByTestId('open-sales-list');
    await expect(list).toBeVisible();
    await expect(count).toHaveAttribute('aria-expanded', 'true');
    const listBox = (await list.boundingBox())!;
    const customerBox = (await page.getByTestId('phone-sale-customer-row').boundingBox())!;
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(stripBox.y + 1);
    expect(listBox.y).toBeGreaterThanOrEqual(customerBox.y - 1);
    const rows = list.locator('[data-testid^="open-sales-row-"]');
    await expect(rows).toHaveCount(tabCount);
    const id = (await rows.first().getAttribute('data-testid'))!.replace('open-sales-row-', '');
    await expect(page.getByTestId(`open-sales-items-${id}`)).toHaveText('Shirt');
    await expect(page.getByTestId(`open-sales-amount-${id}`)).toContainText('€');
    await expect(page.getByTestId(`open-sales-age-${id}`)).toHaveText(/just now|seconds|min/);
    await page.screenshot({ path: 'test-results/phone-sale-count-open.png' });

    // On the blank cart every row is a parked sale: pressing one switches to it and closes the list.
    await rows.first().click();
    await expect(list).toBeHidden();
    await expect(page.getByTestId(`open-sale-tab-${id}`)).toHaveAttribute('aria-selected', 'true');

    await count.click();
    await expect(list).toBeVisible();
    await page.getByTestId('open-sales-close').click();
    await expect(list).toBeHidden();
    await expect(count).toHaveAttribute('aria-expanded', 'false');
  });

  test('the cash leg that pays the sale in full completes it, as v2', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos/phone-sale');
    await openAll(page);
    await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
    await page.getByTestId('product-tile-Shirt').click();
    await page.getByTestId('pos-tab-cart').click();
    await page.getByTestId('cart-checkout').click();
    await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
    await page.getByTestId('tender-quick-exact').click();
    await page.getByTestId('tender-take').click();
    await expect(page.getByTestId('sale-receipt')).toBeVisible();
  });
});

// v2 cart/tabs.tsx keeps the current tab in view while the strip overflows: the blank cart shows the end of the row, and a
// sale picked from the list scrolls into view. The demo's onSelect, onNew and onNewWhenBlank close the open-sales list.
test.describe('Phone sale at 360x740', () => {
  const inside = async (inner: Locator, outer: Locator) => {
    const [a, b] = [await inner.boundingBox(), await outer.boundingBox()];
    return !!a && !!b && a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
  };

  test('the open-sale strip keeps the current tab in view, and its tabs and + close the open-sales list', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/pos/phone-sale');
    const strip = page.getByTestId('open-sale-tabs');
    const tablist = strip.locator('[role="tablist"]');
    const tabs = strip.locator('[data-testid^="open-sale-tab-"][role="tab"]');
    const newTab = page.getByTestId('new-sale-tab');
    const ids = async () => Promise.all((await tabs.all()).map(async (tab) => (await tab.getAttribute('data-testid'))!));
    let before: string[] = [];
    await openAll(page);
    for (let parked = 1; parked <= 6; parked += 1) {
      before = await ids();
      await page.getByTestId('pos-tab-products').click();
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('pos-tab-cart').click();
      await newTab.click();
      await expect(tabs).toHaveCount(parked);
    }
    await expect(page.getByTestId('open-sales-count')).toBeVisible();
    const last = page.getByTestId((await ids()).find((id) => !before.includes(id))!);

    // The + cell widens to "+ New" (112 px) on the blank cart; measure once it has.
    await expect.poll(async () => Math.abs((await newTab.boundingBox())!.width - 112)).toBeLessThanOrEqual(1);
    await expect.poll(() => inside(newTab, strip)).toBe(true);
    await expect.poll(() => inside(last, tablist)).toBe(true);
    await strip.screenshot({ path: testInfo.outputPath('2026-12-19-tabs-visible-360.png') });
    const list = page.getByTestId('open-sales-list');

    // onNewWhenBlank closes the list: + pressed on the blank cart starts no sale (v2 cart/tabs.tsx).
    await page.getByTestId('open-sales-count').click();
    await expect(list).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('2026-12-19-blank-plus-list-open-360.png') });
    await newTab.click();
    await expect(list).toBeHidden();
    await expect(newTab).toHaveAttribute('aria-selected', 'true');
    await expect(tabs).toHaveCount(6);
    await page.screenshot({ path: testInfo.outputPath('2026-12-19-blank-plus-list-closed-360.png') });

    // A sale picked from the list closes it and scrolls its tab into view.
    const firstId = (await tabs.first().getAttribute('data-testid'))!.replace('open-sale-tab-', '');
    const first = page.getByTestId(`open-sale-tab-${firstId}`);
    await page.getByTestId('open-sales-count').click();
    await expect(list).toBeVisible();
    await page.getByTestId(`open-sales-row-${firstId}`).click();
    await expect(list).toBeHidden();
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => inside(first, tablist)).toBe(true);

    // onSelect closes the list: a tab pressed in the strip.
    await page.getByTestId('open-sales-count').click();
    await expect(list).toBeVisible();
    const second = page.getByTestId((await tabs.nth(1).getAttribute('data-testid'))!);
    await second.click();
    await expect(list).toBeHidden();
    await expect(second).toHaveAttribute('aria-selected', 'true');

    // onNew closes the list: + pressed while a parked sale is current.
    await page.getByTestId('open-sales-count').click();
    await expect(list).toBeVisible();
    await newTab.click();
    await expect(list).toBeHidden();
    await expect(newTab).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('Phone cart head', () => {
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }]) {
    test(`the controls stay on one line and open the sale dialogs at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/pos/phone-sale');
      await openAll(page);
      await expect(page.getByTestId('product-tile-Shirt')).toBeVisible();
      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('pos-tab-cart').click();

      const row = page.getByTestId('phone-sale-customer-row');
      const chip = row.getByTestId('customer-dropdown-chip');
      const pin = row.getByTestId('customer-dropdown-address');
      const add = row.getByTestId('phone-sale-add');
      const settings = row.getByTestId('phone-sale-cart-settings');
      const controls = [chip, pin, add, settings];
      for (const control of controls) await expect(control).toBeVisible();
      await expect(chip).toHaveText('Guest');
      const guestHeight = (await row.boundingBox())!.height;
      const pinBox = (await pin.boundingBox())!;
      const addBox = (await add.boundingBox())!;
      const settingsBox = (await settings.boundingBox())!;
      expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(addBox.x);
      expect(addBox.x + addBox.width).toBeLessThanOrEqual(settingsBox.x);
      expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(viewport.width);

      await chip.click();
      await page.getByTestId('customer-dropdown-option-priya').click();
      await expect(chip).toContainText('Priya Shah-Ramaswamy Venkataraman-Krishnamurthy');
      const priyaRow = (await row.boundingBox())!;
      expect(Math.abs(priyaRow.height - guestHeight)).toBeLessThanOrEqual(1);
      for (const control of controls) {
        const box = (await control.boundingBox())!;
        const centre = box.y + box.height / 2;
        expect(centre).toBeGreaterThanOrEqual(priyaRow.y);
        expect(centre).toBeLessThanOrEqual(priyaRow.y + priyaRow.height);
      }
      const priyaPin = (await pin.boundingBox())!;
      expect(priyaPin.x + priyaPin.width).toBeLessThanOrEqual((await add.boundingBox())!.x);
      // A long name truncates in the chip and the controls on the right stay put.
      await chip.boundingBox();
      const priyaAdd = (await add.boundingBox())!;
      const priyaSettings = (await settings.boundingBox())!;
      expect(priyaAdd.x + priyaAdd.width).toBeLessThanOrEqual(priyaSettings.x);
      expect(priyaSettings.x + priyaSettings.width).toBeLessThanOrEqual(viewport.width);
      expect(Math.abs(priyaAdd.x - addBox.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(priyaSettings.x - settingsBox.x)).toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'Order discount' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add charge' })).toHaveCount(0);

      await add.click();
      const menu = page.getByTestId('phone-sale-add-menu');
      await expect(menu).toBeVisible();
      for (const id of ['customer', 'misc', 'fee', 'discount', 'shipping']) {
        await expect(menu.getByTestId(`phone-sale-menu-${id}`)).toBeVisible();
      }
      await expect(menu.getByTestId('phone-sale-menu-customer')).toHaveAttribute('aria-disabled', 'true');
      await menu.getByTestId('phone-sale-menu-fee').click();
      const addDialog = page.getByTestId('phone-sale-add-dialog');
      await expect(addDialog.getByText('Add Fee', { exact: true })).toBeVisible();
      // v2 usePanelSide('cart'): the sheet docks left, opposite the cart (fee.jpg).
      await expect.poll(async () => Math.abs((await addDialog.boundingBox())?.x ?? 999)).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(addDialog).toBeHidden();

      await pin.click();
      const editor = page.getByTestId('address-editor-dialog');
      await expect(editor).toBeVisible();
      await editor.getByTestId('address-editor-done').click();
      await expect(editor).toBeHidden();

      const total = page.getByRole('columnheader', { name: 'Total' });
      await expect(total).toBeVisible();
      await settings.click();
      const settingsDialog = page.getByTestId('phone-sale-cart-settings-dialog');
      await expect(settingsDialog.getByText('Cart Settings', { exact: true })).toBeVisible();
      // v2 usePanelSide('cart'): the sheet docks left, opposite the cart (fee.jpg).
      await expect.poll(async () => Math.abs((await settingsDialog.boundingBox())?.x ?? 999)).toBeLessThanOrEqual(1);
      await settingsDialog.getByTestId('cart-columns-total-show').click();
      await page.keyboard.press('Escape');
      await expect(settingsDialog).toBeHidden();
      await expect(total).toHaveCount(0);
    });
  }
});

for (const [width, height] of [[390, 844], [360, 740]] as const) {
  test(`at ${width} the Products tab fits v2's search controls, scrolling filter pills and footer tally`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/phone-sale');
    const products = page.getByTestId('pos-tab-products');
    await products.click();
    await expect(products).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('filter-chip-inStock')).toBeVisible();
    const pillTops: number[] = [];
    let previousX = -Infinity;
    for (const chip of ['inStock', 'featured', 'onSale', 'category', 'tag', 'brand']) {
      const pill = page.getByTestId(`filter-chip-${chip}`);
      await expect(pill).toBeAttached();
      const box = (await pill.boundingBox())!;
      expect(box.x).toBeGreaterThan(previousX);
      previousX = box.x;
      pillTops.push(box.y);
    }
    expect(Math.max(...pillTops) - Math.min(...pillTops)).toBeLessThanOrEqual(1);

    const search = (await page.getByRole('searchbox', { name: 'Search products' }).boundingBox())!;
    expect(search.width).toBeGreaterThanOrEqual(120);
    for (const id of ['camera-scan-button', 'view-toggle', 'demo-product-settings']) {
      const control = page.getByTestId(id);
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(Math.abs(box.y + box.height / 2 - (search.y + search.height / 2))).toBeLessThanOrEqual(4);
    }

    const footer = page.getByTestId('catalogue-footer');
    const tally = footer.getByTestId('category-browse-footer');
    const sync = footer.getByTestId('catalogue-sync');
    await expect(tally).toHaveText('2 categories · 2 products');
    await expect(page.getByTestId('sale-catalogue-tally')).toHaveCount(0);
    await expect(tally).toBeVisible();
    await expect(sync).toBeVisible();
    const tallyBox = (await tally.boundingBox())!;
    const syncBox = (await sync.boundingBox())!;
    expect(Math.abs(syncBox.y + syncBox.height / 2 - (tallyBox.y + tallyBox.height / 2))).toBeLessThanOrEqual(1);
    expect(tallyBox.y + tallyBox.height).toBeLessThan((await products.boundingBox())!.y);
  });
}
