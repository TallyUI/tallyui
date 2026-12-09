import { test, expect, type Locator } from '@playwright/test';

// Desktop Chrome's default size, and the phone size app-shell.spec.ts uses.
const SIZES = [{ width: 1280, height: 720 }, { width: 360, height: 640 }];

/** How far the box's centre is from the viewport centre, on the worse axis. */
async function offCentre(panel: Locator, size: { width: number; height: number }): Promise<number> {
  const box = (await panel.boundingBox())!;
  return Math.max(Math.abs(box.x + box.width / 2 - size.width / 2), Math.abs(box.y + box.height / 2 - size.height / 2));
}

async function expectCentred(panel: Locator, size: { width: number; height: number }) {
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - size.width / 2), 'horizontal centre').toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height / 2 - size.height / 2), 'vertical centre').toBeLessThanOrEqual(1);
  if (size.width === 360) {
    // v2's p-2 wrapper keeps an 8 px inset on a phone.
    expect(box.x, 'left inset').toBeGreaterThanOrEqual(7);
    expect(box.x + box.width, 'right inset').toBeLessThanOrEqual(353);
  }
}

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;

  test.describe(`centred dialogs at ${at}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      // Reduced motion, so the scale does not move the box while it is measured.
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    test('E1: the basic dialog is centred in the viewport', async ({ page }, testInfo) => {
      await page.goto('/ui/dialog');
      await page.getByTestId('open-basic-dialog').click();
      const panel = page.getByTestId('demo-basic-dialog');
      await expectCentred(panel, size);
      await page.screenshot({ path: testInfo.outputPath(`basic-dialog-${at}.png`) });
    });

    test('E2: the destructive alert is centred in the viewport', async ({ page }, testInfo) => {
      await page.goto('/ui/alert-dialog');
      await page.getByTestId('open-destructive-alert').click();
      const panel = page.getByTestId('demo-destructive-alert');
      await expectCentred(panel, size);
      await page.screenshot({ path: testInfo.outputPath(`destructive-alert-${at}.png`) });
    });

    test('E3: clicking the scrim closes the basic dialog', async ({ page }) => {
      await page.goto('/ui/dialog');
      await page.getByTestId('open-basic-dialog').click();
      const panel = page.getByTestId('demo-basic-dialog');
      await expect(panel).toBeVisible();
      await page.mouse.click(4, 4);
      await expect(panel).toBeHidden();
    });
  });
}

test.describe('centred dialog with motion at 1280x720', () => {
  test('E4: the scale animation ends centred', async ({ page }) => {
    const size = { width: 1280, height: 720 };
    await page.setViewportSize(size);
    await page.goto('/ui/dialog');
    await page.getByTestId('open-basic-dialog').click();
    const panel = page.getByTestId('demo-basic-dialog');
    await expect(panel).toBeVisible();
    await expect.poll(() => offCentre(panel, size), { message: 'centre after the animation' }).toBeLessThanOrEqual(1);
  });
});
