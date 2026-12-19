import { test, expect, type Locator } from '@playwright/test';

// #2073: react-native-web presses on Space only for a <button> or role="button", so each primitive with another role
// carries its own Space handler. Each test focuses the control and presses Space, as a keyboard user would.

// The nearest scrolling ancestor's scrollTop (the demo pages scroll inside a ScrollView, not the window).
async function scrollState(el: Locator) {
  return el.evaluate((node) => {
    let n: HTMLElement | null = node.parentElement;
    while (n && !(n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement;
    return { scrollable: n !== null, top: n?.scrollTop ?? 0 };
  });
}

test.describe('Space presses the primitives (#2073)', () => {
  test('K1: Space toggles a checkbox and does not scroll the page', async ({ page }) => {
    // A short viewport so the page can scroll, which makes the scroll check real.
    await page.setViewportSize({ width: 1280, height: 320 });
    await page.goto('/ui/checkbox');
    const checkbox = page.getByRole('checkbox').first();
    await expect(page.getByText('State: unchecked', { exact: true })).toBeVisible();
    await checkbox.focus();
    const before = await scrollState(checkbox);
    expect(before.scrollable).toBe(true);
    await page.keyboard.press(' ');
    await expect(checkbox).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('State: checked', { exact: true })).toBeVisible();
    // Chrome animates a Space scroll, so read the scroller only once that animation would have ended.
    await page.waitForTimeout(500);
    expect((await scrollState(checkbox)).top).toBe(before.top);
  });

  test('K2: Space toggles a switch', async ({ page }) => {
    await page.goto('/ui/switch');
    const toggle = page.getByRole('switch').first();
    await expect(page.getByText('State: off', { exact: true })).toBeVisible();
    await toggle.focus();
    await page.keyboard.press(' ');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('State: on', { exact: true })).toBeVisible();
  });

  test('K3: Space chooses a radio', async ({ page }) => {
    await page.goto('/ui/radio-group');
    const small = page.getByRole('radio').first();
    await expect(page.getByText('Selected: medium', { exact: true })).toBeVisible();
    await small.focus();
    await page.keyboard.press(' ');
    await expect(small).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('Selected: small', { exact: true })).toBeVisible();
  });

  test('K4: Space chooses a tab and shows its panel', async ({ page }) => {
    await page.goto('/ui/tabs');
    const analytics = page.getByRole('tab', { name: 'Analytics' });
    await expect(analytics).toHaveAttribute('aria-selected', 'false');
    await analytics.focus();
    await page.keyboard.press(' ');
    await expect(analytics).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Charts and graphs would appear here.', { exact: true })).toBeVisible();
  });

  test('K5: Space presses a dropdown-menu item and the menu closes', async ({ page }) => {
    await page.goto('/ui/dropdown-menu');
    // A plain item: its effect is that the menu closes.
    await page.getByText('Open Menu', { exact: true }).click();
    const profile = page.getByRole('menuitem', { name: 'Profile' });
    await expect(profile).toBeVisible();
    await profile.focus();
    await page.keyboard.press(' ');
    await expect(profile).not.toBeVisible();
    // A radio item: the menu closes and the trigger shows the choice.
    await page.getByText('Sort By: date', { exact: true }).click();
    const byName = page.getByRole('radio', { name: 'Name' });
    await expect(byName).toBeVisible();
    await byName.focus();
    await page.keyboard.press(' ');
    await expect(byName).not.toBeVisible();
    await expect(page.getByText('Sort By: name', { exact: true })).toBeVisible();
  });

  test('K6: Space chooses a select option and the list closes', async ({ page }) => {
    await page.goto('/ui/select');
    await page.getByText('Pick a fruit', { exact: true }).click();
    const banana = page.getByRole('option', { name: 'Banana' });
    await expect(banana).toBeVisible();
    await banana.focus();
    await page.keyboard.press(' ');
    await expect(banana).not.toBeVisible();
    await expect(page.getByText('Selected: Banana', { exact: true })).toBeVisible();
  });

  test('K7: Space opens a select', async ({ page }) => {
    await page.goto('/ui/select');
    const trigger = page.getByRole('combobox').filter({ hasText: 'Pick a fruit' });
    await expect(trigger).toBeVisible();
    await expect(page.getByRole('option', { name: 'Banana' })).toHaveCount(0);
    await trigger.focus();
    await page.keyboard.press(' ');
    await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
  });

  test('K8: Space opens a dropdown-menu sub menu', async ({ page }) => {
    await page.goto('/ui/dropdown-menu');
    await page.getByText('Actions', { exact: true }).click();
    const share = page.getByRole('menuitem', { name: 'Share via...' });
    await expect(share).toBeVisible();
    await expect(page.getByText('Email', { exact: true })).toHaveCount(0);
    await share.focus();
    await page.keyboard.press(' ');
    await expect(share).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Email', { exact: true })).toBeVisible();
  });
});

