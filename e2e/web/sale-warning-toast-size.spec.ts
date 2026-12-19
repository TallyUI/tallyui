import { test, expect, type Page } from '@playwright/test';

// SALE-WARNING-TOAST-SIZE measures v2's Sonner 2.0.8 default card, as for the offline toast
// (docs/v2-parity/screens/v2/offline.jpg). The desktop card is 356 px wide with a 500-weight title,
// a 16 px glyph 14 px in and text 40 px in from the card's outer left edge.

async function measureWarning(page: Page, viewport: { width: number; height: number }) {
  // Raise the warning at 1280 px because the demo's fixed-width cart leaves the catalogue no width on a phone.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/backorder-warning');
  await expect(page.getByTestId('backorder-warning-screen')).toBeVisible();
  const shirt = page.getByTestId('product-tile-Shirt').filter({ visible: true }).first();
  await shirt.click();
  await shirt.click();
  const card = page.getByTestId('sale-warning-toast');
  await expect(card).toBeVisible({ timeout: 10_000 });
  await page.setViewportSize(viewport);
  const box = await card.evaluate(el => {
    const r = el.getBoundingClientRect();
    const svg = el.querySelector('svg')?.getBoundingClientRect();
    return { left: r.left, width: r.width, svg: svg ? { left: svg.left - r.left, width: svg.width } : null };
  });
  const title = await card.getByText(/will be backordered$/).evaluate(el => ({
    left: el.getBoundingClientRect().left,
    weight: getComputedStyle(el).fontWeight,
  }));
  return { ...box, titleInset: title.left - box.left, titleWeight: title.weight };
}

test('(W1) desktop: the backorder warning has a 356 px card, medium title, 16 px glyph, text 40 px in', async ({ page }) => {
  const m = await measureWarning(page, { width: 1280, height: 800 });
  expect(Math.abs(m.width - 356)).toBeLessThanOrEqual(1);
  expect(m.titleWeight).toBe('500');
  expect(Math.abs(m.titleInset - 40)).toBeLessThanOrEqual(1);
  expect(m.svg).not.toBeNull();
  expect(Math.abs((m.svg?.width ?? 0) - 16)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((m.svg?.left ?? 0) - 14)).toBeLessThanOrEqual(1);
});

test('(W2) phone: the backorder warning spans the viewport less 16 px a side, medium title, text 40 px in', async ({ page }) => {
  const m = await measureWarning(page, { width: 360, height: 740 });
  expect(Math.abs(m.width - 328)).toBeLessThanOrEqual(1);
  expect(m.titleWeight).toBe('500');
  expect(Math.abs(m.titleInset - 40)).toBeLessThanOrEqual(1);
});
