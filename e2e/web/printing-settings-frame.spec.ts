import { expect, test, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

const ROUTE = '/pos/printing-settings';
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

test.describe('at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('P1: the section list sits beside the Printing card', async ({ page }) => {
    await page.goto(`${ROUTE}?empty=1`);
    await expect(page.getByTestId('printers-empty-state')).toBeVisible();
    await expect(page.getByText('pos', { exact: true })).toHaveCount(0);
    await expect(page.getByText('PrintingSettings', { exact: true })).toHaveCount(0);
    const nav = page.getByTestId('settings-nav');
    const card = page.getByTestId('settings-card');
    await expect(nav.getByTestId('settings-nav-printing')).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByTestId('settings-nav-theme')).not.toHaveAttribute('aria-current');
    await expect(nav.getByTestId('settings-nav-barcode-scanning')).not.toHaveAttribute('aria-current');
    await expect(card.getByRole('heading', { name: 'Printing', exact: true })).toBeVisible();
    await expect(card.getByTestId('printing-add-printer-button')).toBeVisible();

    const navBox = await nav.boundingBox();
    const cardBox = await card.boundingBox();
    expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(cardBox!.x);
    await page.screenshot({
      path: parityShot('docs/v2-parity/screens/tallyui/printing-settings-frame/demo-settings-printing-light.png'),
    });
  });

  test('P2: the fixture printers and templates sit in the card', async ({ page }) => {
    await page.goto(ROUTE);
    const card = page.getByTestId('settings-card');
    await expect(card.getByTestId('printer-row-front-counter')).toBeVisible();
    await expect(card.getByTestId('printer-row-kitchen')).toBeVisible();
    await expect(card.getByTestId('template-row-thermal-80')).toBeVisible();
    await expect(card.getByTestId('printers-empty-state')).toHaveCount(0);
  });

  test('P3: Add printer opens the printer form', async ({ page }) => {
    await page.goto(ROUTE);
    await page.getByTestId('printing-add-printer-button').click();
    await expect(page.getByTestId('printer-form-dialog')).toBeVisible();
  });

  test('P4: Barcode Scanning opens the barcode settings', async ({ page }) => {
    await page.goto(ROUTE);
    await page.getByTestId('settings-nav-barcode-scanning').click();
    await expect(page).toHaveURL(/\/pos\/barcode-scanning-settings/);
    await expect(page.getByTestId('settings-barcode-threshold')).toBeVisible();
  });

  test("P6: the sections are flat, split by rules, rows at the title's edge", async ({ page }) => {
    await page.goto(ROUTE);
    const card = page.getByTestId('settings-card');
    const heading = await card.getByRole('heading', { name: 'Printers', exact: true }).boundingBox();
    for (const id of ['printer-row-front-counter', 'template-row-thermal-80']) {
      const row = await card.getByTestId(id).boundingBox();
      expect(Math.abs(row!.x - heading!.x)).toBeLessThanOrEqual(1);
    }
    const receipt = card.getByTestId('printing-templates-receipt');
    const printers = card.getByTestId('printing-printers');
    expect(await receipt.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await printers.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
  });

  test('P7: the help links sit as close to Add Printer as v2', async ({ page }) => {
    await page.goto(`${ROUTE}?empty=1`);
    const card = page.getByTestId('settings-card');
    const guide = (await card.getByTestId('printers-empty-guide-link').boundingBox())!;
    const add = (await card.getByTestId('printing-add-printer-button').boundingBox())!;
    const trouble = (await card.getByTestId('printing-having-trouble').boundingBox())!;
    // v2 settings-hardware 1280: guide centre to Add top about 34 px, Add bottom to Having trouble? centre about 9 px.
    expect(add.y - (guide.y + guide.height / 2)).toBeGreaterThanOrEqual(26);
    expect(add.y - (guide.y + guide.height / 2)).toBeLessThanOrEqual(40);
    expect(trouble.y + trouble.height / 2 - (add.y + add.height)).toBeGreaterThanOrEqual(4);
    expect(trouble.y + trouble.height / 2 - (add.y + add.height)).toBeLessThanOrEqual(14);
    expect(guide.height).toBeLessThanOrEqual(24);
    expect(trouble.height).toBeLessThanOrEqual(24);
  });
});

