import { expect, test } from '@playwright/test';

test.describe('Cart line strip keyboard focus', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges');
    await page.getByRole('button', { name: 'Add Shirt' }).click();
    await page.getByRole('button', { name: 'Add charge', exact: true }).click();
    const form = page.getByTestId('charge-form');
    await form.getByRole('button', { name: 'Fee', exact: true }).click();
    await form.getByRole('textbox', { name: 'Name' }).fill('Bag');
    await form.getByRole('textbox', { name: 'Amount' }).fill('0.20');
    await form.getByRole('button', { name: 'Add to Cart' }).click();
    await expect(form).toHaveCount(0);
  });

  test('Enter focuses Edit and Escape returns to the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });

  test('Tab reaches Close and Enter returns to the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button', { name: 'Close actions for Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });

  test('Shift+Tab from a closed Total skips its own actions', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    await row.getByRole('button', { name: 'Edit total of Bag', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    for (const id of ['cart-line-edit', 'cart-line-remove', 'cart-line-close']) {
      await expect(row.getByTestId(id)).not.toBeFocused();
    }
  });

  test('Enter on an open Total closes it and keeps focus there', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(total).toBeFocused();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('charge-form')).toHaveCount(0);
  });

  test('Enter on Edit closes the strip onto the Total', async ({ page }) => {
    const row = page.getByTestId('cart-fee-0');
    const total = row.getByRole('button', { name: 'Edit total of Bag', exact: true });
    await total.focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: 'Edit Bag', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('charge-form')).toBeVisible();
    await expect(total).toHaveAttribute('aria-expanded', 'false');
  });
});

// Motion on: the open-focus lands while the strip still sits past the row's right edge, and must not scroll the row to it.
test('Enter opens the strip without scrolling the row, and Escape leaves it unscrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
  const name = row.getByText('Shirt', { exact: true });
  const nameX = (await name.boundingBox())!.x;
  // Nothing scrolled: neither the row nor any ancestor up to the body, and the name where it started.
  const unmoved = async () => {
    expect(await row.evaluate((node) => { const lefts = [node.scrollLeft];
      for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) lefts.push(up.scrollLeft);
      return lefts.filter(Boolean); })).toEqual([]);
    expect(Math.abs((await name.boundingBox())!.x - nameX)).toBeLessThanOrEqual(1);
  };
  // The actions' edges in the row's own frame, so a scrolled row cannot fake arrival.
  const actions = (side: 'left' | 'right') => row.evaluate((node, edge) => node.querySelector('[data-testid="cart-line-strip-actions"]')!
    .getBoundingClientRect()[edge] + node.scrollLeft - node.getBoundingClientRect().right, side);
  await unmoved();
  const total = row.getByRole('button', { name: 'Edit total of Shirt', exact: true });
  await expect.poll(() => row.getByTestId('cart-line-strip').evaluate((node) => node.style.width)).not.toBe(''); // Measured: before its first layout the strip opens by 0 px.
  await total.focus();
  await page.keyboard.press('Enter');
  await expect(row.getByTestId('cart-line-edit').or(row.getByTestId('cart-line-remove')).first()).toBeFocused();
  await expect.poll(async () => Math.abs(await actions('right'))).toBeLessThanOrEqual(1);
  await unmoved();
  await page.keyboard.press('Escape');
  await expect(total).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => actions('left')).toBeGreaterThanOrEqual(-1);
  await unmoved();
  expect(await row.evaluate((node) => getComputedStyle(node).overflowX)).toBe('clip');
});
