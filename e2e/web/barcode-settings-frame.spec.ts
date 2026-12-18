import { expect, test } from '@playwright/test';
import { parityShot } from './parity-shot';

const ROUTE = '/pos/barcode-scanning-settings';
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

  test('F1: the section list sits beside the Barcode Scanning card', async ({ page }) => {
    await page.goto(ROUTE);
    await expect(page.getByTestId('settings-barcode-threshold')).toBeVisible();
    const nav = page.getByTestId('settings-nav');
    const card = page.getByTestId('settings-card');
    await expect(nav.getByTestId('settings-nav-barcode-scanning')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('settings-nav-theme')).not.toHaveAttribute('aria-current');
    await expect(card.getByRole('heading', { name: 'Barcode Scanning', exact: true, level: 1 })).toBeVisible();
    await expect(card.getByRole('heading', { level: 2 })).toHaveText(['Scanning', 'Sound', 'Scanner', 'Barcode Scanning Test']);

    const navBox = await nav.boundingBox();
    const cardBox = await card.boundingBox();
    expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(cardBox!.x);
    await page.screenshot({
      path: parityShot('docs/v2-parity/screens/tallyui/barcode-settings-frame/demo-settings-barcode-light.png'),
    });
  });

  test('F2: it starts as v2 does, sound off and the Scanner section empty', async ({ page }) => {
    await page.goto(ROUTE);
    const sound = page.getByTestId('barcode-sound-enabled');
    const options = page.getByTestId('barcode-sound-options');
    await expect(sound).toBeVisible();
    await expect(options).toHaveCount(0);
    await expect(page.getByTestId('barcode-input-sources')).toBeVisible();
    await expect(page.getByTestId('scanner-no-setup-needed')).toBeVisible();
    await expect(page.getByTestId('scanner-direct-none')).toBeVisible();
    await expect(page.getByTestId('scanner-setup-guide-link')).toBeVisible();
    await expect(page.getByTestId(/^scanner-profile-/)).toHaveCount(0);
    await sound.click();
    await expect(options).toBeVisible();
  });

  test('F3: ?sources=1 adds the fixture scanners', async ({ page }) => {
    await page.goto(`${ROUTE}?sources=1`);
    await expect(page.getByTestId('scanner-profile-hid-pos:1504:4608')).toBeVisible();
    await expect(page.getByTestId('scanner-no-setup-needed')).toHaveCount(0);
  });

  test('F4: Theme opens the display settings', async ({ page }) => {
    await page.goto(ROUTE);
    await page.getByTestId('settings-nav-theme').click();
    await expect(page).toHaveURL(/\/pos\/display-settings/);
    await expect(page.getByTestId('settings-theme-light')).toBeVisible();
  });

  test('F6: Scanning fields sit 52 px apart and the section title is 14 px', async ({ page }) => {
    await page.goto(ROUTE);
    const threshold = await page.getByTestId('settings-barcode-threshold').boundingBox();
    const minChars = await page.getByTestId('settings-barcode-min-chars').boundingBox();
    const prefix = await page.getByTestId('settings-barcode-prefix').boundingBox();
    const suffix = await page.getByTestId('settings-barcode-suffix').boundingBox();
    expect(Math.abs(minChars!.y - threshold!.y - 52)).toBeLessThanOrEqual(1);
    expect(Math.abs(suffix!.y - prefix!.y - 52)).toBeLessThanOrEqual(1);
    const fontSize = await page.getByText('Scanning', { exact: true }).evaluate((el) => getComputedStyle(el).fontSize);
    expect(fontSize).toBe('14px');
  });

  test('F7: the first title sits 16 px under the card header, and the first field 8 px under the title, as v2', async ({ page }) => {
    await page.goto(ROUTE);
    const header = await page.getByTestId('settings-card').locator('xpath=./*[1]').boundingBox();
    const title = await page.getByText('Scanning', { exact: true }).boundingBox();
    // The testID is on the inner input; its parent is the bordered 44 px field.
    const threshold = await page.getByTestId('settings-barcode-threshold').locator('xpath=..').boundingBox();
    expect(Math.abs(title!.y - (header!.y + header!.height) - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(threshold!.y - (title!.y + title!.height) - 8)).toBeLessThanOrEqual(1);
    const sound = await page.getByTestId('barcode-sound').boundingBox();
    const soundTitle = await page.getByTestId('barcode-sound').getByText('Sound', { exact: true }).boundingBox();
    expect(Math.abs(soundTitle!.y - sound!.y - 16)).toBeLessThanOrEqual(1);
  });

  test("F8: row keys are muted, as v2's", async ({ page }) => {
    await page.goto(ROUTE);
    const minimumLength = await page.getByText('Barcode Minimum Length', { exact: true }).evaluate((el) => getComputedStyle(el).color);
    const direct = await page.getByText('Direct connection', { exact: true }).evaluate((el) => getComputedStyle(el).color);
    const none = await page.getByTestId('scanner-direct-none').getByText('None', { exact: true })
      .evaluate((el) => getComputedStyle(el).color);
    const noSetup = await page.getByTestId('scanner-no-setup-needed').evaluate((el) => getComputedStyle(el).color);
    for (const color of [minimumLength, direct]) {
      expect(color).toBe(none);
      expect(color).not.toBe(noSetup);
    }
  });

  test("F9: the Scanner section's lines sit in v2's 8 px stack", async ({ page }) => {
    // v2's VStack space="sm" pt-1 leaves two gaps around the empty device list.
    await page.goto(ROUTE);
    const header = await page.getByTestId('barcode-input-sources').locator('xpath=./*[1]').boundingBox();
    const noSetup = await page.getByTestId('scanner-no-setup-needed').boundingBox();
    let guide = await page.getByTestId('scanner-setup-guide-link').boundingBox();
    const direct = await page.getByText('Direct connection', { exact: true }).locator('xpath=../..').boundingBox();
    expect(Math.abs(noSetup!.y - (header!.y + header!.height) - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(guide!.y - (noSetup!.y + noSetup!.height) - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(direct!.y - (guide!.y + guide!.height) - 8)).toBeLessThanOrEqual(1);

    await page.goto(`${ROUTE}?sources=1`);
    const list = await page.getByTestId('scanner-device-list').boundingBox();
    const hint = await page.getByTestId('scanner-registered-hint').boundingBox();
    guide = await page.getByTestId('scanner-setup-guide-link').boundingBox();
    expect(Math.abs(hint!.y - (list!.y + list!.height) - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(guide!.y - (hint!.y + hint!.height) - 8)).toBeLessThanOrEqual(1);
  });
});

test.describe('at 375x667', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('F5: Menu lists the sections and Barcode Scanning returns to the settings', async ({ page }) => {
    await page.goto(ROUTE);
    const threshold = page.getByTestId('settings-barcode-threshold');
    const nav = page.getByTestId('settings-nav');
    await expect(threshold).toBeVisible();
    await expect(nav).toHaveCount(0);
    await page.getByText('Menu', { exact: true }).click();
    await page.getByTestId('settings-nav-barcode-scanning').click();
    await expect(threshold).toBeVisible();
    await expect(nav).toHaveCount(0);
  });
});
