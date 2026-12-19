// The demo's live Barcode Scanning Test (parity R7e): keys typed into the capture field are timed in Chromium, the
// trace ends on Enter, Tab or 500 ms idle, and the component draws analyzeScanTrace's verdict, chart and history.
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ROUTE = '/pos/barcode-scanning-settings';
const SHOTS = path.resolve(__dirname, '../..', 'docs/v2-parity/screens/tallyui/barcode-scanning-settings');
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function open(page: Page, threshold?: string) {
  await page.goto(ROUTE);
  await expect(page.getByTestId('demo-barcode-capture')).toBeVisible();
  if (threshold) await page.getByTestId('settings-barcode-threshold').fill(threshold);
  await page.getByTestId('demo-barcode-capture').click();
}

async function scan(page: Page) {
  await page.keyboard.type('01234567');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('barcode-test-headline')).toHaveText('Detected as a scan → 01234567');
}

async function typeHello(page: Page) {
  await page.keyboard.type('hello', { delay: 200 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('barcode-test-headline')).toContainText('Treated as typing');
}

test('L1: the capture field is there and no verdict is drawn before a test scan', async ({ page }) => {
  await page.goto(ROUTE);
  await expect(page.getByTestId('demo-barcode-capture')).toBeVisible();
  await expect(page.getByTestId('demo-barcode-detected')).toHaveValue('');
  await expect(page.getByTestId('barcode-test-verdict')).toHaveCount(0);
});

test('L2: a fast burst ending in Enter is detected as a scan', async ({ page }) => {
  await open(page, '100');
  await scan(page);
  await expect(page.getByTestId('demo-barcode-capture')).toHaveValue('');
  await expect(page.getByTestId('barcode-test-history-0-code')).toContainText('01234567');
  await expect(page.getByTestId('barcode-test-bar-0')).toBeVisible();
});

test('L3: a short scan offers a lower minimum, and Apply saves it', async ({ page }) => {
  await open(page, '100');
  await page.keyboard.type('0123');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('barcode-test-suggestion-lower-min-chars')).toBeVisible();
  await page.getByTestId('barcode-test-apply-lower-min-chars').click();
  await expect(page.getByTestId('demo-barcode-saved')).toContainText('minimum length 4');
});

test('L4: slow keys are treated as typing', async ({ page }) => {
  await open(page);
  await typeHello(page);
  await expect(page.getByTestId('barcode-test-headline')).not.toContainText('Detected as a scan');
});

test('L5: with no Enter the trace ends on the idle timer', async ({ page }) => {
  await open(page, '100');
  await page.keyboard.type('0123456789');
  await expect(page.getByTestId('barcode-test-headline')).toBeVisible({ timeout: 3_000 });
});

test('L6: Recent attempts lists the newest first', async ({ page }) => {
  await open(page, '100');
  await scan(page);
  await typeHello(page);
  await expect(page.getByTestId('barcode-test-history-0-code')).toContainText('hello');
  await expect(page.getByTestId('barcode-test-history-1-code')).toContainText('01234567');
});

test('L7: ?verdict= still draws its fixture with no capture field', async ({ page }) => {
  await page.goto(`${ROUTE}?verdict=near`);
  await expect(page.getByTestId('barcode-test-headline')).toContainText('average gap 31ms is above your 24ms threshold');
  await expect(page.getByTestId('demo-barcode-capture')).toHaveCount(0);
  await expect(page.getByTestId('demo-barcode-detected')).toHaveCount(0);
});

test('L9: Tab ends the trace and focus stays in the field', async ({ page }) => {
  await open(page, '100');
  await page.keyboard.type('01234567');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('barcode-test-headline')).toContainText('01234567');
  await expect(page.getByTestId('demo-barcode-capture')).toBeFocused();
  await expect(page.getByTestId('demo-barcode-capture')).toHaveValue('');
});

test('L10: Detected Barcode shows the last scan and keeps it after typing', async ({ page }) => {
  await open(page, '100');
  await scan(page);
  await expect(page.getByTestId('demo-barcode-detected')).toHaveValue('01234567');
  await typeHello(page);
  await expect(page.getByTestId('demo-barcode-detected')).toHaveValue('01234567');
});

test("L11: the test boxes are v2's dimmed accent boxes", async ({ page }) => {
  await page.goto(ROUTE);
  for (const id of ['demo-barcode-capture', 'demo-barcode-detected']) {
    const style = await page.getByTestId(id).evaluate((el) => {
      const { opacity, backgroundColor } = getComputedStyle(el);
      return { opacity, backgroundColor };
    });
    expect(style).toEqual({ opacity: '0.45', backgroundColor: 'rgb(234, 244, 255)' });
  }
});

test('L8: screenshots of a live scan, light and dark', async ({ page }) => {
  await open(page, '100');
  await scan(page);
  test.skip(process.env.TALLYUI_SHOTS !== '1', 'set TALLYUI_SHOTS=1 to retake the tracked screenshots');
  const shoot = async (name: string) => {
    // The group's title at the top of the view, so its verdict, chart and Recent attempts fit below it.
    await page.getByText('Barcode Scanning Test', { exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: path.join(SHOTS, name), type: 'jpeg', quality: 70 });
  };
  await shoot('tallyui-test-live-light.jpg');
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, '100');
  await scan(page);
  await shoot('tallyui-test-live-dark.jpg');
});
