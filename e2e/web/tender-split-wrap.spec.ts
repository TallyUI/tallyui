import { test, expect, type Page } from '@playwright/test';

// The ways keep one row and scroll sideways on a narrow pane, as in v2's tender pane
// (Paul, 2026-11-08), superseding the wrap of #1478.
const WAYS = [2, 3, 4, 5, 6];

/** Add a Shirt, check out, press Split; on a phone the cart is its own tab. */
async function openSplitWays(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/pos/split-sale');
  await page.getByTestId('product-tile-Shirt').click();
  if (width < 768) await page.getByText('Cart', { exact: true }).first().click();
  await page.getByTestId('cart-checkout').click();
  await page.getByTestId('tender-split-chip').click();
  const ways = page.getByTestId('tender-split-ways');
  await expect(ways).toBeVisible();
  return ways;
}

async function expectOneRow(page: Page, ways: ReturnType<Page['getByTestId']>) {
  const two = (await page.getByTestId('tender-split-even-2').boundingBox())!;
  for (const count of WAYS) {
    const tile = (await page.getByTestId(`tender-split-even-${count}`).boundingBox())!;
    expect(Math.abs(tile.y - two.y), `${count} ways row`).toBeLessThanOrEqual(1);
  }
  const box = (await ways.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

async function expectCutTile(page: Page, ways: ReturnType<Page['getByTestId']>) {
  // The row widens its tiles after measuring itself.
  await expect(async () => {
    const box = (await ways.boundingBox())!;
    const right = box.x + box.width;
    const visibleFractions: number[] = [];
    for (const count of WAYS) {
      const tile = (await page.getByTestId(`tender-split-even-${count}`).boundingBox())!;
      if (tile.x < right && tile.x + tile.width > right) visibleFractions.push((right - tile.x) / tile.width);
    }
    expect(visibleFractions).toHaveLength(1);
    expect(visibleFractions[0]).toBeGreaterThanOrEqual(0.25);
    expect(visibleFractions[0]).toBeLessThanOrEqual(0.75);
  }).toPass({ timeout: 5000 });
}

test.describe('Even-split tiles', () => {
  test('keep one row that scrolls sideways on a phone at 390x844', async ({ page }) => {
    const ways = await openSplitWays(page, 390, 844);
    await expectOneRow(page, ways);
    const { scrollWidth, clientWidth } = await ways.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(scrollWidth, 'tender-split-ways scrollWidth').toBeGreaterThan(clientWidth);
    await expectCutTile(page, ways);
    await page.getByTestId('tender-split-even-6').scrollIntoViewIfNeeded();
    const box = (await ways.boundingBox())!;
    const six = (await page.getByTestId('tender-split-even-6').boundingBox())!;
    expect(six.x + six.width).toBeLessThanOrEqual(box.x + box.width + 1);
    await page.getByTestId('tender-split-even-6').click();
    await expect(ways).toHaveCount(0);
  });

  test('show a cut tile at 360x740', async ({ page }) => {
    const ways = await openSplitWays(page, 360, 740);
    await expectCutTile(page, ways);
  });

  test('keep one row at 1280x800', async ({ page }) => {
    const ways = await openSplitWays(page, 1280, 800);
    await expectOneRow(page, ways);
  });
});
