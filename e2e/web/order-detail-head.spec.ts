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

test('(h1) the status sits alone under the number, at the left, as v2', async ({ page }) => {
  const head = page.getByTestId('order-detail-head');
  await expect(head).toBeVisible();
  const number = head.getByText('Order #35895', { exact: true });
  const status = page.getByTestId('order-detail-status');
  await expect(number).toBeVisible();
  await expect(status).toBeVisible();
  const numberBox = (await number.boundingBox())!;
  const statusBox = (await status.boundingBox())!;
  const metaBox = (await page.getByTestId('order-detail-meta').boundingBox())!;
  expect(statusBox.y).toBeGreaterThanOrEqual(numberBox.y + numberBox.height - 1);
  expect(Math.abs(statusBox.x - numberBox.x)).toBeLessThanOrEqual(2);
  expect(metaBox.y).toBeGreaterThan(statusBox.y + statusBox.height - 1);
});

test('(h2) the store name is drawn in the foreground colour, as v2', async ({ page }) => {
  const store = page.getByTestId('order-detail-meta-emphasis');
  await expect(store).toHaveText('US Store');
  const storeColor = await store.evaluate(el => getComputedStyle(el).color);
  const metaColor = await page.getByTestId('order-detail-meta').evaluate(el => getComputedStyle(el).color);
  expect(storeColor).not.toBe(metaColor);
});

test('(h3) the meta names the cashier who rang it up, not the customer, as v2', async ({ page }) => {
  const meta = page.getByTestId('order-detail-meta');
  await expect(meta).toHaveText('Today · 14:30 · US Store · Brenda Walsh');
  await page.getByRole('tab', { name: 'Edit' }).click();
  const customer = page.getByTestId('record-tabs-panel-edit').getByTestId('order-edit-form-customer');
  await customer.getByRole('button', { name: 'Guest', exact: true }).click();
  await customer.getByTestId('order-edit-form-customer-save').click();
  await expect(customer.getByTestId('order-edit-form-customer-value')).toHaveText('Guest');
  // The View re-reads the order after the save: wait until the store's answer, with no customer, is shown.
  await page.getByRole('tab', { name: 'JSON' }).click();
  await expect(page.getByTestId('record-tabs-panel-json')).toContainText('"customer": null');
  await page.getByRole('tab', { name: 'View' }).click();
  await expect(meta).toHaveText('Today · 14:30 · US Store · Brenda Walsh');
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
