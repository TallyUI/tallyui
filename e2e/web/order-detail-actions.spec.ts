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

for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
  test(`(a5) Delete and Refund read neutral inside a red border; footer buttons are 44 px at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/pos/order-detail');
    await expect(page.getByTestId('order-detail-actions')).toBeVisible();
    const actions = ['delete', 'refund', 'sync', 'close', 'receipt', 'reopen'];
    const m = await page.evaluate((ids) => {
      const box = (element: Element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      const button = (id: string) => document.querySelector(`[data-testid="order-detail-${id}"]`)!;
      const ink = (id: string) => getComputedStyle(Array.from(button(id).querySelectorAll('*')).find(
        (child) => child.childElementCount === 0 && (child.textContent ?? '').trim() !== '',
      )!).color;
      // The demo's sheet is the bordered panel RecordTabs sits in.
      let sheet = document.querySelector('[data-testid="record-tabs"]')!.parentElement!;
      while (getComputedStyle(sheet).borderLeftWidth !== '1px') sheet = sheet.parentElement!;
      const footer = document.querySelector('[data-testid="order-detail-actions"]')!;
      return {
        sheet: box(sheet), footer: box(footer), rule: getComputedStyle(footer).borderTopWidth,
        heights: ids.map((id) => box(button(id)).height),
        deleteInk: ink('delete'), refundInk: ink('refund'), syncInk: ink('sync'),
        deleteBorder: getComputedStyle(button('delete')).borderTopColor,
        refundBorder: getComputedStyle(button('refund')).borderTopColor,
      };
    }, actions);
    for (const height of m.heights) expect(Math.abs(height - 44)).toBeLessThanOrEqual(1);
    expect(m.deleteInk).toBe(m.syncInk);
    expect(m.refundInk).toBe(m.syncInk);
    expect(m.deleteInk).not.toBe(m.deleteBorder);
    expect(m.refundInk).not.toBe(m.refundBorder);
    expect(m.rule).toBe('1px');
    expect(Math.abs(m.footer.x - m.sheet.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.footer.width - m.sheet.width)).toBeLessThanOrEqual(1);
  });
}
