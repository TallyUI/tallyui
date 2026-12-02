import { test, expect } from '@playwright/test';

// POSLayout's leaving half of v2's column crossfade (pos-columns.tsx:124, FadeOut.duration(CROSSFADE)): when checkout
// opens, the products column stays mounted and inert above the checkout column, fading out over 200 ms, then unmounts.
// The page runs on Playwright's clock, paused before the press and stepped one 16 ms frame at a time (as
// category-browse.spec.ts films the deal), so the mid-fade frame is the same at any real frame rate: RN-web's Animated
// steps on requestAnimationFrame and Date.now, both of which the clock drives.
test('the products column fades out as the checkout column fades in', async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/split-sale');

  await page.getByTestId('product-tile-Shirt').click();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.getByTestId('cart-checkout').click();

  const leave = page.getByTestId('pos-column-leave');
  const fade = page.getByTestId('pos-column-fade');
  await expect(leave).toBeAttached();
  await expect(leave.getByTestId('product-tile-Shirt')).toBeAttached();
  await expect(fade.getByTestId('pos-checkout-column')).toBeAttached();
  await expect(leave).toHaveCSS('opacity', '1');

  // Six frames in, about halfway: both columns part-way through the crossfade.
  for (let frame = 0; frame < 6; frame += 1) await page.clock.runFor(16);
  await expect(leave).toBeAttached();
  const leaveOpacity = Number(await leave.evaluate((el) => getComputedStyle(el).opacity));
  const fadeOpacity = Number(await fade.evaluate((el) => getComputedStyle(el).opacity));
  expect(leaveOpacity, 'the products column is fading out').toBeGreaterThan(0);
  expect(leaveOpacity).toBeLessThan(1);
  expect(fadeOpacity, 'the checkout column is fading in').toBeGreaterThan(0);
  expect(fadeOpacity).toBeLessThan(1);
  await page.screenshot({ path: 'test-results/column-leave-fade-mid.png' });

  for (let frame = 0; frame < 12; frame += 1) await page.clock.runFor(16);
  await page.clock.resume();
  await expect(leave).not.toBeAttached();
  await expect(page.getByTestId('product-tile-Shirt')).not.toBeAttached();
  await expect(fade).toHaveCSS('opacity', '1');
  await page.screenshot({ path: 'test-results/column-leave-fade-end.png' });
});
