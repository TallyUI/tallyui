import { test, expect } from '@playwright/test';

test.describe('Product table row extras', () => {
  test('leads rows with thumbnails and adds once from the row + at 1280x800', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/product-table');

    await expect(page.getByTestId(/^product-row-\w+$/)).toHaveCount(3);
    await expect(page.getByTestId('product-row-shirt').locator('img')).toHaveCount(1);

    const cart = page.getByTestId('product-table-cart');
    await page.getByTestId('product-row-shirt').getByRole('button', { name: 'Add to cart' }).click();
    await expect(cart.getByRole('button', { name: 'Edit quantity of Shirt' })).toHaveCount(1);
    await expect(cart.getByRole('button', { name: 'Decrease Shirt' })).toHaveCount(0);
    await expect(cart.getByText('1', { exact: true })).toHaveCount(1);
    await expect(cart.getByText('2', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Choose variant')).toHaveCount(0);

    await page.getByTestId('product-row-hoodie').getByRole('button', { name: 'Variations' }).click();
    const chooser = page.getByLabel('Choose variant');
    await expect(chooser).toBeVisible();
    await expect(chooser.getByText('S', { exact: true })).toBeVisible();
    await expect(chooser.getByText('M', { exact: true })).toBeVisible();
  });

  // #2011: a pressable row stays a row. Without the add column it is the keyboard way in; with it the + is.
  test('E-A1: Enter on a focused row adds without the add column; with it Tab skips the row for the +', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/catalogue-search-row');
    await page.getByTestId('view-toggle-table').click();
    const shirt = page.getByTestId('product-row-shirt');
    await expect(shirt).toHaveAttribute('role', 'row');
    await page.getByRole('button', { name: /^Sort by / }).last().focus();
    await page.keyboard.press('Tab');
    await expect(shirt).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Edit quantity of Shirt' })).toHaveCount(1);

    await page.goto('/pos/product-table');
    const row = page.getByTestId('product-row-shirt');
    await expect(row).toHaveAttribute('tabindex', '-1');
    await page.getByRole('button', { name: /^Sort by / }).last().focus();
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button', { name: 'Add to cart' })).toBeFocused();
  });

  // #2045: react-native-web presses only button-like targets on Space, so the row selects on Space itself, without scrolling.
  test('E-A2: Space on a focused row adds once without the add column and scrolls nothing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/catalogue-search-row');
    await page.getByTestId('view-toggle-table').click();
    const shirt = page.getByTestId('product-row-shirt');
    await page.getByRole('button', { name: /^Sort by / }).last().focus();
    await page.keyboard.press('Tab');
    await expect(shirt).toBeFocused();
    // Two products do not fill the table, so cap its scroller (the row's nearest auto/scroll ancestor) at one row: Space then has something to scroll.
    await shirt.evaluate((el) => { let node = el.parentElement;
      while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
      node!.style.maxHeight = `${el.offsetHeight}px`; node!.dataset.e2eScroller = ''; });
    // window.scrollY, the table's scrollTop, and how far the table can scroll.
    const scrolls = () => page.locator('[data-e2e-scroller]').evaluate((node) => [window.scrollY, node.scrollTop, node.scrollHeight - node.clientHeight]);
    const before = await scrolls();
    expect(before[2]).toBeGreaterThan(0);
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Edit quantity of Shirt' })).toHaveCount(1);
    // Chromium scrolls on Space smoothly, after the add shows: wait so a missed preventDefault has scrolled by now.
    await page.waitForTimeout(500);
    expect(await scrolls()).toEqual(before);
  });

  test("P-POP1: a line's quantity opens v2's keypad popover and Done applies it at 1280x800", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/product-table');
    const cart = page.getByTestId('product-table-cart');
    await page.getByTestId('product-row-shirt').getByRole('button', { name: 'Add to cart' }).click();
    await cart.getByRole('button', { name: 'Edit quantity of Shirt' }).click();
    const popover = page.getByTestId('quantity-popover');
    await expect(popover).toBeVisible();
    await expect(popover.getByTestId('quantity-popover-remove')).toBeVisible();
    await expect(popover.getByTestId('quantity-popover-done')).toBeVisible();
    await popover.getByTestId('quantity-popover-keypad-key-3').click();
    await popover.getByTestId('quantity-popover-done').click();
    await expect(popover).toBeHidden();
    await expect(cart.getByTestId('quantity-popover-trigger-value')).toHaveText('3');
  });
});
