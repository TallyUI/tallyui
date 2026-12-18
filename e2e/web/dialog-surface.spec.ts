import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 720 } });

for (const [route, name] of [
  ['/ui/dialog', 'basic-dialog'],
  ['/ui/dialog', 'side-sheet'],
  ['/ui/dialog', 'left-sheet'],
  ['/ui/alert-dialog', 'destructive-alert'],
] as const) {
  test(`light: ${name} uses the card surface`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto(route);
    await page.getByTestId(`open-${name}`).click();
    const panel = page.getByTestId(`demo-${name}`);
    await expect(panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  });
}

for (const name of ['basic-dialog', 'side-sheet']) {
  test(`dark: ${name} uses the card surface`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/ui/dialog');
    await page.getByTestId(`open-${name}`).click();
    const panel = page.getByTestId(`demo-${name}`);
    await expect(panel).toHaveCSS('background-color', 'rgb(22, 27, 34)');
  });
}
