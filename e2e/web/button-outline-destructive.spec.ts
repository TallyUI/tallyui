import { test, expect, type Locator, type Page } from '@playwright/test';

// v2's outline-destructive Button: a red border with a neutral label at rest; hover (web) or press fills it red
// and turns the label the destructive foreground. Sync, a plain outline button, is the neutral reference.
test.use({ viewport: { width: 1280, height: 800 } });

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/order-detail');
  await expect(page.getByTestId('order-detail-actions')).toBeVisible();
  await page.getByTestId('order-detail-actions').scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

/** The button's background and border colours, and the colour of its label text. */
async function colours(button: Locator) {
  return button.evaluate((element) => {
    const style = getComputedStyle(element);
    const label = Array.from(element.querySelectorAll('*')).find((child) => child.childElementCount === 0 && child.textContent?.trim())!;
    return { background: style.backgroundColor, border: style.borderTopColor, label: getComputedStyle(label).color };
  });
}

async function centre(page: Page, button: Locator) {
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test('Delete and Refund rest neutral inside a red border, fill red on hover or press, and return at rest', async ({ page }) => {
  const remove = page.getByTestId('order-detail-delete');
  const refund = page.getByTestId('order-detail-refund');
  const sync = page.getByTestId('order-detail-sync');
  const neutral = (await colours(sync)).label;

  // At rest: not the red fill, and the label reads as Sync's.
  for (const button of [remove, refund]) {
    const rest = await colours(button);
    expect(rest.background).not.toBe(rest.border);
    expect(rest.label).toBe(neutral);
  }

  // Hover on Delete fills it with its border's red and turns the label away from the neutral ink.
  await remove.hover();
  await expect.poll(async () => { const c = await colours(remove); return c.background === c.border; }, { message: 'hover fill' }).toBe(true);
  expect((await colours(remove)).label).not.toBe(neutral);

  // The mouse held down on Refund fills it red too. Release off the button, so no refund opens.
  await centre(page, refund);
  await page.mouse.down();
  await expect.poll(async () => { const c = await colours(refund); return c.background === c.border; }, { message: 'press fill' }).toBe(true);
  expect((await colours(refund)).label).not.toBe(neutral);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(page.getByTestId('refund-modal')).toHaveCount(0);

  // Away from both: the resting colours are back.
  for (const button of [remove, refund]) {
    await expect.poll(async () => { const c = await colours(button); return c.background !== c.border && c.label === neutral; }, { message: 'rest again' }).toBe(true);
  }
});
