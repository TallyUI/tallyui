import { test, expect, type Page } from '@playwright/test';

// RecountSheet (PLAN unit 32, ADR-093) on the demo's in-memory store closure (apps/demo/app/pos/register/recount.tsx).
const TENDERS = ['cash', 'card', 'stripe'] as const;

async function openSheet(page: Page) {
  await page.getByTestId('open-recount').click();
  await expect(page.getByTestId('recount-sheet')).toBeVisible();
}

async function fillAll(page: Page) {
  await page.getByTestId('recount-tender-cash').fill('195');
  await page.getByTestId('recount-tender-card').fill('45');
  await page.getByTestId('recount-tender-stripe').fill('12');
  await page.getByTestId('recount-reason').fill('Miscount');
}

test.describe('RecountSheet', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/register/recount');
    await expect(page.getByTestId('recount-sheet-screen')).toBeVisible();
  });

  test('E1: every tender starts empty, and a full recount is recorded', async ({ page }) => {
    await openSheet(page);
    for (const tender of TENDERS) await expect(page.getByTestId(`recount-tender-${tender}`)).toHaveValue('');
    await expect(page.getByTestId('recount-save')).toBeDisabled();
    await fillAll(page);
    await expect(page.getByTestId('recount-save')).toBeEnabled();
    await page.getByTestId('recount-save').click();
    await expect(page.getByTestId('recount-sheet')).toHaveCount(0);
    await expect(page.getByTestId('last-recount')).toHaveText('{"cash":19500,"card":4500,"stripe":1200}');
  });

  test('E2: a cashier needs a manager, a wrong password is refused, and the right one records', async ({ page }) => {
    await page.getByTestId('demo-cashier').click();
    await page.getByTestId('demo-cashier').click();
    await expect(page.getByTestId('demo-cashier')).toHaveText('Cashier');
    await openSheet(page);
    await expect(page.getByTestId('recount-approval-heading')).toHaveText('Manager approval');
    await fillAll(page);
    await expect(page.getByTestId('recount-save')).toBeDisabled();
    await page.getByTestId('recount-username').fill('mo');
    await page.getByTestId('recount-password').fill('wrong');
    await page.getByTestId('recount-save').click();
    await expect(page.getByTestId('recount-error')).toHaveText('That username or password is not right.');
    await expect(page.getByTestId('recount-sheet')).toBeVisible();
    await page.getByTestId('recount-password').fill('ok');
    await page.getByTestId('recount-save').click();
    await expect(page.getByTestId('recount-sheet')).toHaveCount(0);
    await expect(page.getByTestId('last-recount')).toHaveText('{"cash":19500,"card":4500,"stripe":1200}');
  });

  test('E3: at 360x640 with the notes open, Record count can be scrolled into view', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await expect(page.getByTestId('demo-cashier')).toHaveText('No cashier');
    await openSheet(page);
    await page.getByTestId('recount-denominations').click();
    await expect(page.getByTestId('recount-denomination-tiles')).toBeVisible();
    await page.getByTestId('recount-scroll').hover();
    await page.mouse.wheel(0, 2000);
    const save = page.getByTestId('recount-save');
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeVisible();
    await expect(save).toBeInViewport({ ratio: 1 });
    // Not clipped by the dialog or covered by anything painted on top: its centre resolves back to it.
    const covered = await save.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      return hit === el || (hit !== null && el.contains(hit)) ? null : (hit?.outerHTML.slice(0, 200) ?? 'off-screen');
    });
    expect(covered).toBeNull();
    const sheet = await page.getByTestId('recount-sheet').boundingBox();
    expect(sheet!.y).toBeGreaterThanOrEqual(0);
    expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(640);
  });

  test('E4: a recount opened from the closure panel is recorded and shows in the panel', async ({ page }) => {
    await page.getByTestId('open-closure-panel').click();
    await expect(page.getByTestId('closure-panel')).toBeVisible();
    await expect(page.getByTestId('closure-panel-title')).toHaveText('Closure #1');
    await expect(page.getByTestId('closure-panel-correction-1')).toBeVisible();
    await expect(page.getByTestId('closure-panel-correction-2')).toHaveCount(0);
    await page.getByTestId('closure-panel-recount').click();
    await expect(page.getByTestId('recount-sheet')).toBeVisible();
    await expect(page.getByTestId('closure-panel')).toHaveCount(0);
    await fillAll(page);
    await page.getByTestId('recount-save').click();
    await expect(page.getByTestId('recount-sheet')).toHaveCount(0);
    await expect(page.getByTestId('closure-panel')).toBeVisible();
    await expect(page.getByTestId('closure-panel-correction-2')).toBeVisible();
    await expect(page.getByTestId('closure-panel-settled')).toContainText('after 1 recount');
    await expect(page.getByTestId('last-recount')).toHaveText('{"cash":19500,"card":4500,"stripe":1200}');
  });

  test('E5: offline, the panel\'s Recount… is disabled and says Connect to recount', async ({ page }) => {
    await page.getByTestId('demo-online').click();
    await expect(page.getByTestId('demo-online')).toHaveText('Offline');
    await page.getByTestId('open-closure-panel').click();
    await expect(page.getByTestId('closure-panel-recount')).toBeDisabled();
    await expect(page.getByTestId('closure-panel-recount-offline')).toHaveText('Connect to recount');
  });

  test('E6: cancelling a sheet opened from the panel brings the panel back unchanged', async ({ page }) => {
    await page.getByTestId('open-closure-panel').click();
    await page.getByTestId('closure-panel-recount').click();
    await expect(page.getByTestId('recount-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('recount-sheet')).toHaveCount(0);
    await expect(page.getByTestId('closure-panel')).toBeVisible();
    await expect(page.getByTestId('closure-panel-correction-2')).toHaveCount(0);
  });

  test('E7: a sheet opened from open-recount does not bring up the panel on close', async ({ page }) => {
    await openSheet(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('recount-sheet')).toHaveCount(0);
    await expect(page.getByTestId('closure-panel')).toHaveCount(0);
  });
});
