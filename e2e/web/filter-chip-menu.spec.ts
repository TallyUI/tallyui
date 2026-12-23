import { test, expect, type Page } from '@playwright/test';

// v2's filter chip menu (search-filtering.mdx: Hide from bar, Customise filter bar), through Catalogue's
// filterChipMenu / filterGroupMenu on /pos/catalogue-terms: a long press or a right-click opens the chip's menu,
// a plain press still toggles the chip, and the demo host hides the chip or records the customise item.
const openMenus = (page: Page) => page.locator('[data-testid^="chip-menu-"]:not([data-testid="chip-menu-last"])');

async function longPress(page: Page, testID: string) {
  // react-native-web's long press delay is 450 ms (PressResponder DEFAULT_LONG_PRESS_DELAY_MS); hold well past it, as overlay-anchor.spec.ts does.
  const box = (await page.getByTestId(testID).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test.describe(`at ${width}x${height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/catalogue-terms');
      await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
    });

    test('E1: a long press opens the chip menu without toggling, and Hide removes the chip', async ({ page }) => {
      const chip = page.getByTestId('filter-chip-inStock');
      const pressed = await chip.getAttribute('aria-pressed');
      await longPress(page, 'filter-chip-inStock');
      const menu = page.getByTestId('chip-menu-inStock');
      await expect(menu).toBeVisible();
      if (width === 1280) {
        // The hidden trigger sits at the chip's bottom-left: DropdownMenuContent's sideOffset 4, align start.
        const [menuBox, chipBox] = [(await menu.boundingBox())!, (await chip.boundingBox())!];
        expect(Math.abs(menuBox.y - (chipBox.y + chipBox.height + 4))).toBeLessThanOrEqual(1.5);
        expect(Math.abs(menuBox.x - chipBox.x)).toBeLessThanOrEqual(1.5);
      } else {
        // On a phone the menu is a bottom sheet, which slides up for 250 ms.
        await expect.poll(async () => {
          const box = (await menu.boundingBox())!;
          return Math.abs(box.y + box.height - height);
        }).toBeLessThanOrEqual(1);
        const menuBox = (await menu.boundingBox())!;
        expect(Math.abs(menuBox.width - width)).toBeLessThanOrEqual(1);
        expect(menuBox.height).toBeLessThanOrEqual(height * 0.92 + 1);
      }
      await expect(chip).toHaveAttribute('aria-pressed', pressed!);
      await page.getByTestId('chip-menu-inStock-hide').click();
      await expect(page.getByTestId('filter-chip-inStock')).toHaveCount(0);
    });

    test('E2: a right-click opens a group pill menu, not its picker; Customise and Hide reach the host', async ({ page }) => {
      await page.getByTestId('filter-chip-group-brand').click({ button: 'right' });
      await expect(page.getByTestId('chip-menu-group-brand')).toBeVisible();
      await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
      await page.getByTestId('chip-menu-group-brand-customise').click();
      await expect(page.getByTestId('chip-menu-last')).toHaveText('customise:brand');
      await expect(page.getByTestId('chip-menu-group-brand')).toHaveCount(0);

      await page.getByTestId('filter-chip-group-brand').click({ button: 'right' });
      await page.getByTestId('chip-menu-group-brand-hide').click();
      await expect(page.getByTestId('filter-chip-group-brand')).toHaveCount(0);
      await expect(page.getByTestId('filter-chip-group-colour')).toBeVisible();
    });

    test('E5: a press outside the open menu, even on another chip, closes it and reaches nothing underneath', async ({ page }) => {
      const chip = page.getByTestId('filter-chip-inStock');
      const pressed = await chip.getAttribute('aria-pressed');
      await page.getByTestId('filter-chip-group-brand').click({ button: 'right' });
      const menu = page.getByTestId('chip-menu-group-brand');
      await expect(menu).toBeVisible();
      const [box, m] = [(await chip.boundingBox())!, (await menu.boundingBox())!];
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      // The chip's centre lies outside the menu, so the click lands on the overlay above the chip, not on a menu item.
      expect(x < m.x || x > m.x + m.width || y < m.y || y > m.y + m.height).toBe(true);
      await page.mouse.click(x, y);
      await expect(menu).toHaveCount(0);
      await expect(chip).toHaveAttribute('aria-pressed', pressed!);
      await expect(openMenus(page)).toHaveCount(0);
      await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
    });

    test('E4: a long press on a group pill opens its menu, not its picker', async ({ page }) => {
      await longPress(page, 'filter-chip-group-brand');
      await expect(page.getByTestId('chip-menu-group-brand')).toBeVisible();
      await page.waitForTimeout(300);
      await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
    });

    test('E3: a plain press still toggles the chip and opens no menu', async ({ page }) => {
      const chip = page.getByTestId('filter-chip-inStock');
      const before = await chip.getAttribute('aria-pressed');
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
      await expect(openMenus(page)).toHaveCount(0);
    });

    test('E6: from the keyboard, Shift+F10 opens a chip menu, the arrows walk it, Escape returns to the chip; the Menu key opens a group pill menu, not its picker', async ({ page }) => {
      const chip = page.getByTestId('filter-chip-inStock');
      const pressed = await chip.getAttribute('aria-pressed');
      const menu = page.getByTestId('chip-menu-inStock');
      await chip.focus();
      await page.keyboard.press('Shift+F10');
      await expect(menu).toBeVisible();
      await expect(menu).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByTestId('chip-menu-inStock-hide')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(chip).toBeFocused();
      await expect(chip).toHaveAttribute('aria-pressed', pressed!);

      await page.getByTestId('filter-chip-group-brand').focus();
      await page.keyboard.press('ContextMenu');
      await expect(page.getByTestId('chip-menu-group-brand')).toBeVisible();
      await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
      await page.keyboard.press('Escape');
    });
  });
}
