import { test, expect, type Page } from '@playwright/test';

// Desktop Chrome's default size, and the phone size address-editor.spec.ts uses.
const SIZES = [{ width: 1280, height: 720 }, { width: 360, height: 640 }];

/** The View tab's order total and its actions row (the demo passes onReceipt). */
async function expectView(page: Page) {
  await expect(page.getByRole('tab', { name: 'View' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('$113.62', { exact: true })).toBeVisible();
  await expect(page.getByTestId('order-detail-actions')).toBeVisible();
  await expect(page.getByTestId('order-detail-receipt')).toBeVisible();
}

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;

  test.describe(`OrderDetail in RecordTabs at ${at}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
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
      await expect(page.getByTestId('order-detail-actions')).toBeHidden();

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

    // ADR-100: the demo's mock store refuses Cancelled and answers a note of "conflict" with a fresh value.
    test('Edit: update status, a refused cancel, a note conflict', async ({ page }) => {
      await page.goto('/pos/order-detail');
      await page.getByRole('tab', { name: 'Edit' }).click();
      const panel = page.getByTestId('record-tabs-panel-edit');
      const status = panel.getByTestId('order-edit-form-status');
      await expect(status).toBeVisible();
      await expect(status.getByTestId('order-edit-form-status-value')).toHaveText('Pending');

      await status.getByTestId('order-edit-form-status-select').click();
      await page.getByTestId('order-edit-form-status-select-on-hold').click();
      await status.getByRole('button', { name: 'Update status' }).click();
      await expect(status.getByTestId('order-edit-form-status-value')).toHaveText('On hold');

      await status.getByTestId('order-edit-form-status-select').click();
      await page.getByTestId('order-edit-form-status-select-cancelled').click();
      await status.getByRole('button', { name: 'Update status' }).click();
      await expect(status.getByTestId('order-edit-form-status-error')).toHaveText('Cancelled needs a refund first');
      await expect(status.getByTestId('order-edit-form-status-value')).toHaveText('On hold');

      const note = panel.getByTestId('order-edit-form-note');
      await note.getByTestId('order-edit-form-note-input').fill('conflict');
      await note.getByRole('button', { name: 'Save' }).click();
      await expect(note.getByTestId('order-edit-form-note-conflict'))
        .toContainText('Changed in the store since you opened it; nothing was saved.');
      await expect(note.getByTestId('order-edit-form-note-conflict')).toContainText('Changed by the office');
      await expect(note.getByTestId('order-edit-form-note-input')).toHaveValue('conflict');

      await page.getByRole('tab', { name: 'View' }).click();
      await expectView(page);
    });
  });
}
