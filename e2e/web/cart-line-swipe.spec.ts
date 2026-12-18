import { test, expect, type Locator, type Page } from '@playwright/test';

/** The computed translateX of an element, from its `matrix(a, b, c, d, tx, ty)` (or `none`, at rest). */
async function translateX(element: Locator) {
  const transform = await element.evaluate((node) => getComputedStyle(node).transform);
  return transform === 'none' ? 0 : Number(transform.match(/^matrix\((.+)\)$/)![1].split(',')[4]);
}

async function addShirt(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
}

async function addBag(page: Page) {
  await addShirt(page);
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  const form = page.getByTestId('charge-form');
  await form.getByRole('button', { name: 'Fee', exact: true }).click();
  await form.getByRole('textbox', { name: 'Fee Name' }).fill('Bag');
  await form.getByRole('textbox', { name: 'Amount' }).fill('0.20');
  await form.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(form).toHaveCount(0);
}

/** Press near the right end of a row's name (it fills the row's flexible column) and drag `distance` px left in 10 steps, then let go. */
async function dragLeft(page: Page, distance: number, row = page.getByTestId('cart-fee-0'), name = 'Bag') {
  const box = (await row.getByText(name, { exact: true }).boundingBox())!;
  // From the name's middle, a drag past 70 % of a 1280 px row would leave the viewport.
  const x = box.x + box.width - 8;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - distance, y, { steps: 10 });
  await page.mouse.up();
}

async function openingDistance(row: Locator) {
  const width = (await row.getByTestId('cart-line-strip-actions').boundingBox())!.width;
  return Math.ceil(width / 2) + 30;
}

test.describe('Cart line strip swipe (PARITY row 3)', () => {
  test('E1: a drag past half the strip opens the strip onto Edit and Remove', async ({ page }) => {
    await addBag(page);
    const row = page.getByTestId('cart-fee-0').getByTestId('cart-line-row');
    const slider = row.getByTestId('cart-line-strip');
    const strip = (await row.getByTestId('cart-line-strip-actions').boundingBox())!.width;

    await dragLeft(page, await openingDistance(row));
    await expect(page.getByRole('button', { name: 'Remove Bag' })).toBeVisible();
    await expect.poll(async () => Math.abs((await translateX(slider)) + strip), { timeout: 2000 }).toBeLessThanOrEqual(2);
  });

  test('E2: a drag past 70 % of the row removes the line', async ({ page }) => {
    await addBag(page);
    const width = (await page.getByTestId('cart-fee-0').getByTestId('cart-line-row').boundingBox())!.width;

    await dragLeft(page, Math.ceil(width * 0.7) + 1);
    await expect(page.getByTestId('cart-fee-0')).toHaveCount(0);
  });

  test('E5: a quick drag past the strip that holds still before the release opens and keeps the line', async ({ page }) => {
    await addBag(page);
    const box = (await page.getByTestId('cart-fee-0').getByText('Bag', { exact: true }).boundingBox())!;
    const [x, y] = [box.x + box.width - 8, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Two quick moves, not dragLeft's 10 steps: in a local dev run those landed 25-115 ms apart, too slow for a flick (0.8 px/ms) even without the pause.
    const strip = (await page.getByTestId('cart-fee-0').getByTestId('cart-line-strip-actions').boundingBox())!.width;
    const row = (await page.getByTestId('cart-fee-0').getByTestId('cart-line-row').boundingBox())!.width;
    // Short of removePoint (line-strip-geometry.ts): only the flick could remove, and the pause before the release takes it away.
    expect(strip + 20).toBeLessThan(Math.max(strip + 56, Math.round(row * 0.6)));
    await page.mouse.move(x - 20, y);
    await page.mouse.move(x - (strip + 20), y);
    await page.waitForTimeout(300);
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Remove Bag' })).toBeVisible();
    await expect(page.getByTestId('cart-fee-0')).toHaveCount(1);
  });

  test('E3: a drag past half the strip on a product line opens the strip onto Edit and Remove', async ({ page }) => {
    await addShirt(page);
    const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });

    await dragLeft(page, await openingDistance(row), row, 'Shirt');
    await expect(row.getByTestId('cart-line-strip').getByRole('button', { name: 'Remove Shirt' })).toBeVisible();
    await expect(row.getByTestId('cart-line-strip').getByRole('button', { name: 'Edit Shirt' })).toBeVisible();
  });

  test('E4: a drag past 70 % of a product row removes the line', async ({ page }) => {
    await addShirt(page);
    const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
    const width = (await row.boundingBox())!.width;

    await dragLeft(page, Math.ceil(width * 0.7) + 1, row, 'Shirt');
    await expect(row).toHaveCount(0);
  });

  test('E6: a drag that leaves the cart panel still removes the line', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/catalogue-search-row');
    await page.getByTestId('product-tile-Shirt').click();
    const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
    // The cart is a w-96 panel right of the catalogue; the row spans it, so the row's left edge is the panel's.
    const rowBox = (await row.boundingBox())!;
    const strip = (await row.getByTestId('cart-line-strip-actions').boundingBox())!.width;
    const name = (await row.getByText('Shirt', { exact: true }).boundingBox())!;
    const [x, y] = [name.x + name.width - 8, name.y + name.height / 2];
    // 40 px into the catalogue, and past removePoint (line-strip-geometry.ts) so the release removes.
    const removePoint = Math.max(strip + 56, Math.round(rowBox.width * 0.6));
    const to = Math.min(rowBox.x - 40, x - removePoint - 10);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 12 });
    // react-native-web ends a responder on selectionchange; the strip refuses termination, so the release past removePoint still removes.
    // With the pointer over the catalogue, the drag has painted no text selection (#1650): not over the catalogue, and not over the
    // row's own quantity and name, which the pointer crosses now that the body stays put (the strip clears it on each move).
    expect(await page.evaluate(() => getSelection()!.toString())).toBe('');
    await page.mouse.up();
    await expect(row).toHaveCount(0);
  });

  test('E7: the row text is unselectable only while a drag runs', async ({ page }) => {
    await addShirt(page);
    const row = page.getByTestId('cart-line-row').filter({ hasText: 'Shirt' });
    const body = row.locator(':scope > *').nth(1);
    const slider = row.getByTestId('cart-line-strip');
    // 5 px, short of the strip's 8 px claim: no drag starts and the strip stays closed.
    await dragLeft(page, 5, row, 'Shirt');
    await expect(row.getByRole('button', { name: 'Remove Shirt' })).toBeHidden();
    expect(await translateX(slider)).toBe(0);
    // A completed drag, opened and then closed with Close, leaves the text selectable again.
    await dragLeft(page, await openingDistance(row), row, 'Shirt');
    await expect(row.getByRole('button', { name: 'Remove Shirt' })).toBeVisible();
    await row.getByTestId('cart-line-close').click();
    // Close sat where the Total was: the pointer now rests on the closed Total, which peeks, so move it away.
    await page.mouse.move(5, 5);
    await expect.poll(() => translateX(slider), { timeout: 2000 }).toBe(0);
    // The body's select-none ends with the drag (the name's Text sets select-text itself, so the triple-click alone cannot show it).
    expect(await body.evaluate((node) => getComputedStyle(node).userSelect)).not.toBe('none');
    await row.getByText('Shirt', { exact: true }).click({ clickCount: 3 });
    expect(await page.evaluate(() => getSelection()!.toString())).toContain('Shirt');
  });
});
