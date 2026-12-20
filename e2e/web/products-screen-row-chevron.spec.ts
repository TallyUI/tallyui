import { expect, test } from '@playwright/test';

let errors: string[] = [];
test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/products-screen');
  await expect(page.getByTestId('products-showing')).toBeVisible();
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("(RC1) at 1280 every row ends with v2's disabled chevron", async ({ page }) => {
  await page.getByTestId('filter-chip-inStock').click();
  await expect(page.getByTestId('products-showing')).toHaveText('Showing 5 of 5');
  for (const [id, title] of [
    ['beanie', 'Wool Beanie'],
    ['scarf', 'Cashmere Scarf'],
    ['gift-card', 'Gift Card'],
    ['mug', 'Enamel Mug'],
    ['tee', 'Organic Tee'],
  ]) {
    const lastCell = page.getByTestId('product-row-' + id).getByRole('cell').last();
    const open = lastCell.getByTestId('products-open-' + id);
    await expect(open).toBeVisible();
    await expect(open).toHaveAccessibleName('Open ' + title);
    await expect(open).toHaveAttribute('aria-disabled', 'true');
    await expect(open.locator('svg')).toBeVisible();
  }
});

test('(RC2) the open column is 60 px with no head label, after Price', async ({ page }) => {
  const head = page.getByTestId('product-table-head-open');
  await expect(head).toHaveText('');
  const open = (await head.boundingBox())!;
  const price = (await page.getByTestId('product-table-head-price').boundingBox())!;
  const card = (await page.getByTestId('products-card').boundingBox())!;
  expect(Math.abs(open.width - 60)).toBeLessThanOrEqual(1);
  expect(open.x).toBeGreaterThan(price.x);
  expect(Math.abs(open.x + open.width - (card.x + card.width - 1))).toBeLessThanOrEqual(2);
});

test.describe('Phone', () => {
  test.use({ viewport: { width: 360, height: 800 } });
  test('(RC3) at 360 the phone rows draw no open column', async ({ page }) => {
    await expect(page.getByTestId('product-table-list')).toBeVisible();
    await expect(page.locator('[data-testid^="products-open-"]')).toHaveCount(0);
  });
});
