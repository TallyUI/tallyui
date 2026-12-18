import { expect, test } from '@playwright/test';
import { parityShot } from './parity-shot';

const ROUTE = '/pos/printing-settings';
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

test.describe('at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('P1: the section list sits beside the Printing card', async ({ page }) => {
    await page.goto(`${ROUTE}?empty=1`);
    await expect(page.getByTestId('printers-empty-state')).toBeVisible();
    const nav = page.getByTestId('settings-nav');
    const card = page.getByTestId('settings-card');
    await expect(nav.getByTestId('settings-nav-printing')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('settings-nav-theme')).not.toHaveAttribute('aria-current');
    await expect(nav.getByTestId('settings-nav-barcode-scanning')).not.toHaveAttribute('aria-current');
    await expect(card.getByRole('heading', { name: 'Printing', exact: true })).toBeVisible();
    await expect(card.getByTestId('printing-add-printer-button')).toBeVisible();

    const navBox = await nav.boundingBox();
    const cardBox = await card.boundingBox();
    expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(cardBox!.x);
    await page.screenshot({
      path: parityShot('docs/v2-parity/screens/tallyui/printing-settings-frame/demo-settings-printing-light.png'),
    });
  });

  test('P2: the fixture printers and templates sit in the card', async ({ page }) => {
    await page.goto(ROUTE);
    const card = page.getByTestId('settings-card');
    await expect(card.getByTestId('printer-row-front-counter')).toBeVisible();
    await expect(card.getByTestId('printer-row-kitchen')).toBeVisible();
    await expect(card.getByTestId('template-row-thermal-80')).toBeVisible();
    await expect(card.getByTestId('printers-empty-state')).toHaveCount(0);
  });

  test('P3: Add printer opens the printer form', async ({ page }) => {
    await page.goto(ROUTE);
    await page.getByTestId('printing-add-printer-button').click();
    await expect(page.getByTestId('printer-form-dialog')).toBeVisible();
  });

  test('P4: Barcode Scanning opens the barcode settings', async ({ page }) => {
    await page.goto(ROUTE);
    await page.getByTestId('settings-nav-barcode-scanning').click();
    await expect(page).toHaveURL(/\/pos\/barcode-scanning-settings/);
    await expect(page.getByTestId('settings-barcode-threshold')).toBeVisible();
  });

  test("P5: the sections are flat, split by rules, rows at the title's edge", async ({ page }) => {
    await page.goto(ROUTE);
    const card = page.getByTestId('settings-card');
    const heading = await card.getByRole('heading', { name: 'Printers', exact: true }).boundingBox();
    for (const id of ['printer-row-front-counter', 'template-row-thermal-80']) {
      const row = await card.getByTestId(id).boundingBox();
      expect(Math.abs(row!.x - heading!.x)).toBeLessThanOrEqual(1);
    }
    const receipt = card.getByTestId('printing-templates-receipt');
    const printers = card.getByTestId('printing-printers');
    expect(await receipt.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await printers.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
  });
});

test.describe('at 375x667', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('P5: Menu lists the sections and Printing returns to the settings', async ({ page }) => {
    await page.goto(ROUTE);
    const addPrinter = page.getByTestId('printing-add-printer-button');
    const nav = page.getByTestId('settings-nav');
    await expect(addPrinter).toBeVisible();
    await expect(nav).toHaveCount(0);
    await page.getByText('Menu', { exact: true }).click();
    await page.getByTestId('settings-nav-printing').click();
    await expect(addPrinter).toBeVisible();
    await expect(nav).toHaveCount(0);
  });
});
