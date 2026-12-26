import { test, expect, type Locator, type Page } from '@playwright/test';

// On a phone Select and DropdownMenu open as a bottom sheet over a dimmed screen, as v2's AnchoredOverlay.
async function expectSheet(page: Page, panel: Locator) {
  const { width, height } = page.viewportSize()!;
  // The sheet slides up for 250 ms, so wait for its bottom edge.
  await expect.poll(async () => {
    const box = await panel.boundingBox();
    return box ? Math.abs(box.y + box.height - height) : Infinity;
  }).toBeLessThanOrEqual(1);
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.width - width)).toBeLessThanOrEqual(1);
  expect(box.height).toBeLessThanOrEqual(height * 0.92 + 1);
  return box;
}

for (const [width, height] of [[390, 844], [360, 740], [844, 390]] as const) {
  test.describe(`at ${width}x${height}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize({ width, height }));

    for (const [id, otherId] of [['nested-select', 'nested-dropdown-menu'], ['nested-dropdown-menu', 'nested-select']] as const) {
      test(`${id} in a dialog: a sheet, and a press on the scrim over another button closes the sheet only`, async ({ page }) => {
        await page.goto('/ui/dialog');
        await page.getByRole('button', { name: 'Open dialog with overlays', exact: true }).click();
        const trigger = page.getByTestId(`${id}-trigger`);
        await trigger.click();
        const panel = page.getByTestId(`${id}-content`);
        const box = await expectSheet(page, panel);
        const other = (await page.getByTestId(`${otherId}-trigger`).boundingBox())!;
        const [x, y] = [other.x + other.width / 2, other.y + other.height / 2];
        expect(y).toBeLessThan(box.y); // the press lands on the scrim, not on the sheet
        await page.mouse.click(x, y);
        await expect(panel).toHaveCount(0);
        await expect(page.getByTestId(`${otherId}-content`)).toHaveCount(0);
        await expect(page.getByPlaceholder('Nested combobox', { exact: true })).toBeVisible();
        await expect(trigger).toBeFocused();
      });
    }

    test('a nested popover opens as a sheet and its scrim closes only the popover', async ({ page }) => {
      await page.goto('/ui/dialog');
      await page.getByRole('button', { name: 'Open dialog with a popover', exact: true }).click();
      const trigger = page.getByRole('button', { name: 'Open nested popover', exact: true });
      await trigger.click();
      const panel = page.getByTestId('nested-popover-content');
      await expectSheet(page, panel);
      await page.mouse.click(width / 2, 10);
      await expect(panel).toHaveCount(0);
      await expect(trigger).toBeVisible();
    });

    test('Tax based on opens as a full-width bottom sheet', async ({ page }) => {
      await page.goto('/pos/products-screen');
      await page.getByTestId('tax-based-on-trigger').click();
      const panel = page.getByTestId('tax-based-on-content');
      await expectSheet(page, panel);
      await expect(panel).toContainText('MwSt');
      // The products demo omits onViewAllRates, so it has no footer button.
    });

    test('a long list stays under the height cap and its last option can be chosen', async ({ page }) => {
      await page.goto('/ui/select');
      await page.getByText('Choose a country', { exact: true }).click();
      await expectSheet(page, page.getByRole('listbox'));
      await page.getByRole('option', { name: 'Japan', exact: true }).click();
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(page.getByText('Selected: Japan', { exact: true })).toBeVisible();
    });
  });
}

for (const [width, height] of [[390, 844], [844, 390]] as const) {
  test(`E1 quantity at ${width}x${height} saves on scrim press`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('quantity-popover-trigger').click();
    const sheet = page.getByTestId('quantity-popover');
    await expectSheet(page, sheet);
    await page.getByTestId('quantity-popover-keypad-key-3').click();
    await page.mouse.click(width / 2, 10);
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('3');
  });
}

// On a phone the cart folds Price into an inline form. The quantity sheet has the Price and Discount actions.
test('E2 landscape phone scrolls to Done below the keypad and actions', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/pos/sale-charges?editor=popover&commit=close');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('quantity-popover-trigger').click();
  const sheet = page.getByTestId('quantity-popover');
  await expectSheet(page, sheet);
  await page.getByTestId('quantity-popover-keypad-key-3').click();
  const done = page.getByTestId('quantity-popover-done');
  await done.scrollIntoViewIfNeeded();
  await expect(done).toBeInViewport();
  await done.click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('3');
});
