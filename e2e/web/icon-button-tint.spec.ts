// ICON-BUTTON-TINT-VARIANTS, v2 monorepo 22547bb05 icon-button.
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

function themeColour(page: Page, name: string): Promise<string> {
  return page.evaluate((variable) => {
    const probe = document.createElement('span');
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    return rgb;
  }, name);
}

const transparent = 'rgba(0, 0, 0, 0)';

test.beforeEach(async ({ page }) => {
  await page.goto('/ui/icon-button');
});

test('(T1) tinted buttons have transparent surfaces and theme-coloured glyphs at rest', async ({ page }) => {
  for (const [id, glyph, variable] of [
    ['icon-button-default', 'S', '--color-primary'],
    ['icon-button-destructive', 'X', '--color-bad'],
    ['icon-button-secondary', '+', '--color-muted-foreground'],
  ] as const) {
    const button = page.getByTestId(id);
    await expect(button).toHaveCSS('background-color', transparent);
    await expect(button.getByText(glyph, { exact: true })).toHaveCSS('color', await themeColour(page, variable));
  }
});

test('(T2) hovering the default button shows a partial primary wash', async ({ page }) => {
  const button = page.getByTestId('icon-button-default');
  await expect(button).toBeVisible();
  const primary = await themeColour(page, '--color-primary');
  await button.hover();
  await expect.poll(async () => {
    const background = await button.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
      return getComputedStyle(el).backgroundColor;
    });
    return background !== transparent && background !== primary;
  }).toBe(true);
});
