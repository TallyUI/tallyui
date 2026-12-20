import { expect, test } from '@playwright/test';

const atIndex = (url: URL) => url.pathname === '/pos';
const settings = ['/pos/display-settings', '/pos/printing-settings', '/pos/barcode-scanning-settings'];
const sales = ['/pos/phone-sale', '/pos/wide-sale'];
const routes = [...settings, '/pos/app-shell', ...sales];

test.describe('Way back at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  for (const route of routes) {
    test(`${route} returns to the POS index through the rail`, async ({ page }) => {
      await page.goto(route);
      const pos = page.getByTestId('nav-rail').getByTestId('nav-item-pos');
      await expect(pos).toBeInViewport({ ratio: 1 });
      if (settings.includes(route)) {
        await expect(page.getByTestId('nav-rail').getByTestId('nav-item-settings')).toHaveAttribute('aria-current', 'page');
      }
      await pos.click();
      await expect(page).toHaveURL(atIndex);
      await expect(page.getByRole('link', { name: 'AppShell' })).toBeVisible();
    });
  }
});

test.describe('Way back at 360x640', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  for (const route of routes) {
    test(`${route} returns to the POS index through the drawer`, async ({ page }) => {
      await page.goto(route);
      const menu = page.getByTestId('register-bar-menu');
      await expect(page.getByTestId('nav-rail')).toHaveCount(0);
      await expect(menu).toBeInViewport({ ratio: 1 });
      await menu.click();
      const panel = page.getByTestId('nav-drawer-panel');
      if (route === '/pos/app-shell') {
        await panel.getByTestId('nav-item-orders').click();
        await expect(page.getByTestId('app-shell-page')).toHaveText('Orders');
        await menu.click();
      } else if (sales.includes(route)) {
        await panel.getByTestId('nav-item-products').click();
        await expect(page).toHaveURL((url) => url.pathname === '/pos/products-screen');
        await menu.click();
      }
      await panel.getByTestId('nav-item-pos').click();
      await expect(page).toHaveURL(atIndex);
      await expect(page.getByRole('link', { name: 'AppShell' })).toBeVisible();
    });
  }
});
