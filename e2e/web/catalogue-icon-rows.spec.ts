import { test, expect } from '@playwright/test';

test.describe('Catalogue icon rows', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the price-check notice shows a 16px lock before the title', async ({ page }) => {
    await page.goto('/pos/catalogue-rows');
    const notice = page.getByTestId('catalogue-rows-locked-notice');
    const title = notice.getByTestId('catalogue-rows-locked-notice-title');
    await expect(notice).toBeVisible();
    await expect(title).toHaveText('Price check only until the register is open.');
    const lock = await notice.locator('svg').boundingBox();
    expect(lock).toMatchObject({ width: 16, height: 16 });
    expect(lock!.x + lock!.width).toBeLessThan((await title.boundingBox())!.x);
    const box = await notice.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(36);
    expect(box!.height).toBeLessThanOrEqual(48);
    await expect(
      notice.locator(
        'svg path[d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"]',
      ),
    ).toHaveCount(1);
  });

  test('the search row ends with scan, view toggle and product settings icons', async ({ page }) => {
    await page.goto('/pos/catalogue-search-row');
    const row = page.getByTestId('catalogue-search-row');
    const scan = row.getByTestId('camera-scan-button');
    const toggle = row.getByTestId('view-toggle-table');
    const settings = row.getByTestId('demo-product-settings');
    await expect(row.getByRole('button', { name: 'Product settings' })).toBeVisible();
    for (const button of [scan, toggle, settings]) {
      await expect(button).toBeVisible();
      expect(await button.locator('svg').boundingBox()).toMatchObject({ width: 20, height: 20 });
    }
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox!.x).toBeGreaterThan((await scan.boundingBox())!.x);
    expect((await settings.boundingBox())!.x).toBeGreaterThan(toggleBox!.x);
    await expect(settings).toHaveCSS('border-top-width', '0px');
    await expect(row.getByText('Settings', { exact: true })).toBeHidden();
  });

  test('the open scan button keeps no fill and inks its glyph primary', async ({ page }) => {
    await page.goto('/pos/catalogue-search-row');
    const scan = page.getByTestId('catalogue-search-row').getByTestId('camera-scan-button');
    const glyph = scan.locator('svg');
    const closedColour = await glyph.evaluate((svg) => getComputedStyle(svg).color);
    await scan.click();
    await expect(scan).toHaveAttribute('aria-expanded', 'true');
    // Read the settled fill: the pointer off the button and its colour transition finished.
    await page.mouse.move(5, 700);
    await scan.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
    await expect(scan).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(glyph).toHaveClass(/\btext-primary\b/);
    await expect(glyph).not.toHaveCSS('color', closedColour);
  });
});

test.describe('Catalogue search row under a coarse pointer', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('scan, view toggle and product settings give the finger a 44 px target', async ({ page }) => {
    await page.goto('/pos/catalogue-search-row');
    const settings = page.getByTestId('catalogue-search-row').getByTestId('demo-product-settings');
    await expect(settings).toBeVisible();
    await expect(settings.locator('[data-testid="min-target-band"]')).toHaveCount(1);

    for (const id of ['camera-scan-button', 'view-toggle-table', 'demo-product-settings']) {
      const { vertical, horizontal } = await page.evaluate((testId) => {
        const row = document.querySelector('[data-testid="catalogue-search-row"]')!;
        const el = row.querySelector(`[data-testid="${testId}"]`)!;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const box = el.getBoundingClientRect();
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        const hits = (point: (t: number) => [number, number], from: number, to: number) => {
          let count = 0;
          for (let t = from - 40; t <= to + 40; t += 0.5) {
            const [x, y] = point(t);
            const hit = document.elementFromPoint(x, y);
            if (hit && el.contains(hit)) count += 1;
          }
          return count * 0.5;
        };
        return {
          vertical: hits((y) => [cx, y], box.top, box.bottom),
          horizontal: testId === 'demo-product-settings' ? hits((x) => [x, cy], box.left, box.right) : undefined,
        };
      }, id);
      expect(vertical, id).toBeGreaterThanOrEqual(43.5);
      if (id === 'demo-product-settings') expect(horizontal, id).toBeGreaterThanOrEqual(43.5);
    }
  });
});
