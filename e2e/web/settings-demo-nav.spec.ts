import { expect, test } from '@playwright/test';
import { parityShot } from './parity-shot';

test.beforeEach(async ({ page }) => {
  await page.goto('/pos/display-settings');
  await expect(page.getByTestId('settings-theme-light')).toBeVisible();
});

test.describe('Display settings at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('N1: the section list sits beside the settings card', async ({ page }) => {
    const nav = page.getByTestId('settings-nav');
    const card = page.getByTestId('settings-card');
    const sections = [
      ['general', 'General'],
      ['tax', 'Tax'],
      ['printing', 'Printing'],
      ['card-readers', 'Card readers'],
      ['customer-display', 'Customer Display'],
      ['barcode-scanning', 'Barcode Scanning'],
      ['theme', 'Theme'],
    ];
    const rows = nav.getByTestId(/^settings-nav-/);
    await expect(rows).toHaveText(sections.map(([, label]) => label));
    for (const [index, [id]] of sections.entries()) {
      await expect(rows.nth(index)).toHaveAttribute('data-testid', `settings-nav-${id}`);
      await expect(rows.nth(index)).toBeVisible();
    }
    for (const id of ['general', 'tax', 'card-readers', 'customer-display']) {
      await expect(nav.getByTestId(`settings-nav-${id}`)).not.toHaveAttribute('role', 'button');
    }
    for (const id of ['printing', 'barcode-scanning', 'theme']) {
      await expect(nav.getByTestId(`settings-nav-${id}`)).toHaveAttribute('role', 'button');
    }
    await expect(nav.getByTestId('settings-nav-theme')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('settings-nav-general')).not.toHaveAttribute('aria-current');
    await expect(card.getByRole('heading', { name: 'Theme', exact: true, level: 1 })).toBeVisible();
    await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
    await expect(page.getByText('DisplaySettings', { exact: true })).toHaveCount(0);
    await expect(card.getByRole('heading', { level: 2 })).toHaveText(['Appearance', 'Scale', 'Icons', 'Fonts']);

    const navBox = await nav.boundingBox();
    const cardBox = await card.boundingBox();
    expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(cardBox!.x);
    const themeBox = await page.getByRole('radiogroup', { name: 'Theme' }).boundingBox();
    const descriptionBox = await card
      .getByText('Choose a theme for the app. Custom themes provide different color schemes.')
      .boundingBox();
    expect(Math.abs(themeBox!.x - descriptionBox!.x)).toBeLessThanOrEqual(0.5);
    await page.screenshot({
      path: parityShot('docs/v2-parity/screens/tallyui/settings-demo-nav/demo-settings-display-light.png'),
    });
  });

  test('N2: Printing opens the printing demo', async ({ page }) => {
    await page.getByTestId('settings-nav-printing').click();
    await expect(page).toHaveURL(/\/pos\/printing-settings/);
  });
});

test.describe('Display settings at 375x667', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('N3: Menu lists the sections and Theme returns to the settings', async ({ page }) => {
    const scale = page.getByTestId('settings-scale-auto');
    const nav = page.getByTestId('settings-nav');
    await expect(scale).toBeVisible();
    await expect(nav).toHaveCount(0);
    await page.getByText('Menu', { exact: true }).click();
    await expect(page.getByTestId('settings-nav-theme')).toBeVisible();
    await page.getByTestId('settings-nav-theme').click();
    await expect(scale).toBeVisible();
    await expect(nav).toHaveCount(0);
  });
});
