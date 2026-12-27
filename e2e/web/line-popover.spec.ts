import { test, expect, type Locator } from '@playwright/test';

type Box = { x: number; y: number; width: number; height: number };
const midX = (box: Box) => box.x + box.width / 2;
const midY = (box: Box) => box.y + box.height / 2;

/** A box the same as `before`, give or take a pixel. */
async function expectSameBox(locator: Locator, before: { x: number; y: number; width: number; height: number }) {
  const after = (await locator.boundingBox())!;
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(after[key] - before[key]), key).toBeLessThanOrEqual(1);
  }
}

test.describe('Line price keypad over the till', () => {
  const SUBPIXEL = 1; // onLayout heights are whole pixels, boundingBox() is fractional

  test('opening Shirt by keyboard closes Mug so only Shirt receives the digit', async ({ page }) => {
    await page.goto('/pos/sale-charges?editor=popover');
    await page.getByRole('button', { name: 'Add Mug' }).click();
    await page.getByRole('button', { name: 'Add Shirt' }).click();
    await page.getByRole('button', { name: 'Edit price of Mug' }).click();
    await expect(page.getByRole('dialog', { name: 'Price for Mug' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit price of Shirt' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Price for Shirt' })).toBeVisible();
    await page.keyboard.type('3');
    const popover = page.getByTestId('price-popover');
    await expect(popover).toHaveCount(1);
    await expect(popover.getByTestId('price-popover-value')).toHaveText('3');
  });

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

  test.describe('from the keyboard', () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/sale-charges?editor=popover&commit=close');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await page.getByTestId('quantity-popover-trigger').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('quantity-popover')).toBeVisible();
      // The panel itself has the focus, not a key in it.
      await expect(page.getByTestId('quantity-popover-panel').locator(':scope > *')).toBeFocused();
    });

    test('E1: a typed number and Enter is Done, and the keypad stays closed', async ({ page }) => {
      await page.keyboard.type('5');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('quantity-popover')).toHaveCount(0);
      await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('5');
      await expect(page.getByTestId('quantity-popover-trigger')).toBeFocused();
      await page.waitForTimeout(300);
      await expect(page.getByTestId('quantity-popover')).toHaveCount(0);
      await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('5');
    });

    test('E2: Tab to + and Enter adds one, and the keypad stays open', async ({ page }) => {
      // At 1 the first key is Remove, the second +.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('quantity-popover-step-up')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('quantity-popover-qty-value')).toHaveText('2');
      await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('2');
      await page.waitForTimeout(300);
      await expect(page.getByTestId('quantity-popover')).toBeVisible();
      await expect(page.getByTestId('quantity-popover-qty-value')).toHaveText('2');
    });

    test('E3: a typed number and Shift+Tab out of the keypad writes it and closes', async ({ page }) => {
      await page.keyboard.type('5');
      await page.keyboard.press('Shift+Tab');
      await expect(page.getByTestId('quantity-popover')).toHaveCount(0);
      await expect(page.getByTestId('quantity-popover-trigger-value')).toHaveText('5');
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    });
  });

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
      await page.keyboard.type('1234567890123', { delay: 40 });
      const value = page.getByTestId('quantity-popover-qty-value');
      await expect(value).toHaveText('1234567890123');
      if (width === 390) {
        await expect.poll(async () => {
          const sheet = (await page.getByTestId('quantity-popover').boundingBox())!;
          return Math.abs(sheet.y + sheet.height - height);
        }).toBeLessThanOrEqual(SUBPIXEL);
      } else {
        // The popover mounts at x = 0 and moves beside its trigger a few frames later: measure once it has (centred on
        // it, or at the window's left edge when centring would cross it).
        const trigger = (await page.getByTestId('quantity-popover-trigger').first().boundingBox())!;
        await expect.poll(async () => {
          const panel = (await page.getByTestId('quantity-popover').boundingBox())!;
          return trigger.x + trigger.width / 2 - panel.width / 2 < 0 ? Math.abs(panel.x) : Math.abs(midX(panel) - midX(trigger));
        }).toBeLessThanOrEqual(SUBPIXEL);
      }
      const text = (await value.boundingBox())!;
      const cell = (await page.getByTestId('quantity-popover-qty').boundingBox())!;
      // Over the limit the row stays the stored quantity's: at 1 its left key is Remove.
      const down = (await page.getByTestId('quantity-popover-remove').boundingBox())!;
      const up = (await page.getByTestId('quantity-popover-step-up').boundingBox())!;
      expect(text.x).toBeGreaterThanOrEqual(cell.x - SUBPIXEL);
      expect(text.x + text.width).toBeLessThanOrEqual(cell.x + cell.width + SUBPIXEL);
      expect(text.x).toBeGreaterThanOrEqual(down.x + down.width - SUBPIXEL);
      expect(text.x + text.width).toBeLessThanOrEqual(up.x + SUBPIXEL);
    });
  }

  // v2's GrowKeypad: the stepper row lands on the trigger, so the number seems to grow into the keypad. sale-charges's cart
  // spans the window, its qty a few px from the left edge, so the centring is shown on product-table's right-hand cart.
  const growCases = [
    { name: 'grows down centred on the trigger at 1280x800', width: 1280, height: 800, line: 0, grow: 'down' },
    { name: 'stays in the window at the left edge at 800x600', width: 800, height: 600, line: 0, grow: 'down' },
    // With Price visible the quantity panel has no actions. A third line leaves too little room below.
    { name: 'grows up, the stepper row last, when it does not fit below at 800x600', width: 800, height: 600, line: 2, grow: 'up' },
  ] as const;
  for (const { name, width, height, line, grow } of growCases) {
    test(`the quantity keypad ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (width === 1280) {
        await page.goto('/pos/product-table');
        await page.getByTestId('product-row-shirt').getByRole('button', { name: 'Add to cart' }).click();
      } else {
        await page.goto('/pos/sale-charges?editor=popover&commit=close&dense=1');
        await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
        await page.getByRole('button', { name: 'Add Mug', exact: true }).click();
        if (line === 2) await page.getByRole('button', { name: 'Add Ajax Full-Zip Sweatshirt', exact: true }).click();
      }
      const trigger = page.getByTestId('quantity-popover-trigger').nth(line);
      await trigger.click();
      const box = (await trigger.boundingBox())!;
      const steppers = page.getByTestId('quantity-popover-steppers');
      // Measure once the open motion has settled: the stepper row's centre on the trigger's (null while the panel is hidden
      // before its first measurement).
      await expect.poll(async () => {
        const stepRow = await steppers.boundingBox();
        return stepRow ? Math.abs(midY(stepRow) - midY(box)) : Infinity;
      }).toBeLessThanOrEqual(SUBPIXEL);
      // A first open in a fresh page: growing up remounts the stepper row, and focus must stay inside the panel.
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="quantity-popover"]'))).toBe(true);
      const panel = (await page.getByTestId('quantity-popover').boundingBox())!;
      const keypad = (await page.getByTestId('quantity-popover-keypad').boundingBox())!;
      const row = (await steppers.boundingBox())!;
      if (width === 1280) expect(Math.abs(midX(panel) - midX(box))).toBeLessThanOrEqual(SUBPIXEL);
      else expect(panel.x).toBeGreaterThanOrEqual(-SUBPIXEL);
      expect(panel.y).toBeGreaterThanOrEqual(-SUBPIXEL);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width + SUBPIXEL);
      expect(panel.y + panel.height).toBeLessThanOrEqual(height + SUBPIXEL);
      if (grow === 'down') expect(row.y).toBeLessThan(keypad.y);
      else expect(row.y).toBeGreaterThanOrEqual(keypad.y + keypad.height);
      // The landing row's hairline faces the keypad: below it growing down, above it growing up.
      const hairline = await steppers.evaluate((el) => {
        const computed = getComputedStyle(el);
        return { top: computed.borderTopWidth, bottom: computed.borderBottomWidth };
      });
      expect(hairline).toEqual(grow === 'down' ? { top: '0px', bottom: '1px' } : { top: '1px', bottom: '0px' });
    });
  }

  // v2's price keypad: right edge on the trigger's, its value row landing on the price. The panel (~400 px with the quick
  // discount row) cannot land on the two-line cart's price triggers growing up (they sit too high), so a custom item adds a
  // third line low enough, in a window too short for the panel below it.
  const priceGrowCases = [
    { name: 'grows down right-aligned on the trigger at 1280x800', height: 800, line: 0, grow: 'down' },
    { name: 'grows up, the value row last, when it does not fit below at 1280x700', height: 700, line: 2, grow: 'up' },
  ] as const;
  for (const { name, height, line, grow } of priceGrowCases) {
    test(`the price keypad ${name}`, async ({ page }) => {
      const width = 1280;
      await page.setViewportSize({ width, height });
      await page.goto('/pos/sale-charges?editor=popover&commit=close');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      if (line) {
        await page.getByRole('button', { name: 'Add Mug', exact: true }).click();
        await page.getByRole('button', { name: 'Add charge', exact: true }).click();
        const form = page.getByTestId('charge-form');
        await form.getByRole('button', { name: 'Custom item', exact: true }).click();
        await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Gift wrap');
        await form.getByRole('textbox', { name: 'Amount' }).fill('3.00');
        await form.getByRole('button', { name: 'Add to Cart' }).click();
        await expect(form).toHaveCount(0);
      }
      const trigger = page.getByTestId('price-popover-trigger').nth(line);
      await trigger.click();
      const box = (await trigger.boundingBox())!;
      const value = page.getByTestId('price-popover-value-row');
      // Measure once the open motion has settled: the value row's centre on the trigger's (null while the panel is hidden
      // before its first measurement).
      await expect.poll(async () => {
        const row = await value.boundingBox();
        return row ? Math.abs(midY(row) - midY(box)) : Infinity;
      }).toBeLessThanOrEqual(SUBPIXEL);
      // A first open in a fresh page: growing up remounts the value row, and focus must stay inside the panel.
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="price-popover"]'))).toBe(true);
      const panel = (await page.getByTestId('price-popover').boundingBox())!;
      const keypad = (await page.getByTestId('price-popover-keypad').boundingBox())!;
      const row = (await value.boundingBox())!;
      expect(Math.abs(panel.x + panel.width - (box.x + box.width))).toBeLessThanOrEqual(SUBPIXEL);
      expect(panel.x).toBeGreaterThanOrEqual(-SUBPIXEL);
      expect(panel.y).toBeGreaterThanOrEqual(-SUBPIXEL);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width + SUBPIXEL);
      expect(panel.y + panel.height).toBeLessThanOrEqual(height + SUBPIXEL);
      if (grow === 'down') expect(row.y).toBeLessThan(keypad.y);
      else expect(row.y).toBeGreaterThanOrEqual(keypad.y + keypad.height);
      // The landing row's hairline faces the keypad: below it growing down, above it growing up.
      const hairline = await value.evaluate((el) => {
        const computed = getComputedStyle(el);
        return { top: computed.borderTopWidth, bottom: computed.borderBottomWidth };
      });
      expect(hairline).toEqual(grow === 'down' ? { top: '0px', bottom: '1px' } : { top: '1px', bottom: '0px' });
    });
  }
});
