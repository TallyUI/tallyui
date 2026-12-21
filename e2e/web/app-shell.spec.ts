import { test, expect } from '@playwright/test';

// The app shell's one layout boundary (v2 device.ts): 768 wide and 480 tall gets the rail.
test.describe('AppShell at 1280x800', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/app-shell');
  });

  test('shows the rail, navigates, and labels an item on hover', async ({ page }) => {
    const rail = page.getByRole('navigation', { name: 'Main' });
    await expect(rail).toBeVisible();
    await expect(page.getByTestId('register-bar-name')).toHaveText('Demo Store · Front counter');
    await expect(page.getByTestId('register-bar-menu')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-pos')).toHaveAttribute('aria-current', 'page');

    await page.getByTestId('nav-item-orders').click();
    await expect(page.getByTestId('app-shell-page')).toHaveText('Orders');
    await expect(page.getByTestId('nav-item-orders')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('nav-item-pos')).not.toHaveAttribute('aria-current', 'page');

    await page.getByTestId('nav-item-customers').hover();
    await expect(page.getByTestId('nav-rail-label-customers')).toHaveText('Customers');
    // Settings sits in the bottom group, at the foot of the rail.
    const settings = await page.getByTestId('nav-item-settings').boundingBox();
    expect(settings!.y).toBeGreaterThan(600);
  });

  test("lists v2's nine routes in v2's order with icons, and no stack header", async ({ page }) => {
    const rail = page.getByRole('navigation', { name: 'Main' });
    await expect(rail).toBeVisible();
    const ids = await rail
      .locator('[data-testid^="nav-item-"]:not([data-testid$="-badge"])')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')));
    expect(ids).toEqual([
      'nav-item-pos',
      'nav-item-products',
      'nav-item-orders',
      'nav-item-coupons',
      'nav-item-customers',
      'nav-item-reports',
      'nav-item-health',
      'nav-item-settings',
      'nav-item-support',
    ]);
    await expect(page.getByTestId('nav-item-pos').locator('svg')).toHaveCount(1);
    await expect(page.getByTestId('nav-item-health-badge')).toHaveText('2');
    await expect(page.getByText('AppShell', { exact: true })).toHaveCount(0);
    await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
  });

  test('draws the app version at the rail foot under the bottom items', async ({ page }) => {
    const version = page.getByTestId('nav-rail-footer').getByTestId('app-version');
    await expect(version).toHaveText(/^v \d+\.\d+\.\d+$/);
    const supportBox = await page.getByTestId('nav-item-support').boundingBox();
    const versionBox = await version.boundingBox();
    expect(versionBox!.y).toBeGreaterThan(supportBox!.y + supportBox!.height - 1);
    expect(versionBox!.y + versionBox!.height).toBeLessThanOrEqual(800);
  });
});

test.describe('AppShell at 360x640', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/pos/app-shell');
  });

  test('has no rail and opens the drawer from the menu', async ({ page }) => {
    await expect(page.getByTestId('nav-rail')).toHaveCount(0);
    await page.getByTestId('register-bar-menu').click();
    const panel = page.getByRole('dialog', { name: 'Menu' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByTestId('nav-item-pos')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);
    await expect(page.getByTestId('register-bar-menu')).toBeFocused();
  });

  test('closes on a backdrop press and navigates from an item', async ({ page }) => {
    await page.getByTestId('register-bar-menu').click();
    await expect(page.getByTestId('nav-drawer-panel')).toBeVisible();
    await page.mouse.click(320, 320);
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);

    await page.getByTestId('register-bar-menu').click();
    await page.getByTestId('nav-item-products').click();
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);
    await expect(page.getByTestId('app-shell-page')).toHaveText('Products');
  });

  test('draws the app version at the foot of the drawer', async ({ page }) => {
    await page.getByTestId('register-bar-menu').click();
    await expect(page.getByTestId('nav-drawer-footer').getByTestId('app-version')).toHaveText(/^v \d+\.\d+\.\d+$/);
  });
});

test.describe('AppShell drawer under a dialog at 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('returns focus to the menu button after a backdrop press', async ({ page }) => {
    await page.goto('/pos/app-shell');
    await page.getByTestId('register-bar-menu').click();
    await expect(page.getByTestId('nav-drawer-panel')).toBeVisible();
    await page.getByTestId('nav-drawer-backdrop').click({ position: { x: 350, y: 400 } });
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);
    await expect(page.getByTestId('register-bar-menu')).toBeFocused();
  });

  test('keeps Tab in the dialog and closes one layer per Escape', async ({ page }) => {
    await page.goto('/pos/app-shell?overlay=1');
    await page.getByTestId('register-bar-menu').click();
    const panel = page.getByTestId('nav-drawer-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('app-shell-about').click();
    const dialog = page.getByTestId('app-shell-about-dialog');
    await expect(dialog).toBeVisible();

    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
      await expect(dialog.locator(':focus')).toHaveCount(1);
      await expect(panel.locator(':focus')).toHaveCount(0);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0);
  });
});
