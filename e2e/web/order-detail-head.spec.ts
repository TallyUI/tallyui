import { expect, test } from '@playwright/test';
import { parityShot } from './parity-shot';

let errors: string[] = [];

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

test('(h1) the number is the title above the tabs, and the status sits alone under the tabs at the left, as v2', async ({ page }) => {
  const title = page.getByTestId('record-tabs-title');
  await expect(title).toBeVisible();
  await expect(title).toHaveText('Order #35895');
  await expect(page.getByTestId('order-detail-head')).toBeVisible();
  await expect(page.getByTestId('order-detail-head').getByText('Order #35895', { exact: true })).toHaveCount(0);
  const status = page.getByTestId('order-detail-status');
  await expect(status).toBeVisible();
  const titleBox = (await title.boundingBox())!;
  const tablistBox = (await page.getByTestId('record-tabs').getByRole('tablist').boundingBox())!;
  const statusBox = (await status.boundingBox())!;
  const metaBox = (await page.getByTestId('order-detail-meta').boundingBox())!;
  expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(tablistBox.y + 1);
  expect(statusBox.y).toBeGreaterThanOrEqual(tablistBox.y + tablistBox.height - 1);
  expect(Math.abs(statusBox.x - titleBox.x)).toBeLessThanOrEqual(2);
  expect(metaBox.y).toBeGreaterThan(statusBox.y + statusBox.height - 1);
});

test('(h2) the store name is drawn one size larger in the foreground colour, as v2', async ({ page }) => {
  const store = page.getByTestId('order-detail-meta-emphasis');
  const meta = page.getByTestId('order-detail-meta');
  await expect(store).toHaveText('US Store');
  const storeColor = await store.evaluate(el => getComputedStyle(el).color);
  const metaColor = await meta.evaluate(el => getComputedStyle(el).color);
  expect(storeColor).not.toBe(metaColor);
  expect(await store.evaluate(el => getComputedStyle(el).fontSize)).toBe('14px');
  expect(await store.evaluate(el => getComputedStyle(el).fontWeight)).toBe('500');
  expect(parseFloat(await meta.evaluate(el => getComputedStyle(el).fontSize))).toBeCloseTo(13, 1);
  const storeBox = (await store.boundingBox())!;
  const metaBox = (await meta.boundingBox())!;
  expect(storeBox.y).toBeGreaterThanOrEqual(metaBox.y - 1);
  expect(storeBox.y + storeBox.height).toBeLessThanOrEqual(metaBox.y + metaBox.height + 1);
});

test('(h3) the meta names the cashier who rang it up, not the customer, as v2', async ({ page }) => {
  const meta = page.getByTestId('order-detail-meta');
  await expect(meta).toHaveText('Today · 14:30 · US Store · Brenda Walsh · ');
  await page.getByRole('tab', { name: 'Edit' }).click();
  const customer = page.getByTestId('record-tabs-panel-edit').getByTestId('order-edit-form-customer');
  await customer.getByRole('button', { name: 'Guest', exact: true }).click();
  await customer.getByTestId('order-edit-form-customer-save').click();
  await expect(customer.getByTestId('order-edit-form-customer-value')).toHaveText('Guest');
  // The View re-reads the order after the save: wait until the store's answer, with no customer, is shown.
  await page.getByRole('tab', { name: 'JSON' }).click();
  await expect(page.getByTestId('record-tabs-panel-json')).toContainText('"customer": null');
  await page.getByRole('tab', { name: 'View' }).click();
  await expect(meta).toHaveText('Today · 14:30 · US Store · Brenda Walsh · ');
});

test('(h4) the title and its close button stay above the tabs on JSON, and the close button leaves the screen', async ({ page }) => {
  await page.getByRole('tab', { name: 'JSON' }).click();
  const title = page.getByTestId('record-tabs-title');
  const close = page.getByTestId('record-tabs-close');
  await expect(title).toBeVisible();
  await expect(title).toHaveText('Order #35895');
  await expect(close).toBeVisible();
  await expect(close).toHaveAccessibleName('Close');
  const titleBox = (await title.boundingBox())!;
  const closeBox = (await close.boundingBox())!;
  expect(closeBox.x + closeBox.width).toBeGreaterThan(titleBox.x + titleBox.width);
  await close.click();
  await expect(page).toHaveURL(/\/pos\/?$/);
});

test('(h5) the payment sits under the totals as v2: Cash, its amount, Captured, then Paid in full', async ({ page }) => {
  const payments = page.getByTestId('order-detail-payments');
  await expect(payments.getByText('Payment', { exact: true })).toBeVisible();
  const row = payments.getByTestId('order-detail-payment-0');
  await expect(row.getByText('Cash', { exact: true })).toBeVisible();
  await expect(row.getByText('$113.62', { exact: true })).toBeVisible();
  await expect(row.getByText('Captured', { exact: true })).toBeVisible();
  await expect(payments.getByTestId('order-detail-paid-in-full')).toHaveText('Paid in full');
  const totals = (await page.getByTestId('order-detail-totals').boundingBox())!;
  const box = (await payments.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(totals.y + totals.height);
});

test('(shots) the payment section, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/order-detail');
    const payments = page.getByTestId('order-detail-payments');
    await payments.scrollIntoViewIfNeeded();
    await expect(payments).toBeVisible();
    await page.screenshot({
      path: parityShot(`docs/v2-parity/screens/tallyui/order-detail/tallyui-order-detail-payments-${colorScheme}.jpg`),
      type: 'jpeg', quality: 70,
    });
  }
});

test('(shots) the head, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/order-detail');
    await expect(page.getByTestId('order-detail-head')).toBeVisible();
    await page.screenshot({
      path: parityShot(`docs/v2-parity/screens/tallyui/order-detail/tallyui-order-detail-head-${colorScheme}.jpg`),
      type: 'jpeg', quality: 70,
    });
  }
});
