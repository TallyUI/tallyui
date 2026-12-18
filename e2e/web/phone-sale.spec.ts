import { test, expect } from '@playwright/test';
import { parityShot } from './parity-shot';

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
});
