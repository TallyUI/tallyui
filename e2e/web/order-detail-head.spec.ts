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
