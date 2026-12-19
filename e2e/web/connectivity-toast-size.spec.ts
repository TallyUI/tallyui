import { test, expect, type Page } from '@playwright/test';

// OFFLINE-TOAST-SIZE: the targets are v2's Sonner 2.0.8 default card (docs/v2-parity/screens/v2/offline.jpg):
// 356 px wide on a desktop (viewport less 16 px each side under 600 px), a 500-weight title, and a 16 px glyph
// 14 px in with the text 40 px in from the card's outer left edge.

async function measureOffline(page: Page) {
  await page.goto('/pos/connectivity-toast');
  await page.getByTestId('go-offline').click();
  const card = page.getByTestId('connectivity-toast');
  await expect(card).toBeVisible({ timeout: 10_000 });
  const box = await card.evaluate(el => {
    const r = el.getBoundingClientRect();
    const svg = el.querySelector('svg')?.getBoundingClientRect();
    return { left: r.left, width: r.width, svg: svg ? { left: svg.left - r.left, width: svg.width } : null };
  });
  const title = await card.getByText('Device went offline', { exact: true }).evaluate(el => ({
    left: el.getBoundingClientRect().left,
    weight: getComputedStyle(el).fontWeight,
  }));
  const descriptionLeft = await card.getByText(/^Nothing to do/).evaluate(el => el.getBoundingClientRect().left);
  return { ...box, titleInset: title.left - box.left, titleWeight: title.weight, descriptionInset: descriptionLeft - box.left };
}

test('(S1) desktop: the offline toast is a 356 px card, medium title, 16 px glyph, text 40 px in', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const m = await measureOffline(page);
  expect(Math.abs(m.width - 356)).toBeLessThanOrEqual(1);
  expect(m.titleWeight).toBe('500');
  expect(Math.abs(m.titleInset - 40)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.descriptionInset - 40)).toBeLessThanOrEqual(1);
  expect(m.svg).not.toBeNull();
  expect(Math.abs((m.svg?.width ?? 0) - 16)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((m.svg?.left ?? 0) - 14)).toBeLessThanOrEqual(1);
});

test('(S2) phone: the offline toast spans the viewport less 16 px a side, medium title, text 40 px in', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const m = await measureOffline(page);
  expect(Math.abs(m.width - 328)).toBeLessThanOrEqual(1);
  expect(m.titleWeight).toBe('500');
  expect(Math.abs(m.titleInset - 40)).toBeLessThanOrEqual(1);
});
