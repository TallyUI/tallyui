import { test, expect } from '@playwright/test';

for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
  test(`Order details shows Hand over at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/pos/sale-note?handover=1');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').click();
    const sheet = page.getByTestId('order-note-sheet');
    const block = sheet.getByTestId('order-hand-over');
    await expect(block).toBeVisible();
    for (const [label, value] of [
      ['Status', 'POS - Open'], ['Cashier', 'Brenda Walsh'], ['Store', 'US Store'], ['Register', 'Front Counter'],
    ]) {
      await expect(block.getByText(label, { exact: true })).toBeVisible();
      await expect(block.getByText(value, { exact: true })).toBeVisible();
    }
    const sheetBox = (await sheet.boundingBox())!;
    const blockBox = (await block.boundingBox())!;
    expect(blockBox.x).toBeGreaterThanOrEqual(sheetBox.x - 1);
    expect(blockBox.x + blockBox.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 1);
    await expect(block.getByRole('button')).toHaveCount(0);
  });
}

test('Order details omits Hand over by default', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/pos/sale-note');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await page.getByTestId('cart-foot-more').click();
  await expect(page.getByTestId('order-note-sheet')).toBeVisible();
  await expect(page.getByTestId('order-hand-over')).toHaveCount(0);
});

// HO-PHONE-SCROLL / HO-SHORT-SCROLL: on a short window every Form field scrolls into full view inside the sheet,
// and the footer's Close stays in view outside the scrolling body.
for (const { name, path, size } of [
  { name: 'HO-PHONE-SCROLL', path: '/pos/sale-note?handover=1', size: { width: 360, height: 740 } },
  { name: 'HO-SHORT-SCROLL', path: '/pos/sale-note', size: { width: 360, height: 480 } },
]) {
  test(`${name}: every Order details field scrolls into view at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(path);
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').click();
    const sheet = page.getByTestId('order-note-sheet');
    await expect(sheet).toBeVisible();
    // The Form panel is the scrolling body's box; on this window its fields are taller than it, so they must scroll.
    const body = sheet.getByTestId('order-note-tabs-panel-form');
    const close = sheet.getByTestId('order-note-close');
    const scroller = body.locator(':scope > div').first();
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // Box checks with 1 px slack, not toBeInViewport({ ratio: 1 }): the body starts at a fractional y and Chromium snaps
    // scrollTop to whole pixels, so a minimal scroll can leave a field 0.25 px under the body's edge (owner probe, 21 Dec).
    for (const field of [sheet.getByTestId('order-tax-exempt-row'), sheet.getByTestId('order-custom-field-add')]) {
      await field.scrollIntoViewIfNeeded();
      const bodyBox = (await body.boundingBox())!;
      const fieldBox = (await field.boundingBox())!;
      expect(fieldBox.y).toBeGreaterThanOrEqual(bodyBox.y - 1);
      expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(bodyBox.y + bodyBox.height + 1);
      await expect(field).toBeInViewport({ ratio: 0.95 });
    }
    // The footer stays outside the scrolling body, below it and fully in the window.
    const bodyBox = (await body.boundingBox())!;
    expect(bodyBox.y + bodyBox.height).toBeLessThanOrEqual((await close.boundingBox())!.y);
    await expect(close).toBeInViewport({ ratio: 1 });
  });
}
