import { expect, test, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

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

/** Steps the Dash Digital Watch line (id 901) to 1 in its keypad, leaving its restock at the form's default. */
async function chooseWatch(page: Page) {
  await page.getByTestId('refund-qty-901').getByRole('button').click();
  await page.getByTestId('count-popover-step-up').click();
  await page.getByTestId('count-popover-done').click();
  await expect(page.getByTestId('count-popover-overlay')).toHaveCount(0);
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
  await expect(page.getByTestId('refund-line-price-901')).toHaveText('92.74');
  await expect(page.getByTestId('refund-line-price-902')).toBeVisible();
  await expect(page.getByTestId('refund-line-price-902')).toHaveText('6.94');
});

test('(f2, f3) one watch prices the refund, and confirming closes the modal and shows the note', async ({ page }) => {
  await openRefund(page);
  const total = page.getByTestId('refund-total');
  const empty = (await total.textContent()) ?? '';
  await chooseWatch(page);
  await expect(total).not.toHaveText(empty);
  // Observed in the shot: "$92.74", the form's price for the watch line (its 8280 total plus its 994 tax).
  const shown = '$92.74';
  await expect(total).toHaveText(shown);
  await expect(page.getByTestId('refund-line-amount-901')).toHaveText('92.74');

  // The form asks for a reason, then a second press to confirm.
  await page.getByTestId('refund-reason').fill('Wrong size');
  await page.getByTestId('refund-submit').click();
  await expect(page.getByTestId('refund-confirm-text')).toHaveText(`Refund ${shown} for Order #35895?`);
  // Confirm ignores presses for 500 ms after it appears (a double click on Process Refund must not refund).
  await page.waitForTimeout(600);
  await page.getByTestId('refund-confirm').click();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
  const note = page.getByTestId('order-detail-refund-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeVisible();
  await expect(note).toContainText('Refunded');
  await expect(note).toContainText(shown);
});

async function openWideReady(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/order-detail');
  await expect(page.getByTestId('order-detail-page')).toBeVisible();
  await openRefund(page);
  await chooseWatch(page);
  await page.getByTestId('refund-reason').fill('Wrong size');
}

test('(Q) at 1280x800 and at 390x844 the quantity keypad opens above the modal, inside the window', async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/pos/order-detail');
    await openRefund(page);
    // The Affirm Water Bottle line (id 902): two sold at 6.94 each.
    await page.getByTestId('refund-qty-902').getByRole('button').click();
    const panel = page.getByTestId('count-popover-panel');
    const digit = page.getByTestId('count-popover-keypad-key-2');
    // The panel is placed only once it has been measured, so both checks are retried.
    await expect(async () => {
      const frame = (await panel.boundingBox())!;
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(viewport.width);
      expect(frame.y + frame.height).toBeLessThanOrEqual(viewport.height);
      const onTop = await digit.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return hit !== null && element.contains(hit);
      });
      expect(onTop, 'the digit is the topmost element at its own centre').toBe(true);
    }).toPass({ timeout: 5000 });
    // A raw mouse press lands on whatever is on top there, the modal included.
    const key = (await digit.boundingBox())!;
    await page.mouse.click(key.x + key.width / 2, key.y + key.height / 2);
    await expect(page.getByTestId('count-popover-qty-value')).toHaveText('2');
    await page.getByTestId('count-popover-done').click();
    await expect(page.getByTestId('count-popover-overlay')).toHaveCount(0);
    await expect(page.getByTestId('refund-modal')).toBeVisible();
    await expect(page.getByTestId('refund-qty-902').getByText('2', { exact: true })).toBeVisible();
    await expect(page.getByTestId('refund-line-amount-902')).toHaveText('13.88');
  }
});

test('(E1) at 1280x800 and at 390x844 the confirmation covers the form', async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/pos/order-detail');
    await openRefund(page);
    await chooseWatch(page);
    await page.getByTestId('refund-reason').fill('Wrong size');
    const quantity = page.getByTestId('refund-qty-901');
    const box = quantity.getByRole('button');
    await box.scrollIntoViewIfNeeded();
    await page.getByTestId('refund-submit').click();
    await expect(page.getByTestId('refund-confirm-dialog')).toBeVisible();
    const covered = await box.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      return hit !== null && !hit.closest('[data-testid="refund-form"]');
    });
    expect(covered).toBe(true);
    await page.getByTestId('refund-confirm-cancel').click();
    await expect(page.getByTestId('refund-confirm')).toHaveCount(0);
    await expect(quantity.getByText('1', { exact: true })).toBeVisible();
    await expect(page.getByTestId('refund-reason')).toHaveValue('Wrong size');
  }
});

test('(E2) a double click on Process Refund does not refund', async ({ page }) => {
  await openWideReady(page);
  await page.getByTestId('refund-submit').dblclick();
  await expect(page.getByTestId('refund-confirm')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('order-detail-refund-note')).toHaveCount(0);
  await expect(page.getByTestId('refund-modal')).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByTestId('refund-confirm').click();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
});

test('(E3) Enter on Confirm inside 500 ms does nothing; Enter after it refunds', async ({ page }) => {
  await openWideReady(page);
  await page.getByTestId('refund-submit').click();
  const t0 = Date.now();
  await page.getByTestId('refund-confirm').press('Enter');
  expect(Date.now() - t0, 'the first Enter must land inside the 500 ms guard').toBeLessThan(500);
  // The stub shows its note 300 ms after a confirm, so wait past that before checking none came.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('order-detail-refund-note')).toHaveCount(0);
  await expect(page.getByTestId('refund-modal')).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByTestId('refund-confirm').press('Enter');
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);
});

test('(E4) held Enter, and two Enters 100 ms apart, on Process Refund do not refund; Confirm works after 600 ms', async ({ page }) => {
  for (const mode of ['held', 'twice'] as const) {
    await openWideReady(page);
    await page.getByTestId('refund-submit').focus();
    if (mode === 'held') {
      // A held key repeats: the first keydown, then auto-repeat keydowns for about a second.
      await page.keyboard.down('Enter');
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(33);
        await page.keyboard.down('Enter');
      }
      await page.keyboard.up('Enter');
    } else {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(100);
      await page.keyboard.press('Enter');
    }
    // The stub shows its note 300 ms after a confirm, so wait past that before checking none came.
    await page.waitForTimeout(400);
    await expect(page.getByTestId('order-detail-refund-note'), mode).toHaveCount(0);
    await expect(page.getByTestId('refund-confirm'), mode).toBeVisible();
    await page.waitForTimeout(600);
    await page.getByTestId('refund-confirm').click();
    await expect(page.getByTestId('refund-modal'), mode).toHaveCount(0);
  }
});

test('(shots) the modal with the watch chosen, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/order-detail');
    await openRefund(page);
    await chooseWatch(page);
    // The form's scroll offset differs from load to load; show the Refund Total in both shots.
    await page.getByTestId('refund-total').scrollIntoViewIfNeeded();
    await page.screenshot({ path: parityShot(`${DIR}/tallyui-refund-${colorScheme}.jpg`), type: 'jpeg', quality: 70 });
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