test.describe('at 375x667', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('P5: Menu lists the sections and Printing returns to the settings', async ({ page }) => {
    await page.goto(ROUTE);
    const addPrinter = page.getByTestId('printing-add-printer-button');
    const nav = page.getByTestId('settings-nav');
    await expect(addPrinter).toBeVisible();
    await expect(nav).toHaveCount(0);
    await page.getByText('Menu', { exact: true }).click();
    await page.getByTestId('settings-nav-printing').click();
    await expect(addPrinter).toBeVisible();
    await expect(nav).toHaveCount(0);
  });
});

for (const viewport of [{ width: 1280, height: 500 }, { width: 360, height: 640 }]) {
  test.describe(`printer form at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('P6: Save stays in place while the fields scroll to the last row', async ({ page }) => {
      await page.goto(ROUTE);
      await page.getByTestId('printing-add-printer-button').click();
      await expect(page.getByTestId('printer-form-dialog')).toHaveCSS('opacity', '1');
      const save = page.getByTestId('printer-form-save');
      const body = page.getByTestId('printer-form-body');
      await expect(save).toBeVisible();
      const before = (await save.boundingBox())!;
      expect(before.x).toBeGreaterThanOrEqual(-1);
      expect(before.y).toBeGreaterThanOrEqual(-1);
      expect(before.x + before.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(before.y + before.height).toBeLessThanOrEqual(viewport.height + 1);

      await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      const last = body.getByTestId('printer-form-receipt-image');
      await expect(last).toBeInViewport();
      const field = (await last.boundingBox())!;
      const bounds = (await body.boundingBox())!;
      expect(field.y).toBeGreaterThanOrEqual(bounds.y - 1);
      expect(field.y + field.height).toBeLessThanOrEqual(Math.min(bounds.y + bounds.height, viewport.height) + 1);
      const after = (await save.boundingBox())!;
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    });
  });
}

// Tap targets (front desk ruling, 2026-11-16): 44 px less one 0.5 px probe step, as tap-targets.spec.ts.
const MIN_EXTENT = 43.5;

/** The span, every 0.5 px from 40 px above the box to 40 px below it on its centre line, where a touch is the control's. */
function verticalExtent(page: Page, testId: string) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)!;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const box = el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    let count = 0;
    for (let y = box.top - 40; y <= box.bottom + 40; y += 0.5) {
      const hit = document.elementFromPoint(cx, y);
      if (hit && el.contains(hit)) count += 1;
    }
    return count * 0.5;
  }, testId);
}

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test.describe(`under a coarse pointer at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    for (const empty of [true, false]) {
      test(`P8: each help link gives the finger 44 px and Add Printer keeps its 36 px box, ${empty ? 'no printers' : 'with printers'}`, async ({ page }) => {
        await page.goto(empty ? `${ROUTE}?empty=1` : ROUTE);
        const add = page.getByTestId('printing-add-printer-button');
        await expect(add).toBeVisible();
        expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
        const links = ['printing-having-trouble', ...(empty ? ['printers-empty-guide-link'] : [])];
        const measured: Record<string, number> = {};
        for (const id of [...links, 'printing-add-printer-button']) measured[id] = await verticalExtent(page, id);
        console.log(`hit extents at ${viewport.width}x${viewport.height}${empty ? ' empty' : ''}: ${JSON.stringify(measured)}`);
        for (const id of links) {
          expect.soft(measured[id], `${id} vertical extent`).toBeGreaterThanOrEqual(MIN_EXTENT);
        }
        const box = (await add.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(35.5);
        expect(box.height).toBeLessThanOrEqual(36.5);
        expect(measured['printing-add-printer-button']).toBeGreaterThanOrEqual(box.height - 0.5);
      });
    }
  });
}
