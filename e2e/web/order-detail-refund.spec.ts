import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DIR = 'docs/v2-parity/screens/tallyui/refund';
let errors: string[] = [];

// The size order-detail-tabs.spec.ts uses for desktop.
test.use({ viewport: { width: 1280, height: 720 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/order-detail');
  await expect(page.getByTestId('order-detail-page')).toBeVisible();
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function openRefund(page: Page) {
  await expect(page.getByRole('tab', { name: 'View' })).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('order-detail-refund').click();
  await expect(page.getByTestId('refund-modal')).toBeVisible();
}

/** Steps the Dash Digital Watch line (id 901) to 1, leaving its restock at the form's default. */
async function chooseWatch(page: Page) {
  await page.getByTestId('refund-qty-901').getByText('+', { exact: true }).click();
  await expect(page.getByTestId('refund-qty-901').getByText('1', { exact: true })).toBeVisible();
}

test('(f1) Refund opens the modal with both order lines', async ({ page }) => {
  await openRefund(page);
  const modal = page.getByTestId('refund-modal');
  await expect(modal.getByText('Refund Order #35895', { exact: true })).toBeVisible();
  await expect(page.getByTestId('refund-line-901')).toContainText('Dash Digital Watch');
  await expect(page.getByTestId('refund-line-902')).toContainText('Affirm Water Bottle');
  // Unit prices with tax from the demo order: the watch (8280 + 994) / 1 = 9274, the bottle (1260 + 128) / 2 = 694.
  await expect(page.getByTestId('refund-line-price-901')).toBeVisible();
  await expect(page.getByTestId('refund-line-price-901')).toHaveText('$92.74');
  await expect(page.getByTestId('refund-line-price-902')).toBeVisible();
  await expect(page.getByTestId('refund-line-price-902')).toHaveText('$6.94');
});

test('(f2, f3) one watch prices the refund, and confirming closes the modal and shows the note', async ({ page }) => {
  await openRefund(page);
  const total = page.getByTestId('refund-total');
  const empty = (await total.textContent()) ?? '';
  await chooseWatch(page);
  await expect(total).not.toHaveText(empty);
  // Observed in the shot: "$92.74", the form's price for the watch line (its 8280 total plus its 994 tax).
  const shown = (await total.textContent()) ?? '';
  await expect(page.getByTestId('refund-line-amount-901')).toHaveText(shown);

  // The form asks for a reason, then a second press to confirm.
  await page.getByTestId('refund-reason').fill('Wrong size');
  await page.getByTestId('refund-submit').click();
  await expect(page.getByTestId('refund-confirm-text')).toHaveText(`Refund ${shown} for Order #35895?`);
  await page.getByTestId('refund-confirm').click();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
  const note = page.getByTestId('order-detail-refund-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeVisible();
  await expect(note).toContainText('Refunded');
  await expect(note).toContainText(shown);
});

test('(shots) the modal with the watch chosen, light and dark', async ({ page }) => {
  mkdirSync(DIR, { recursive: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/order-detail');
    await openRefund(page);
    await chooseWatch(page);
    // The form's scroll offset differs from load to load; show the Refund Total in both shots.
    await page.getByTestId('refund-total').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${DIR}/tallyui-refund-${colorScheme}.jpg`, type: 'jpeg', quality: 70 });
  }
});

test('(f4) the close X shuts the modal with no note', async ({ page }) => {
  await openRefund(page);
  await page.getByTestId('refund-modal-dismiss').click();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
  // The stub shows its note 300 ms after a confirm, so wait past that before checking none came.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('order-detail-refund-note')).toHaveCount(0);
});

test('(f5) Cancel with a line chosen shuts the modal with no note', async ({ page }) => {
  await openRefund(page);
  await chooseWatch(page);
  await page.getByTestId('refund-cancel').click();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
  // The stub shows its note 300 ms after a confirm, so wait past that before checking none came.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('order-detail-refund-note')).toHaveCount(0);
});
