import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
});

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

test('PE-E1: In Stock draws its edge in the selected fill colour only when on', async ({ page }) => {
  await page.goto('/pos/products-screen');
  const chip = page.getByTestId('filter-chip-inStock');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  const selected = await themeColour(page, '--color-selected');
  await expect(chip).toHaveCSS('border-top-color', selected);
  await expect(chip).toHaveCSS('background-color', selected);

  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  const off = await chip.evaluate((element) => {
    const { borderTopColor, backgroundColor } = getComputedStyle(element);
    return { borderTopColor, backgroundColor };
  });
  expect(off.borderTopColor).not.toBe(off.backgroundColor);
});

test('PE-E2: the open customer chip draws its edge in its fill colour', async ({ page }) => {
  await page.goto('/pos/customer-dropdown');
  const chip = page.getByTestId('customer-dropdown-chip').first();
  await chip.click();
  await expect(page.getByTestId('customer-dropdown-search')).toBeVisible();
  const open = await chip.evaluate((element) => {
    const { borderTopColor, backgroundColor } = getComputedStyle(element);
    return { borderTopColor, backgroundColor };
  });
  expect(open.borderTopColor).toBe(open.backgroundColor);
});
