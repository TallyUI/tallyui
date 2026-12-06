import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DIR = 'docs/v2-parity/screens/tallyui/add-discount';
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/add-discount');
  await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function openCoupon(page: Page) {
  await page.getByTestId('open-add-discount').click();
  await expect(page.getByTestId('add-discount-dialog')).toBeVisible();
  await page.getByTestId('add-discount-kind-coupon').click();
  await page.getByTestId('add-coupon-combobox').click();
}

test('(c1) a listed coupon applies and closes the dialog', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-option-SUMMER10').click();
  await page.getByTestId('add-coupon-submit').click();
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});

test('(c2) an unknown typed code is refused inline and the dialog stays open', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('NOPE');
  // The open list covers Apply; Escape closes only the list and keeps the typed code.
  await page.keyboard.press('Escape');
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(page.getByTestId('add-coupon-combobox')).toHaveText('NOPE');
  await page.getByTestId('add-coupon-submit').click();
  await expect(dialog.getByRole('alert')).toHaveText('Coupon "NOPE" does not exist!');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
  mkdirSync(DIR, { recursive: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: `${DIR}/tallyui-coupon-refused-${colorScheme}.jpg`, type: 'jpeg', quality: 70 });
  }
});

test('(c3) Quick discount applies a percentage', async ({ page }) => {
  await page.getByTestId('open-add-discount').click();
  // The dialog opens at Amount (v2 add-discount.tsx:44), so switch to Percent first.
  await page.getByTestId('discount-percent-switch').getByRole('button', { name: 'Percent' }).click();
  await page.getByTestId('discount-amount-input').fill('10');
  await page.getByTestId('add-discount-submit').click();
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Quick discount 10%');
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
});

test('(c4) a listed code typed in lower case applies with its listed spelling', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('summer10');
  // The open list covers Apply; Escape closes only the list and keeps the typed code.
  await page.keyboard.press('Escape');
  await page.getByTestId('add-coupon-submit').click();
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});
