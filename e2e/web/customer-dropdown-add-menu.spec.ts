import { expect, type Locator, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

// The menu's first frame is unpositioned at (0,0), so measure and press only once it sits under the +.
async function settled(button: Locator, menu: Locator) {
  await expect.poll(async () => {
    const b = (await button.boundingBox())!;
    const m = (await menu.boundingBox())!;
    return Math.abs(m.x + m.width - (b.x + b.width));
  }, { message: 'menu settled end-aligned under the +' }).toBeLessThanOrEqual(2);
}

test("M1 the + opens v2's add menu: Add new customer, a rule, then four rows each with one glyph", async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const button = page.getByRole('button', { name: 'Add to cart' });
  await button.click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await expect(menu).toBeVisible();
  await settled(button, menu);

  const rows = menu.getByRole('menuitem');
  const names = ['Add new customer', 'Add custom item', 'Add Fee', 'Add Discount', 'Add Shipping'];
  await expect(rows).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    const row = rows.nth(index);
    await expect(row).toHaveAccessibleName(name);
    await expect(row.locator('svg')).toHaveCount(1);
    await expect(row).not.toHaveAttribute('aria-disabled');
    await expect(row).toHaveCSS('opacity', '1');
  }

  const rule = menu.getByRole('separator');
  await expect(rule).toHaveCount(1);
  const first = (await rows.first().boundingBox())!;
  const separator = (await rule.boundingBox())!;
  const second = (await rows.nth(1).boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual(separator.y);
  expect(separator.y).toBeLessThanOrEqual(second.y);
});

test('M2 pressing Add Fee closes the menu and records the row', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await menu.getByRole('menuitem', { name: 'Add Fee' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId('customer-dropdown-demo-menu-picked')).toHaveText('Add Fee pressed: a host opens its form here.');
});

test('M3 with customerAdd=off the Add new customer row is dimmed and pressing it does nothing', async ({ page }) => {
  await page.goto('/pos/customer-dropdown?customerAdd=off');
  const button = page.getByRole('button', { name: 'Add to cart' });
  await button.click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await settled(button, menu);
  const rows = menu.getByRole('menuitem');
  await expect(rows.first()).toHaveAttribute('aria-disabled', 'true');
  await expect(rows.first()).toHaveCSS('opacity', '0.45');
  for (let index = 1; index < 5; index++) {
    await expect(rows.nth(index)).toHaveCSS('opacity', '1');
  }
  await rows.first().click({ force: true });
  await expect(menu).toBeVisible();
  await expect(page.getByTestId('customer-dropdown-demo-menu-picked')).toHaveCount(0);
});

test('M4 pressing Add new customer closes the menu and records the row', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const button = page.getByRole('button', { name: 'Add to cart' });
  await button.click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await settled(button, menu);
  await menu.getByRole('menuitem', { name: 'Add new customer' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId('customer-dropdown-demo-menu-picked')).toHaveText('Add new customer pressed: a host opens its form here.');
});