// #2073 part B: the components' own tab, radio, menuitem and option Pressables.
test.describe('Space presses the components (#2073)', () => {
  test('K9: Space chooses the phone cart tab', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); // phone-sale.spec.ts's viewport
    await page.goto('/pos/phone-sale');
    const cart = page.getByTestId('pos-tab-cart');
    await expect(cart).toHaveAttribute('aria-selected', 'false');
    await cart.focus();
    await page.keyboard.press(' ');
    await expect(cart).toHaveAttribute('aria-selected', 'true');
  });

  test('K10: Space chooses the table view', async ({ page }) => {
    // /pos/catalogue-search-row draws the icon form, a role="button" react-native-web already presses; this page draws the radios.
    await page.goto('/pos/tap-targets');
    const table = page.getByTestId('view-toggle-table');
    await expect(table).toHaveAttribute('aria-checked', 'false');
    await table.focus();
    await page.keyboard.press(' ');
    await expect(table).toHaveAttribute('aria-checked', 'true');
  });

  test('K10b: the arrow keys move the Grid/Table choice as one tab stop', async ({ page }) => {
    await page.goto('/pos/tap-targets');
    const grid = page.getByTestId('view-toggle-grid');
    const table = page.getByTestId('view-toggle-table');
    await grid.focus();
    await expect(grid).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(table).toHaveAttribute('aria-checked', 'true');
    await expect(table).toBeFocused();
    await page.keyboard.press('Home');
    await expect(grid).toHaveAttribute('aria-checked', 'true');
    await expect(grid).toBeFocused();
    await expect(grid).toHaveAttribute('tabindex', '0');
    await expect(table).toHaveAttribute('tabindex', '-1');
  });

  test('K11: Space chooses a category chip', async ({ page }) => {
    await page.goto('/pos/category-nav');
    await expect(page.getByText('Selected: all', { exact: true })).toBeVisible();
    // The horizontal row comes first; Tea is selected in neither row.
    const tea = page.getByTestId('category-nav-tea').first();
    await tea.focus();
    await page.keyboard.press(' ');
    await expect(page.getByText('Selected: tea', { exact: true })).toBeVisible();
    await expect(tea).toHaveAttribute('aria-checked', 'true');
  });

  test('K12: Space on the cart ⋮ opens Order details', async ({ page }) => {
    await page.goto('/pos/sale-note');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').focus();
    await expect(page.getByTestId('order-tax-exempt-switch')).toHaveCount(0);
    await page.keyboard.press(' ');
    await expect(page.getByTestId('order-tax-exempt-switch')).toBeVisible();
  });

  test('K12b: with checkout actions the cart ⋮ is a menu; Space runs an item, Escape hands focus back', async ({ page }) => {
    await page.goto('/pos/sale-note?void=1');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    const trigger = page.getByTestId('cart-foot-more');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    await trigger.click();
    await expect(page.getByRole('menuitem', { name: 'Order details' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    const voidItem = page.getByRole('menuitem', { name: 'Void' });
    await voidItem.focus();
    await page.keyboard.press(' ');
    await expect(page.getByTestId('sale-note-void-requested')).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('K13: Space selects an open-sale tab', async ({ page }) => {
    await page.goto('/pos/open-sale-tabs');
    // The first strip; its sale 3 is the open one.
    const parked = page.getByTestId('open-sale-tab-1').first();
    const open = page.getByTestId('open-sale-tab-3').first();
    await expect(open).toHaveAttribute('aria-selected', 'true');
    await expect(parked).toHaveAttribute('aria-selected', 'false');
    await parked.focus();
    await page.keyboard.press(' ');
    await expect(parked).toHaveAttribute('aria-selected', 'true');
    await expect(open).toHaveAttribute('aria-selected', 'false');
  });
});
