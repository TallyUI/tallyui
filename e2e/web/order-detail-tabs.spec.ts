import { test, expect, type Page } from '@playwright/test';

// Desktop Chrome's default size, and the phone size address-editor.spec.ts uses.
const SIZES = [{ width: 1280, height: 720 }, { width: 360, height: 640 }];

/** The View tab's order total (in the totals block; the payment row repeats the amount) and the actions row pinned under the tabs by RecordTabs' `footer`. */
async function expectView(page: Page, total = '$113.62') {
  await expect(page.getByRole('tab', { name: 'View' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('order-detail-totals').getByText(total, { exact: true })).toBeVisible();
  await expect(page.getByTestId('order-detail-actions')).toBeVisible();
  await expect(page.getByTestId('order-detail-receipt')).toBeVisible();
  await expect(page.getByTestId('order-detail-close')).toBeVisible();
  await expect(page.getByTestId('order-detail-sync')).toBeVisible();
}

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;

  test.describe(`OrderDetail in RecordTabs at ${at}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
    });

    test('the tab row keeps RecordTabs\' 16 px side inset', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await expect(page.getByTestId('order-detail-page')).toBeVisible();
      const tabs = page.getByTestId('record-tabs');
      const root = await tabs.boundingBox();
      const row = await tabs.getByRole('tablist').boundingBox();
      expect(root).not.toBeNull();
      expect(row).not.toBeNull();
      expect(row!.x - root!.x).toBeCloseTo(16, 0);
      expect((root!.x + root!.width) - (row!.x + row!.width)).toBeCloseTo(16, 0);
    });

    test('a discounted line draws its original unit price struck through beside the paid one', async ({ page }) => {
      await page.goto('/pos/order-detail');
      const original = page.getByTestId('order-detail-line-original-price-0');
      const price = page.getByTestId('order-detail-line-price-0');
      await expect(original).toBeVisible();
      await expect(original).toHaveText('$92.00');
      await expect(price).toContainText('$82.80');
      expect(await original.evaluate(el => getComputedStyle(el).textDecorationLine)).toContain('line-through');
      const struck = await original.boundingBox();
      const paid = await price.boundingBox();
      expect(struck).not.toBeNull();
      expect(paid).not.toBeNull();
      if (size.width >= 768) expect(struck!.y).toBeLessThan(paid!.y);
      else expect(struck!.x).toBeGreaterThan(paid!.x);
    });

    test('View, then JSON with a closed nested object, then View again', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await expect(page.getByTestId('order-detail-page')).toBeVisible();
      const json = page.getByTestId('record-tabs-panel-json');
      await expectView(page);
      await expect(json).toBeHidden();

      await page.getByRole('tab', { name: 'JSON' }).click();
      await expect(page.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
      await expect(json).toBeVisible();
      await expect(json.getByText('"reference":', { exact: true })).toBeVisible();
      const customer = json.getByTestId('record-tabs-json-toggle-root.customer');
      await expect(customer).toHaveAttribute('aria-expanded', 'false');
      await expect(json.getByText('"email":', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('order-detail-actions')).toBeVisible();
      await expect(page.getByTestId('order-detail-close')).toBeVisible();

      await customer.click();
      await expect(customer).toHaveAttribute('aria-expanded', 'true');
      await expect(json.getByText('"email":', { exact: true })).toBeVisible();
      await expect(json.getByText('"Brenda Walsh"', { exact: true })).toBeVisible();

      await page.getByRole('tab', { name: 'View' }).click();
      await expectView(page);
      await expect(json).toBeHidden();
    });

    // #1673 B1: open rows wrap to the panel. The demo has no string over 30 characters yet, so the string loop is idle today.
    // The tree is measured too: the panel's ScrollView clips its content, so the panel alone never overflows.
    test('JSON rows fit the panel width with the deepest containers open', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await page.getByRole('tab', { name: 'JSON' }).click();
      const json = page.getByTestId('record-tabs-panel-json');
      for (const path of ['lines', 'lines.1', 'taxLines', 'taxLines.0']) {
        await json.getByTestId(`record-tabs-json-toggle-root.${path}`).click();
      }
      await expect(json.getByText('"Affirm Water Bottle"', { exact: true })).toBeVisible();
      for (const button of await json.locator('[data-testid^="record-tabs-json-string-"]').all()) await button.click();
      for (const id of ['record-tabs-panel-json', 'record-tabs-json']) {
        const { scrollWidth, clientWidth } = await page.getByTestId(id).evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        expect(scrollWidth, id).toBeLessThanOrEqual(clientWidth + 1);
      }
    });

    // ADR-100 and the front desk P5 condition of 3 Dec 2026: a saved billing address on a pending or on-hold order changes the
    // View total at once, with no reload or refresh. The demo's fake store offers pending and on-hold, lists Cancelled as
    // unavailable, refuses a note of "refuse", answers a note of "conflict" with a fresh value, and taxes AL postcodes 2%.
    test('Edit: status, an unavailable status, a refused note, a note conflict, then an address save changes the View total', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await page.getByRole('tab', { name: 'Edit' }).click();
      const panel = page.getByTestId('record-tabs-panel-edit');
      await expect(page.getByTestId('order-detail-close')).toBeVisible();
      const status = panel.getByTestId('order-edit-form-status');
      await expect(status.getByTestId('order-edit-form-status-value')).toHaveText('Pending');

      await status.getByTestId('order-edit-form-status-select').click();
      await page.getByTestId('order-edit-form-status-select-on-hold').click();
      await status.getByTestId('order-edit-form-status-save').click();
      await expect(status.getByTestId('order-edit-form-status-value')).toHaveText('On hold');

      await expect(status.getByTestId('order-edit-form-status-unavailable-cancelled')).toContainText('Refund the payment first');
      await status.getByTestId('order-edit-form-status-select').click();
      await expect(page.getByTestId('order-edit-form-status-select-pending')).toBeVisible();
      await expect(page.getByTestId('order-edit-form-status-select-cancelled')).toHaveCount(0);
      await page.keyboard.press('Escape');

      const note = panel.getByTestId('order-edit-form-note');
      await note.getByTestId('order-edit-form-note-input').fill('refuse');
      await note.getByTestId('order-edit-form-note-save').click();
      await expect(note.getByTestId('order-edit-form-note-error')).toHaveText('The store refused this note');

      await note.getByTestId('order-edit-form-note-input').fill('conflict');
      await note.getByTestId('order-edit-form-note-save').click();
      await expect(note.getByTestId('order-edit-form-note-conflict'))
        .toContainText('Changed in the store since you opened it; nothing was saved.');
      await expect(note.getByTestId('order-edit-form-note-conflict')).toContainText('Changed by the office');
      await expect(note.getByTestId('order-edit-form-note-input')).toHaveValue('conflict');

      const billing = panel.getByTestId('order-edit-form-billing');
      await billing.getByTestId('order-edit-form-billing-fields-postcode').fill('62704');
      await billing.getByTestId('order-edit-form-billing-save').click();
      // A clean save leaves the row's Save disabled; the form is idle again once the still-dirty note row's Save is enabled.
      await expect(note.getByTestId('order-edit-form-note-save')).toBeEnabled();
      await expect(billing.getByTestId('order-edit-form-billing-save')).toBeDisabled();
      await expect(billing.getByTestId('order-edit-form-billing-error')).toHaveCount(0);

      await page.getByRole('tab', { name: 'View' }).click();
      await expectView(page, '$111.60');
      await expect(page.getByTestId('order-detail-tax-line-0').getByText('$9.20', { exact: true })).toBeVisible();
      await expect(page.getByText('US AL 2%', { exact: true })).toHaveCount(0);
    });

    test('?edit=off shows no Edit tab', async ({ page }) => {
      await page.goto('/pos/order-detail?edit=off');
      await expectView(page);
      await expect(page.getByRole('tab', { name: 'Edit' })).toHaveCount(0);
    });
  });
}
