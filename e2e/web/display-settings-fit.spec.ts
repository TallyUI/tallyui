import { test, expect, type Page } from '@playwright/test';

// The joined Scale control in Display settings shrinks to its card on a phone (#2578 review: at 360 px it spilled
// past the card and clipped "Spacious") and stays content-sized on a wide screen.
const PHONES = [
  { width: 360, height: 740 },
  { width: 375, height: 667 },
];
const WIDE = { width: 1280, height: 800 };
const SCALE_IDS = ['auto', 'compact', 'regular', 'spacious'] as const;
// Phone tests assert the wrapper's side padding to verify which variant rendered.
const VARIANTS = [
  { name: 'flat', query: '', padding: 0 }, // The flat Scale wrapper has no side padding.
  { name: 'card', query: '?variant=card', padding: 12 }, // The card wrapper's `p-3`.
];
const TOLERANCE = 0.5;

async function open(page: Page, query: string) {
  await page.goto(`/pos/display-settings${query}`);
  await expect(page.getByTestId('settings-scale-spacious')).toBeVisible();
}

async function box(page: Page, locator: ReturnType<Page['locator']>) {
  const measured = await locator.boundingBox();
  expect(measured).not.toBeNull();
  return measured!;
}

for (const { name, query, padding } of VARIANTS) {
  for (const viewport of PHONES) {
    test.describe(`${name} at ${viewport.width}x${viewport.height}`, () => {
      test.use({ viewport });

      test(`${name} Scale control fits its card on a phone`, async ({ page }) => {
        await open(page, query);
        const group = page.getByRole('group', { name: 'Scale' });
        const groupBox = await box(page, group);
        const parent = group.locator('xpath=..');
        const parentBox = await box(page, parent);
        await expect(parent, `${name} Scale box side padding`).toHaveCSS('padding-right', `${padding}px`);
        const groupRight = groupBox.x + groupBox.width;
        expect(groupRight).toBeLessThanOrEqual(parentBox.x + parentBox.width - padding + TOLERANCE);
        for (const id of SCALE_IDS) {
          const itemBox = await box(page, page.getByTestId(`settings-scale-${id}`));
          expect(itemBox.x + itemBox.width, `settings-scale-${id} right edge`).toBeLessThanOrEqual(groupRight + TOLERANCE);
        }
      });
    });
  }

  test.describe(`${name} at ${WIDE.width}x${WIDE.height}`, () => {
    test.use({ viewport: WIDE });

    test(`${name} Scale control stays content-sized on a wide screen`, async ({ page }) => {
      await open(page, query);
      const groupBox = await box(page, page.getByRole('group', { name: 'Scale' }));
      expect(groupBox.width).toBeLessThan(420);
    });
  });
}

test.describe('flat at 1280x800 spacing', () => {
  test.use({ viewport: WIDE });

  test('flat: v2 spacing under the card header, the status line, the theme cards and the Scale control', async ({ page }) => {
    await open(page, '');
    const header = await box(page, page.getByTestId('settings-card').locator('xpath=./*[1]'));
    const title = await box(page, page.getByTestId('display-settings-theme').getByText('Theme', { exact: true }));
    expect(Math.abs(title.y - (header.y + header.height) - 16)).toBeLessThanOrEqual(1);
    const scale = await box(page, page.getByTestId('display-settings-scale'));
    const scaleTitle = await box(page, page.getByTestId('display-settings-scale').getByText('Scale', { exact: true }));
    expect(Math.abs(scaleTitle.y - scale.y - 16)).toBeLessThanOrEqual(1);
    const status = await box(page, page.getByText('Following system theme', { exact: true }));
    const system = await box(page, page.getByTestId('settings-theme-system'));
    const gap = system.y - (status.y + status.height);
    expect(Math.abs(gap - 36), 'status line to theme cards').toBeLessThanOrEqual(1);
    expect(Math.abs(scale.y - (system.y + system.height) - 16), 'theme cards to Scale rule').toBeLessThanOrEqual(1);
    const control = await box(page, page.getByRole('group', { name: 'Scale' }));
    const fonts = await box(page, page.getByTestId('display-settings-fonts'));
    expect(Math.abs(fonts.y - (control.y + control.height) - 20), 'Scale control to Fonts rule').toBeLessThanOrEqual(1);
  });

  test("flat: Fonts and Icons option rows take v2's 8 px padding and the Icons rows pitch 36 px", async ({ page }) => {
    await open(page, '');
    for (const kind of ['fonts', 'icons']) {
      const rows = page.getByTestId(new RegExp(`^settings-${kind}-.+-row$`));
      const count = await rows.count();
      expect(count).toBeGreaterThan(1);
      let prev: { y: number } | undefined;
      for (let i = 0; i < count; i++) {
        const row = rows.nth(i);
        await expect(row).toHaveCSS('padding-top', '8px');
        await expect(row).toHaveCSS('padding-bottom', '8px');
        if (kind === 'icons') {
          const next = await box(page, row);
          if (prev) {
            expect(Math.abs(next.y - prev.y - 36), `Icons row ${i} pitch`).toBeLessThanOrEqual(1);
          }
          prev = next;
        }
      }
    }
  });
});
