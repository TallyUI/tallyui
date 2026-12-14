import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 400, height: 760 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
});
test('opening the strip keeps the name in place and in view', async ({ page }) => {
  const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
  const name = row.getByText('Shirt', { exact: true });
  const before = (await name.boundingBox())!;
  const total = row.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  const actions = row.getByTestId('cart-line-strip-actions');
  // Arrived, not just still: before the spring's first frame the strip sits still off the viewport, where elementFromPoint finds nothing.
  const rowBox = (await row.boundingBox())!;
  await expect.poll(async () => {
    const box = (await actions.boundingBox())!;
    return Math.abs(box.x + box.width - (rowBox.x + rowBox.width));
  }).toBeLessThanOrEqual(1);
  expect(Math.abs((await name.boundingBox())!.x - before.x)).toBeLessThanOrEqual(1);
  const textRight = await name.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect().right;
  });
  expect(textRight).toBeLessThanOrEqual((await actions.boundingBox())!.x);
  expect(await row.getByRole('button', { name: 'Remove Shirt', exact: true }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
});
test('Remove from the open strip takes the line out', async ({ page }) => {
  const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
  await row.getByRole('button', { name: 'Edit total of Shirt', exact: true }).click();
  await row.getByRole('button', { name: 'Remove Shirt', exact: true }).click();
  await expect(row).toHaveCount(0);
});
