import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DIR = 'docs/v2-parity/screens/tallyui/add-discount';
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/add-discount');
  await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function openCoupon(page: Page) {
  await page.getByTestId('open-add-discount').click();
  await expect(page.getByTestId('add-discount-dialog')).toBeVisible();
  await page.getByTestId('add-discount-kind-coupon').click();
  await page.getByTestId('add-coupon-combobox').click();
}

test('(c1) a listed coupon applies and closes the dialog', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-option-SUMMER10').click();
  await page.getByTestId('add-coupon-submit').click();
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});

async function refuseNope(page: Page) {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('NOPE');
  // The open list covers Apply; Escape closes only the list and keeps the typed code.
  await page.keyboard.press('Escape');
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(page.getByTestId('add-coupon-combobox')).toHaveText('NOPE');
  await page.getByTestId('add-coupon-submit').click();
  await expect(dialog.getByRole('alert')).toHaveText('Coupon "NOPE" does not exist!');
  return dialog;
}

test('(c2) an unknown typed code is refused inline and the dialog stays open', async ({ page }) => {
  const dialog = await refuseNope(page);
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('add-discount-applied')).toHaveText('No discount applied');
});

test('(shots) the refused coupon, light and dark', async ({ page }) => {
  mkdirSync(DIR, { recursive: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/add-discount');
    await refuseNope(page);
    // The dialog fade is not a Web Animation, so there is nothing to wait on.
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${DIR}/tallyui-coupon-refused-${colorScheme}.jpg`, type: 'jpeg', quality: 70 });
  }
});

test('(c3) Quick discount applies a percentage', async ({ page }) => {
  await page.getByTestId('open-add-discount').click();
  // The dialog opens at Amount (v2 add-discount.tsx:44), so switch to Percent first.
  await page.getByTestId('discount-percent-switch').getByRole('button', { name: 'Percent' }).click();
  await page.getByTestId('discount-amount-input').fill('10');
  await page.getByTestId('add-discount-submit').click();
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Quick discount 10%');
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
});

test('(c4) a listed code typed in lower case applies with its listed spelling', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('summer10');
  // The open list covers Apply; Escape closes only the list and keeps the typed code.
  await page.keyboard.press('Escape');
  await page.getByTestId('add-coupon-submit').click();
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});

// Computed styles of the Quick discount / Coupon segmented control (WCPOS v2 SegmentedControl, #1876 point 2).
async function segments(page: Page) {
  await page.getByTestId('open-add-discount').click();
  await expect(page.getByTestId('add-discount-dialog')).toBeVisible();
  // Keep the pointer off the segments so no hover fill hides the selected fill.
  await page.mouse.move(0, 0);
  const quick = page.getByTestId('add-discount-kind-quick');
  await expect(quick).toHaveAttribute('aria-pressed', 'true');
  return page.evaluate(() => {
    const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    const quickNode = byId('add-discount-kind-quick');
    const couponNode = byId('add-discount-kind-coupon');
    const dialog = getComputedStyle(byId('add-discount-dialog'));
    const dialogNode = byId('add-discount-dialog');
    return {
      fill: getComputedStyle(quickNode).backgroundColor,
      quickWidth: quickNode.getBoundingClientRect().width,
      couponWidth: couponNode.getBoundingClientRect().width,
      groupWidth: quickNode.parentElement!.getBoundingClientRect().width,
      // Inside the group's 1px border, the width the segments share.
      groupInnerWidth: quickNode.parentElement!.clientWidth,
      contentWidth: dialogNode.clientWidth - parseFloat(dialog.paddingLeft) - parseFloat(dialog.paddingRight),
    };
  });
}

test('(E1) the segments fill the dialog in equal halves with v2\'s selected fill (light)', async ({ page }) => {
  const s = await segments(page);
  expect(s.fill).toBe('rgb(217, 234, 255)');
  expect(Math.abs(s.quickWidth - s.couponWidth)).toBeLessThanOrEqual(1);
  expect(s.groupWidth).toBeGreaterThanOrEqual(0.9 * s.contentWidth);
  // The group was already full width before the segments were; the segments must fill it.
  expect(Math.abs(s.quickWidth + s.couponWidth - s.groupInnerWidth)).toBeLessThanOrEqual(2);
});

test('(E2) the selected segment takes the dark selected fill on a page loaded dark', async ({ page }) => {
  // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/pos/add-discount');
  expect((await segments(page)).fill).toBe('rgb(10, 49, 73)');
});

test('(E3) the selected segment keeps its fill under the mouse (light)', async ({ page }) => {
  await segments(page);
  const quick = page.getByTestId('add-discount-kind-quick');
  await quick.hover();
  // web:transition-colors runs 150ms, and a retrying toHaveCSS could read the fill before a hover
  // colour lands, so wait out the transition and read once.
  await page.waitForTimeout(400);
  expect(await quick.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(217, 234, 255)');
});

test('(E4) the focused segment draws its ring inset, inside the clipped group (light)', async ({ page }) => {
  await segments(page);
  const quick = page.getByTestId('add-discount-kind-quick');
  // Keyboard focus, so :focus-visible applies: Shift+Tab back from Coupon onto the selected segment.
  await page.getByTestId('add-discount-kind-coupon').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(quick).toBeFocused();
  // Same read-once pattern as E3: let any transition settle, then read the computed ring.
  await page.waitForTimeout(400);
  expect(await quick.evaluate((node) => getComputedStyle(node).boxShadow)).toContain('inset');
});
