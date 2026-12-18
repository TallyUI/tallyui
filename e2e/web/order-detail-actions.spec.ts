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

test("(a1) the footer draws v2's six buttons in v2's order on one row", async ({ page }) => {
  const boxes = [];
  for (const action of ['delete', 'refund', 'sync', 'close', 'receipt', 'reopen']) {
    const button = page.getByTestId(`order-detail-${action}`);
    await expect(button).toBeVisible();
    boxes.push((await button.boundingBox())!);
  }
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
    expect(Math.abs(boxes[i].y - boxes[0].y)).toBeLessThanOrEqual(2);
  }
  await expect(page.getByTestId('order-detail-delete')).toHaveText('Delete');
  await expect(page.getByTestId('order-detail-reopen')).toHaveText('Re-open');
});

test('(a2) Delete asks first; Cancel deletes nothing', async ({ page }) => {
  await page.getByTestId('order-detail-delete').click();
  const dialog = page.getByTestId('order-detail-delete-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Delete order Order #35895');
  await page.getByTestId('order-detail-delete-dialog-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('order-detail-action-note')).toHaveCount(0);
});

test('(a3) confirming Delete shows the demo note', async ({ page }) => {
  await page.getByTestId('order-detail-delete').click();
  await page.getByTestId('order-detail-delete-dialog-confirm').click();
  await expect(page.getByTestId('order-detail-delete-dialog')).toHaveCount(0);
  const note = page.getByTestId('order-detail-action-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toHaveText('Deleted Order #35895 (demo: nothing was sent)');
});

test('(a4) Re-open shows the demo note', async ({ page }) => {
  await page.getByTestId('order-detail-reopen').click();
  const note = page.getByTestId('order-detail-action-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toHaveText('Re-opened Order #35895 (demo: nothing was sent)');
});

test('(shots) the footer, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/order-detail');
    await expect(page.getByTestId('order-detail-actions')).toBeVisible();
    // The footer is below the 720 px viewport until scrolled to.
    await page.getByTestId('order-detail-actions').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: parityShot(`docs/v2-parity/screens/tallyui/order-detail/tallyui-order-detail-footer-${colorScheme}.jpg`),
      type: 'jpeg', quality: 70,
    });
  }
});
