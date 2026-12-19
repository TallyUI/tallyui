import { test, expect } from '@playwright/test';
import { pinReportsClock } from './reports-clock';

// v2 parity (reports/cards/index.tsx:37-95): the Sales cards measure their section and lay out 3 columns
// from 1000 px, 2 from 600 px, else 1; the hero total and companions are tabular (v2 hero/index.tsx:180, :198).
const CARD_ID = '^card-(orders|payments|where-sold|products|categories|brands|cashiers|taxes|refunds)$';

for (const [width, height] of [[1280, 800], [1000, 800], [360, 740]] as const) {
  test(`${width}x${height}: the Sales cards follow v2's column thresholds`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await pinReportsClock(page);
    await page.goto('/pos/reports/sales');
    const section = page.getByTestId('sales-cards');
    await expect(section).toBeVisible();
    await expect(page.getByTestId('card-payments')).toBeVisible();

    let W = 0;
    let expected = 0;
    let cards: { id: string | null; top: number }[] = [];
    // Retry the read: the section's onLayout relayout (3 to 2 columns at 1000x800) lands after first paint.
    await expect(async () => {
      const box = await section.boundingBox();
      expect(box).not.toBeNull();
      W = box?.width ?? 0;
      expected = W >= 1000 ? 3 : W >= 600 ? 2 : 1;
      // Cards in document order with their page tops.
      cards = await section.evaluate((el, pattern) => {
        const id = new RegExp(pattern);
        return Array.from(el.querySelectorAll('[data-testid^="card-"]'))
          .filter((card) => id.test(card.getAttribute('data-testid') ?? ''))
          .map((card) => ({ id: card.getAttribute('data-testid'), top: card.getBoundingClientRect().top }));
      }, CARD_ID);
      expect(cards.length).toBeGreaterThan(expected);
      if (expected === 1) expect(cards.slice(0, 2).map((card) => card.id)).toEqual(['card-orders', 'card-payments']);
      const first = cards.slice(0, expected);
      for (const card of first) expect(Math.abs(card.top - first[0].top), card.id ?? '').toBeLessThanOrEqual(1);
      expect(cards[expected].top).toBeGreaterThan(first[0].top + 1);
    }).toPass({ timeout: 5_000 });

    await testInfo.attach(`reports-cols-${width}.json`, {
      body: JSON.stringify({ viewport: [width, height], width: W, columns: expected, cards }, null, 2), contentType: 'application/json',
    });
    // The page scrolls inside the app, so bring the cards into the shot.
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`reports-cols-${width}.png`), fullPage: true });

    if (width === 1280) {
      expect(expected).toBe(3);
      for (const id of ['hero-total', 'hero-orders']) {
        const numeric = await page.getByTestId(id).evaluate((el) => getComputedStyle(el).fontVariantNumeric);
        expect(numeric, id).toContain('tabular-nums');
      }
    }
    if (width === 360) expect(expected).toBe(1);
  });
}
