import { expect, test, type Locator, type Page } from '@playwright/test';

// #1882: on web an icon with no `color` draws in the theme's text colour (native's order: its context's class, its own
// class, else --color-foreground), not the page's default black, and follows a live light/dark switch.
test.use({ viewport: { width: 1280, height: 640 } });

/** A theme variable as the browser resolves it on the root, in rgb() form. */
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

/** The computed stroke of the first <svg> inside `host`; currentColor comes back resolved. */
const strokeOf = (host: Locator) => host.locator('svg').first().evaluate((svg) => getComputedStyle(svg).stroke);

async function openCustomerEditor(page: Page) {
  await page.goto('/pos/customers');
  await expect(page.locator('[data-testid^="customers-list-row-"]')).toHaveCount(10);
  await page.getByTestId('customers-add').click();
  await expect(page.getByTestId('customers-editor-dialog')).toContainText('Add customer');
  await expect(page.getByTestId('customers-editor-dialog-close')).toBeVisible();
}

test('(E1) in a page loaded dark, the dialog close X is the dark foreground', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openCustomerEditor(page);
  const foreground = await themeColour(page, '--color-foreground');
  expect(foreground).not.toBe('rgb(0, 0, 0)');
  expect(await strokeOf(page.getByTestId('customers-editor-dialog-close'))).toBe(foreground);
});

test('(E1b) switching light to dark without a reload turns the close X to the dark foreground', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openCustomerEditor(page);
  const card = page.getByTestId('customers-editor-dialog');
  const lightCard = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
  const close = page.getByTestId('customers-editor-dialog-close');
  expect(await strokeOf(close)).toBe(await themeColour(page, '--color-foreground'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(lightCard);
  const darkForeground = await themeColour(page, '--color-foreground');
  await expect.poll(() => strokeOf(close)).toBe(darkForeground);
});

test.describe('dark', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
  });

  // PrinterIcon carries its own text-primary-foreground class, so this holds with or without the button's context.
  test("(E2) the receipt's Print button icon keeps its own class over the button's context", async ({ page }) => {
    await page.goto('/pos/receipt-sheet?open=1');
    const print = page.getByTestId('receipt-print-button');
    await expect(print).toBeVisible();
    const buttonText = await themeColour(page, '--color-primary-foreground');
    expect(buttonText).not.toBe(await themeColour(page, '--color-foreground'));
    expect(await strokeOf(print)).toBe(buttonText);
  });

  test("(E2) a category tile's back mark takes its colour from the Icon wrapper's context, not the foreground", async ({ page }) => {
    await page.goto('/pos/category-browse');
    await page.getByTestId('category-tile-pcat_ceramics').click();
    const back = page.getByTestId('category-level-parent-back');
    await expect(back).toBeVisible();
    const muted = await themeColour(page, '--color-muted-foreground');
    expect(muted).not.toBe(await themeColour(page, '--color-foreground'));
    expect(await strokeOf(back)).toBe(muted);
  });
});

test("(E3) in light, an active filter pill's remove X draws in the selected ink, not the foreground", async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  await page.getByTestId('filter-chip-group-brand').click();
  await page.getByTestId('filter-chip-group-brand-acme').click();
  const remove = page.getByTestId('filter-chip-group-brand-remove');
  await expect(remove).toBeVisible();
  const ink = await themeColour(page, '--color-selected-foreground');
  expect(ink).not.toBe(await themeColour(page, '--color-foreground'));
  expect(await strokeOf(remove)).toBe(ink);
  expect(await strokeOf(remove)).not.toBe(await themeColour(page, '--color-primary'));
});

// #1882c: icons that arrive as a slot or a component variable take their colour from a context or their own class.
test.describe('light, slot icons', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
  });

  test("(E4) the active rail item's icon draws in the rail-selected ink and an idle one in the sidebar ink", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/app-shell');
    const active = page.getByTestId('nav-item-pos');
    await expect(active).toHaveAttribute('aria-current', 'page');
    const selected = await themeColour(page, '--color-rail-selected-foreground');
    const sidebar = await themeColour(page, '--color-sidebar-foreground');
    expect(selected).not.toBe(sidebar);
    expect(sidebar).not.toBe(await themeColour(page, '--color-foreground'));
    expect(await strokeOf(active)).toBe(selected);
    expect(await strokeOf(page.getByTestId('nav-item-orders'))).toBe(sidebar);
  });

  test("(E5) a ToneDisc's glyph draws in its tone's colour, ok and bad", async ({ page }) => {
    await page.goto('/ui/badge');
    const discs = page.getByTestId('tone-disc-demo').locator('svg');
    await expect(discs.first()).toBeVisible();
    const foreground = await themeColour(page, '--color-foreground');
    for (const [index, variable] of [[0, '--color-ok'], [2, '--color-bad']] as const) {
      const tone = await themeColour(page, variable);
      expect(tone).not.toBe(foreground);
      expect(await discs.nth(index).evaluate((svg) => getComputedStyle(svg).stroke)).toBe(tone);
    }
  });
});
