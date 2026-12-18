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
