import { test, expect } from '@playwright/test';

// Desktop Chrome's default size, and the phone size app-shell.spec.ts uses (the sheet is full width there).
const SIZES = [{ width: 1280, height: 720 }, { width: 360, height: 640 }];

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;

  test.describe(`DialogContent side sheets at ${at}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      // Reduced motion, so the slide does not move the box while it is measured.
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    test('side="left" is anchored to the left edge, full height, and Escape closes it', async ({ page }, testInfo) => {
      await page.goto('/ui/dialog');
      await page.getByTestId('open-left-sheet').click();
      const sheet = page.getByTestId('demo-left-sheet');
      await expect(sheet).toBeVisible();
      await expect.poll(async () => Math.abs((await sheet.boundingBox())!.x), { message: 'left edge' }).toBeLessThanOrEqual(1);
      const box = (await sheet.boundingBox())!;
      expect(Math.abs(box.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - size.height)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`left-sheet-${at}.png`) });
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
    });

    test('side="right" is still anchored to the right edge', async ({ page }, testInfo) => {
      await page.goto('/ui/dialog');
      await page.getByTestId('open-side-sheet').click();
      const sheet = page.getByTestId('demo-side-sheet');
      await expect(sheet).toBeVisible();
      await expect.poll(async () => {
        const box = (await sheet.boundingBox())!;
        return Math.abs(box.x + box.width - size.width);
      }, { message: 'right edge' }).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`right-sheet-${at}.png`) });
      await page.getByTestId('demo-side-sheet-done').click();
      await expect(sheet).toHaveCount(0);
    });

    test("the cart's Order details sheet opens on the left edge", async ({ page }, testInfo) => {
      await page.goto('/pos/sale-note');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await page.getByTestId('cart-foot-more').click();
      const sheet = page.getByTestId('order-note-sheet');
      await expect(sheet).toBeVisible();
      await expect.poll(async () => Math.abs((await sheet.boundingBox())!.x), { message: 'left edge' }).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`order-note-sheet-${at}.png`) });
    });
  });
}

test.describe('Order details footer as v2', () => {
  for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    test(`Order details footer as v2 at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/pos/sale-note');
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await page.getByTestId('cart-foot-more').click();
      const sheet = page.getByTestId('order-note-sheet');
      await expect(page.getByTestId('order-note-print')).toBeVisible();
      await expect.poll(async () => Math.abs((await sheet.boundingBox())!.x), { message: 'left edge' }).toBeLessThanOrEqual(1);
      const m = await page.evaluate(() => {
        const box = (element: Element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        };
        const sheet = document.querySelector('[data-testid="order-note-sheet"]')!;
        const part = (id: string) => sheet.querySelector(`[data-testid="${id}"]`)!;
        const title = Array.from(sheet.querySelectorAll('*')).find(
          (child) => child.childElementCount === 0 && child.textContent === 'Order details',
        )!;
        const footer = part('order-note-footer');
        return {
          sheet: box(sheet), title: box(title), footer: box(footer), rule: getComputedStyle(footer).borderTopWidth,
          close: box(part('order-note-close')), print: box(part('order-note-print')),
        };
      });
      const s = m.sheet;
      const left = (b: typeof s) => b.x - s.x;
      const right = (b: typeof s) => s.x + s.width - (b.x + b.width);
      expect(Math.abs(left(m.title) - 16)).toBeLessThanOrEqual(2);
      if (size.width === 1280) {
        expect(Math.abs(m.footer.x - s.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(m.footer.width - s.width)).toBeLessThanOrEqual(1);
        expect(m.rule).toBe('1px');
        expect(Math.abs(m.close.height - 44)).toBeLessThanOrEqual(1);
        expect(Math.abs(m.print.height - 44)).toBeLessThanOrEqual(1);
        expect(Math.abs(right(m.print) - 16)).toBeLessThanOrEqual(2);
        expect(Math.abs(s.y + s.height - (m.print.y + m.print.height) - 16)).toBeLessThanOrEqual(2);
      } else {
        // The phone footer stacks Print and Close full width; no rule is asserted.
        for (const b of [m.close, m.print]) {
          expect(Math.abs(left(b) - 16)).toBeLessThanOrEqual(2);
          expect(Math.abs(right(b) - 16)).toBeLessThanOrEqual(2);
        }
      }
    });
  }
});
