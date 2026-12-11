import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const { route, trigger, panelId, point } of [
  { route: '/ui/dialog', trigger: 'open-basic-dialog', panelId: 'demo-basic-dialog', point: { x: 4, y: 4 } },
  { route: '/ui/dialog', trigger: 'open-left-sheet', panelId: 'demo-left-sheet', point: { x: 1270, y: 360 } },
  { route: '/ui/alert-dialog', trigger: 'open-destructive-alert', panelId: 'demo-destructive-alert', point: { x: 4, y: 4 } },
]) {
  test(`${panelId}: the scrim is hidden from screen readers and Tab skips it`, async ({ page }) => {
    await page.goto(route);
    await page.getByTestId(trigger).click();
    const panel = page.getByTestId(panelId);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-modal', 'true');

    const attributes = await page.evaluate(({ x, y }) => {
      const scrim = document.elementFromPoint(x, y)!;
      scrim.setAttribute('data-e2e-scrim', '1');
      return { tabIndex: scrim.getAttribute('tabindex'), ariaHidden: scrim.getAttribute('aria-hidden') };
    }, point);
    expect(attributes).toEqual({ tabIndex: '-1', ariaHidden: 'true' });

    for (let press = 0; press < 12; press++) {
      await page.keyboard.press('Tab');
      const scrimHasFocus = await page.evaluate(() => {
        const scrim = document.querySelector('[data-e2e-scrim]')!;
        const el = document.activeElement;
        return scrim === el || scrim.contains(el);
      });
      expect(scrimHasFocus).toBe(false);
    }
  });
}
