import { test, expect, type Locator } from '@playwright/test';

/** A box the same as `before`, give or take a pixel. */
async function expectSameBox(locator: Locator, before: { x: number; y: number; width: number; height: number }) {
  const after = (await locator.boundingBox())!;
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(after[key] - before[key]), key).toBeLessThanOrEqual(1);
  }
}

test.describe('Line price keypad over the till', () => {
  const SUBPIXEL = 1; // onLayout heights are whole pixels, boundingBox() is fractional

  test('opens beside the line at 1280x720 with the till left in place, and applies a quick discount', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos/sale-charges?editor=popover');

    const addShirt = page.getByRole('button', { name: 'Add Shirt' });
    await page.getByRole('button', { name: 'Add Mug' }).click();
    await addShirt.click();
    const mug = page.getByText('Mug', { exact: true });
    await expect(mug).toBeVisible();
    const shirtBefore = (await addShirt.boundingBox())!;
    const mugBefore = (await mug.boundingBox())!;

    await page.getByTestId('price-popover-trigger').first().click();
    const popover = page.getByTestId('price-popover');
    await expect(popover).toBeVisible();
    expect(await popover.evaluate((el) => getComputedStyle(el).position)).toBe('absolute');
    await expectSameBox(addShirt, shirtBefore);
    await expectSameBox(mug, mugBefore);
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(-SUBPIXEL);
    expect(box.y).toBeGreaterThanOrEqual(-SUBPIXEL);
    expect(box.x + box.width).toBeLessThanOrEqual(1280 + SUBPIXEL);
    expect(box.y + box.height).toBeLessThanOrEqual(720 + SUBPIXEL);
    for (const percent of [5, 10, 15]) await expect(page.getByTestId(`price-discount-${percent}`)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('line-keypad-1280x720.png') });

    await page.getByTestId('price-discount-10').click();
    await page.getByTestId('price-popover-apply').click();
    await expect(popover).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit price of Mug' })).toHaveText('€7.20');
  });

  test("the price keypad draws v2's cell keys: no fill and no border at rest", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos/sale-charges?editor=popover');
    await page.getByRole('button', { name: 'Add Mug' }).click();
    await expect(page.getByText('Mug', { exact: true })).toBeVisible();
    await page.getByTestId('price-popover-trigger').first().click();
    const key = page.getByTestId('price-popover-keypad-key-1');
    await expect(key).toBeVisible();
    const style = await key.evaluate((el) => {
      const computed = getComputedStyle(el);
      return { backgroundColor: computed.backgroundColor, borderTopWidth: computed.borderTopWidth };
    });
    expect(style).toEqual({ backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px' });
  });

  test('light: the price keypad cell keys turn pale blue on hover', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos/sale-charges?editor=popover');
    await page.getByRole('button', { name: 'Add Mug' }).click();
    await expect(page.getByText('Mug', { exact: true })).toBeVisible();
    await page.getByTestId('price-popover-trigger').first().click();
    const key = page.getByTestId('price-popover-keypad-key-1');
    await expect(key).toBeVisible();
    const background = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await background(key)).toBe('rgba(0, 0, 0, 0)');
    await key.hover();
    await expect.poll(() => background(key)).toBe('rgb(234, 244, 255)');
  });

  test('dark: the price keypad sits on the card colour and its cell keys light one step up on hover', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos/sale-charges?editor=popover');
    await page.getByRole('button', { name: 'Add Mug' }).click();
    await expect(page.getByText('Mug', { exact: true })).toBeVisible();
    await page.getByTestId('price-popover-trigger').first().click();
    const popover = page.getByTestId('price-popover');
    const key = page.getByTestId('price-popover-keypad-key-1');
    await expect(key).toBeVisible();
    const background = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await background(popover.locator(':scope > *').first())).toBe('rgb(22, 27, 34)'); // the panel: popover = card, #161b22
    expect(await background(key)).toBe('rgba(0, 0, 0, 0)');
    await key.hover();
    await expect.poll(() => background(key)).toBe('rgb(34, 39, 46)'); // accent = muted, #22272e
  });
});

test.describe('Line quantity keypad, commit="close"', () => {
  const SUBPIXEL = 1;
  test("an edge cell's keyboard focus ring is drawn inside the compact panel", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/sale-charges?editor=popover&commit=close');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('quantity-popover-trigger').click();
    await expect(page.getByTestId('quantity-popover')).toBeVisible();
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => {
      const el = document.activeElement!;
      return { inside: !!el.closest('[data-testid="quantity-popover-panel"]'), shadow: getComputedStyle(el).boxShadow };
    });
    expect(focus.inside).toBe(true);
    expect(focus.shadow).toContain('inset');
  });

  for (const { width, height } of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`a 13-digit quantity stays inside its cell at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/pos/sale-charges?editor=popover&commit=close');
      await page.getByRole('button', { name: 'Add Shirt' }).click();
      await page.getByTestId('quantity-popover-trigger').first().click();
      await expect(page.getByTestId('quantity-popover')).toBeVisible();
      await page.keyboard.type('1234567890123');
      const value = page.getByTestId('quantity-popover-qty-value');
      await expect(value).toHaveText('1234567890123');
      // The popover mounts at x = 0 and moves beside its trigger a few frames later: measure once it has.
      const trigger = (await page.getByTestId('quantity-popover-trigger').first().boundingBox())!;
      await expect.poll(async () => Math.abs((await page.getByTestId('quantity-popover').boundingBox())!.x - trigger.x))
        .toBeLessThanOrEqual(SUBPIXEL);
      const text = (await value.boundingBox())!;
      const cell = (await page.getByTestId('quantity-popover-qty').boundingBox())!;
      const down = (await page.getByTestId('quantity-popover-step-down').boundingBox())!;
      const up = (await page.getByTestId('quantity-popover-step-up').boundingBox())!;
      expect(text.x).toBeGreaterThanOrEqual(cell.x - SUBPIXEL);
      expect(text.x + text.width).toBeLessThanOrEqual(cell.x + cell.width + SUBPIXEL);
      expect(text.x).toBeGreaterThanOrEqual(down.x + down.width - SUBPIXEL);
      expect(text.x + text.width).toBeLessThanOrEqual(up.x + SUBPIXEL);
    });
  }
});
