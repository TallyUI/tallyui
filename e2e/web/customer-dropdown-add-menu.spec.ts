import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test("M1 the + opens v2's add menu: a disabled Add new customer row, a rule, then four rows each with one glyph", async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const button = page.getByRole('button', { name: 'Add to cart' });
  await button.click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await expect(menu).toBeVisible();

  const rows = menu.getByRole('menuitem');
  const names = ['Add new customer', 'Add custom item', 'Add Fee', 'Add Discount', 'Add Shipping'];
  await expect(rows).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    const row = rows.nth(index);
    await expect(row).toHaveAccessibleName(name);
    await expect(row.locator('svg')).toHaveCount(1);
    if (index === 0) {
      await expect(row).toHaveAttribute('aria-disabled', 'true');
      await expect(row).toHaveCSS('opacity', '0.45');
    } else {
      await expect(row).not.toHaveAttribute('aria-disabled');
      await expect(row).toHaveCSS('opacity', '1');
    }
  }

  const rule = menu.getByRole('separator');
  await expect(rule).toHaveCount(1);
  const first = (await rows.first().boundingBox())!;
  const separator = (await rule.boundingBox())!;
  const second = (await rows.nth(1).boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual(separator.y);
  expect(separator.y).toBeLessThanOrEqual(second.y);

  const buttonBox = (await button.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(Math.abs(menuBox.x + menuBox.width - (buttonBox.x + buttonBox.width))).toBeLessThanOrEqual(2);
});

test('M2 pressing Add Fee closes the menu and records the row', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await menu.getByRole('menuitem', { name: 'Add Fee' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId('customer-dropdown-demo-menu-picked')).toHaveText('Add Fee pressed: a host opens its form here.');
});

test('M3 pressing the disabled Add new customer row does nothing', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  const menu = page.getByTestId('customer-dropdown-demo-add-menu');
  await menu.getByRole('menuitem').first().click({ force: true });
  await expect(menu).toBeVisible();
  await expect(page.getByTestId('customer-dropdown-demo-menu-picked')).toHaveCount(0);
});
