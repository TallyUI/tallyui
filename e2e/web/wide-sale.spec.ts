import { test, expect } from '@playwright/test';

test.describe('Wide sale (TU#2851)', () => {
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

      await page.getByTestId('product-tile-Shirt').click();
      await page.getByTestId('cart-checkout').click();
      await expect(page.getByTestId('pos-checkout-column')).toBeVisible();
      const atTender = (await column.getByTestId('register-bar').boundingBox())!;
      expect(Math.abs(atTender.y)).toBeLessThanOrEqual(1);
    });
  }

  test('at 1280 the open-sale strip\'s count cell opens the open-sales list over the cart, as v2', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/wide-sale');
    const strip = page.getByTestId('open-sale-tabs');
    const count = page.getByTestId('open-sales-count');
    const tabs = strip.locator('[data-testid^="open-sale-tab-"][role="tab"]');
    for (let parked = 1; parked <= 10 && !(await count.isVisible()); parked += 1) {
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
});
