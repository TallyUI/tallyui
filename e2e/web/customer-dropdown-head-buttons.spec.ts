// WCPOS v2 (22547bb05) uses the default IconButton in add-cart-items-menu.tsx:47 and ui-settings/index.tsx:135.
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

for (const [testID, label] of [
  ['customer-dropdown-demo-add', 'Add customer'],
  ['customer-dropdown-demo-settings', 'Cart settings'],
]) {
  test(`${label} is v2's 44 px IconButton with an 18 px glyph`, async ({ page }) => {
    await page.goto('/pos/customer-dropdown');
    const button = page.getByRole('button', { name: label });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('data-testid', testID);

    const box = (await button.boundingBox())!;
    expect(box.width).toBeCloseTo(44, 0);
    expect(box.height).toBeCloseTo(44, 0);

    const glyph = (await button.locator('svg').first().boundingBox())!;
    expect(glyph.width).toBeCloseTo(18, 0);
    expect(glyph.height).toBeCloseTo(18, 0);
  });
}

// WCPOS v2's default IconButton uses web:hover:bg-accent.
test("the cart-head IconButtons are v2's rounded-lg and wash on hover", async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  for (const label of ['Add customer', 'Cart settings']) {
    const button = page.getByRole('button', { name: label });
    await expect(button).toHaveCSS('border-top-left-radius', '8px');
    await page.mouse.move(5, 5);
    expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await button.hover();
    await expect.poll(() => button.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  }
});
