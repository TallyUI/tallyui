import { expect, test, type Page } from '@playwright/test';

async function overflowingCart(page: Page) {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add Mug' }).click();
  const lines = page.getByTestId('cart-footer').locator('xpath=../preceding-sibling::*[1]');
  const overflow = () => lines.evaluate((node) => node.scrollHeight - node.clientHeight);
  for (let index = 0; index < 12 && await overflow() <= 0; index++) {
    await page.getByRole('button', { name: 'Add charge', exact: true }).click();
    const form = page.getByTestId('charge-form');
    await form.getByRole('button', { name: 'Fee', exact: true }).click();
    await form.getByRole('textbox', { name: 'Fee Name' }).fill(`Bag ${index + 1}`);
    await form.getByRole('textbox', { name: 'Amount' }).fill('0.20');
    await form.getByRole('button', { name: 'Add to Cart' }).click();
    await expect(form).toHaveCount(0);
  }
  expect(await overflow()).toBeGreaterThan(0);
  const total = page.getByRole('button', { name: /^Shirt, .+, actions$/ });
  return { lines, total };
}

test('wheeling the Cart lines closes the open strip', async ({ page }) => {
  const { lines, total } = await overflowingCart(page);
  await total.click();
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await lines.hover();
  const top = await lines.evaluate((node) => node.scrollTop);
  await page.mouse.wheel(0, 180);
  await expect.poll(() => lines.evaluate((node) => node.scrollTop)).toBeGreaterThan(top);
  await expect(total).toHaveAttribute('aria-expanded', 'false');
});

test('scrolling a clipped row into view keeps its keyboard actions open', async ({ page }) => {
  const { lines, total } = await overflowingCart(page);
  await lines.evaluate((node) => { node.scrollTop = 4; });
  // Let the Cart see the 4 px scroll first, so the focus scroll back to 0 is a change it sees (react-native-web's scroll-end event comes 100 ms after the last scroll, ScrollViewBase.js).
  await page.waitForTimeout(300);
  await total.focus();
  await page.keyboard.press('Enter');
  // Focusing Edit scrolls the clipped row into view; wait for that scroll, then past react-native-web's scroll-end event (100 ms after the last scroll, ScrollViewBase.js), which may carry it.
  await expect.poll(() => lines.evaluate((node) => node.scrollTop)).toBe(0);
  await page.waitForTimeout(300);
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Edit Shirt', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(total).toHaveAttribute('aria-expanded', 'true');
});

test('the lines shrinking until they fit keeps the open strip', async ({ page }) => {
  const { lines } = await overflowingCart(page);
  const total = page.getByRole('button', { name: /^Mug, .+, actions$/ });
  await lines.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await page.waitForTimeout(300);
  await total.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const top = await lines.evaluate((node) => node.scrollTop);
  expect(top).toBeGreaterThan(0);
  await total.click();
  await page.waitForTimeout(300);
  await expect(total).toHaveAttribute('aria-expanded', 'true');
  await lines.evaluate((node, mugTotal) => {
    // Disable anchoring so the browser clamps to the bottom edge instead of anchoring the rows above.
    node.style.overflowAnchor = 'none';
    for (const child of Array.from(node.firstElementChild!.children)) {
      if (child.querySelector('[data-testid="cart-line-total"]') !== mugTotal) (child as HTMLElement).style.display = 'none';
    }
  }, await total.elementHandle());
  await expect.poll(() => lines.evaluate((node) => node.scrollTop)).toBe(0);
  expect(await lines.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
  await page.waitForTimeout(300);
  await expect(total).toHaveAttribute('aria-expanded', 'true');
});
