import { copyFileSync, mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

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

test('(R1) the open coupon list follows its picker across a 1280 to 390 resize', async ({ page }) => {
  await openCoupon(page);
  const trigger = page.getByTestId('add-coupon-combobox');
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  const topGapError = async () => {
    const t = (await trigger.boundingBox())!;
    const c = (await list.boundingBox())!;
    return Math.abs(c.y - (t.y + t.height + 4));
  };
  await expect.poll(topGapError).toBeLessThanOrEqual(1);
  const before = (await trigger.boundingBox())!;

  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => Math.abs((await trigger.boundingBox())!.x - before.x)).toBeGreaterThan(50);
  await expect.poll(topGapError).toBeLessThanOrEqual(1);
  await expect.poll(async () => Math.abs((await list.boundingBox())!.x - (await trigger.boundingBox())!.x))
    .toBeLessThanOrEqual(1);
});

test('(c1) a listed coupon applies and closes the dialog', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-option-SUMMER10').click();
  await page.getByTestId('add-coupon-submit').click();
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});

// A neutral spot inside the dialog that the open list never covers: the dialog's title.
const pressTitle = (page: Page) => page.getByTestId('add-discount-dialog').getByText('Add Discount', { exact: true }).click();

async function refuseNope(page: Page) {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('NOPE');
  // The open list covers Apply; a press outside it (v2's non-modal popover) closes only the list and keeps the typed code.
  await pressTitle(page);
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(page.getByRole('listbox')).toHaveCount(0);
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
  for (const colorScheme of ['light', 'dark'] as const) {
    // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/add-discount');
    await refuseNope(page);
    // The dialog fade is not a Web Animation, so there is nothing to wait on.
    await page.waitForTimeout(400);
    await page.screenshot({ path: parityShot(`${DIR}/tallyui-coupon-refused-${colorScheme}.jpg`), type: 'jpeg', quality: 70 });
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
  // Enter in the search applies the typed code (#1836).
  await page.getByTestId('add-coupon-search-input').fill('summer10');
  await page.getByTestId('add-coupon-search-input').press('Enter');
  await expect(page.getByTestId('add-discount-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-applied')).toHaveText('Coupon SUMMER10');
});

test('(E-C5) Enter on an unknown code shows the refusal, closes the list and focuses the picker', async ({ page }) => {
  await openCoupon(page);
  await page.getByTestId('add-coupon-search-input').fill('NOPE');
  await page.getByTestId('add-coupon-search-input').press('Enter');
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(dialog.getByRole('alert')).toHaveText('Coupon "NOPE" does not exist!');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe('add-coupon-combobox');
});

test('(E-C6) a press inside the dialog but outside the list closes only the list', async ({ page }) => {
  await openCoupon(page);
  await expect(page.getByRole('listbox')).toBeVisible();
  await pressTitle(page);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.getByTestId('add-discount-dialog')).toBeVisible();
});

// Sub-pixel layout can put a 1 px difference at 1.0000153 px (#2634); 0.01 px of float noise is allowed on top.
const HALVES_TOLERANCE = 1.01;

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
  expect(Math.abs(s.quickWidth - s.couponWidth)).toBeLessThanOrEqual(HALVES_TOLERANCE);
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

// v2's Add Discount sheet on its Coupon tab (docs/v2-parity/screens/v2/coupon.jpg), R8.
async function couponTab(page: Page) {
  await page.getByTestId('open-add-discount').click();
  await expect(page.getByTestId('add-discount-dialog')).toBeVisible();
  await page.getByTestId('add-discount-kind-coupon').click();
  await expect(page.getByTestId('add-coupon-combobox')).toBeVisible();
  await page.mouse.move(0, 0);
}

test('(E5) the Coupon key column is 128 px and the picker starts after it and the row gap', async ({ page }) => {
  await couponTab(page);
  const { label, picker, fontWeight, fontSize, color } = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="add-discount-dialog"]')!;
    const segment = dialog.querySelector('[data-testid="add-discount-kind-coupon"]')!;
    // The row's key: the leaf whose text is "Coupon", outside the segmented control.
    const key = [...dialog.querySelectorAll('*')].find((node) => node.childElementCount === 0
      && node.textContent === 'Coupon' && !segment.contains(node))!;
    const box = (node: Element) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
    const { fontWeight, fontSize, color } = getComputedStyle(key);
    return { label: box(key), picker: box(dialog.querySelector('[data-testid="add-coupon-combobox"]')!), fontWeight, fontSize, color };
  });
  expect(Math.abs(label.width - 128)).toBeLessThanOrEqual(1);
  // The row is gap-3: 12 px between the key column and the picker.
  expect(Math.abs(picker.left - (label.right + 12))).toBeLessThanOrEqual(1);
  expect(fontWeight).toBe('400');
  expect(parseFloat(fontSize)).toBeCloseTo(13, 1);
  const title = page.getByTestId('add-discount-dialog').getByText('Add Discount', { exact: true });
  expect(color).not.toBe(await title.evaluate(el => getComputedStyle(el).color));
});

test('(E6) the coupon trigger ends with a chevron', async ({ page }) => {
  await couponTab(page);
  const trigger = page.getByTestId('add-coupon-combobox');
  const chevron = trigger.getByTestId('add-coupon-chevron');
  await expect(chevron).toBeVisible();
  const triggerBox = (await trigger.boundingBox())!;
  // v2's FieldBox h-ctl is 44 px.
  expect(Math.abs(triggerBox.height - 44)).toBeLessThanOrEqual(1);
  const chevronBox = (await chevron.boundingBox())!;
  expect(triggerBox.x + triggerBox.width - (chevronBox.x + chevronBox.width)).toBeLessThanOrEqual(16);
  expect(chevronBox.x + chevronBox.width).toBeLessThanOrEqual(triggerBox.x + triggerBox.width);
});

test('(E7) the footer sits at the bottom of the sheet under a rule, on both tabs', async ({ page }) => {
  const footer = (submit: string) => page.evaluate((id) => {
    const node = document.querySelector(`[data-testid="${id}"]`)!.parentElement!;
    const panel = document.querySelector('[data-testid="add-discount-dialog"]')!.getBoundingClientRect();
    return { gap: panel.bottom - node.getBoundingClientRect().bottom, rule: getComputedStyle(node).borderTopWidth };
  }, submit);
  await page.getByTestId('open-add-discount').click();
  await expect(page.getByTestId('add-discount-submit')).toBeVisible();
  for (const submit of ['add-discount-submit', 'add-coupon-submit']) {
    if (submit === 'add-coupon-submit') await page.getByTestId('add-discount-kind-coupon').click();
    await expect(page.getByTestId(submit)).toBeVisible();
    const { gap, rule } = await footer(submit);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(24);
    expect(rule).toBe('1px');
  }
});

test('(E8) the Coupon tab shows v2\'s New coupon (+) button', async ({ page }) => {
  await couponTab(page);
  await expect(page.getByTestId('add-coupon-new')).toBeVisible();
});

test('(E9) the sheet is white in light mode', async ({ page }) => {
  await couponTab(page);
  await expect(page.getByTestId('add-discount-dialog')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('(E10) the segments align with the title and leave 24 px above the Coupon row', async ({ page }) => {
  await couponTab(page);
  const { offset, gap } = await page.getByTestId('add-discount-dialog').evaluate(dialog => {
    const segment = dialog.querySelector('[data-testid="add-discount-kind-coupon"]')!;
    const group = segment.parentElement!.getBoundingClientRect();
    const leaves = [...dialog.querySelectorAll('*')].filter(node => node.childElementCount === 0);
    const title = leaves.find(node => node.textContent === 'Add Discount' && !node.closest('[data-testid="add-discount-submit"]'))!;
    const row = dialog.querySelector('[data-testid="discount-row-coupon"]')!;
    return { offset: group.left - title.getBoundingClientRect().left, gap: row.getBoundingClientRect().top - group.bottom };
  });
  expect(Math.abs(offset)).toBeLessThanOrEqual(1);
  expect(Math.abs(gap - 24)).toBeLessThanOrEqual(1);
});

test('(E11) both footer rules span the sheet', async ({ page }) => {
  await page.getByTestId('open-add-discount').click();
  const width = await page.getByTestId('add-discount-dialog').evaluate(dialog => dialog.clientWidth);
  for (const submit of ['add-discount-submit', 'add-coupon-submit']) {
    if (submit === 'add-coupon-submit') await page.getByTestId('add-discount-kind-coupon').click();
    const footerWidth = await page.getByTestId(submit).evaluate(node => node.parentElement!.getBoundingClientRect().width);
    expect(Math.abs(footerWidth - width)).toBeLessThanOrEqual(1);
  }
});

test('(E12) the close X is level with the title', async ({ page }) => {
  await couponTab(page);
  const dialog = page.getByTestId('add-discount-dialog');
  const title = (await dialog.getByText('Add Discount', { exact: true }).boundingBox())!;
  const close = (await dialog.getByTestId('add-discount-dialog-close').boundingBox())!;
  expect(Math.abs((close.y + close.height / 2) - (title.y + title.height / 2))).toBeLessThanOrEqual(2);
  expect(Math.abs(close.width - 44)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(close.height - 44)).toBeLessThanOrEqual(0.5);
  const panel = (await dialog.boundingBox())!;
  const inset = panel.x + panel.width - (close.x + close.width);
  expect(inset).toBeGreaterThanOrEqual(3.5);
  expect(inset).toBeLessThanOrEqual(5.5);
});

test('(E13) Apply switches from opaque pale blue to primary after picking a coupon (light)', async ({ page }) => {
  await couponTab(page);
  const submit = page.getByTestId('add-coupon-submit');
  await expect(submit).toHaveCSS('background-color', 'rgb(217, 234, 255)');
  await expect(submit).toHaveCSS('opacity', '1');
  await page.getByTestId('add-coupon-combobox').click();
  await page.getByTestId('add-coupon-option-SUMMER10').click();
  await expect(submit).toHaveCSS('background-color', 'rgb(91, 94, 240)');
});

test('(E14) the New coupon plus has a muted stroke (light)', async ({ page }) => {
  await couponTab(page);
  const icon = page.getByTestId('add-coupon-new').locator('svg').first();
  expect(await icon.evaluate(svg => getComputedStyle(svg).stroke)).toBe('rgb(101, 108, 121)');
});

test('(E15) the Quick discount field starts 12 px after its 128 px Amount key', async ({ page }) => {
  await page.getByTestId('open-add-discount').click();
  const { width, gap } = await page.getByTestId('add-discount-dialog').evaluate(dialog => {
    const key = [...dialog.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === 'Amount'
      && !node.closest('button, [role="button"]'))!.getBoundingClientRect();
    const field = dialog.querySelector('[data-testid="discount-amount-input"]')!.getBoundingClientRect();
    return { width: key.width, gap: field.left - key.right };
  });
  expect(Math.abs(width - 128)).toBeLessThanOrEqual(1);
  expect(Math.abs(gap - 12)).toBeLessThanOrEqual(1);
});

test('(E-PH) on a phone the amount has the full row under its key', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/pos/add-discount');
  await page.getByTestId('open-add-discount').click();
  const input = page.getByTestId('discount-amount-input');
  const amountKey = page.getByTestId('discount-row-amount').getByText('Amount', { exact: true });
  await expect(async () => {
    const key = (await amountKey.boundingBox())!;
    const field = (await input.boundingBox())!;
    const toggle = (await page.getByTestId('discount-percent-switch').boundingBox())!;
    expect(key.y + key.height).toBeLessThanOrEqual(field.y);
    expect(field.width).toBeGreaterThanOrEqual(180);
    expect(Math.abs((field.y + field.height / 2) - (toggle.y + toggle.height / 2))).toBeLessThanOrEqual(2);
  }).toPass();
  await input.fill('12345.67');
  const { scrollWidth, clientWidth } = await input.evaluate(node => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

  await page.getByTestId('add-discount-kind-coupon').click();
  const couponKey = (await page.getByTestId('discount-row-coupon').getByText('Coupon', { exact: true }).boundingBox())!;
  const picker = (await page.getByTestId('add-coupon-combobox').boundingBox())!;
  expect(couponKey.y + couponKey.height).toBeLessThanOrEqual(picker.y);
});

test('(shots) the empty Coupon tab, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    // Dark is set before a fresh load: switching a loaded page leaves parts of it light.
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/add-discount');
    await couponTab(page);
    await expect(page.getByTestId('add-coupon-combobox')).toHaveText('Select coupon...');
    // The dialog fade is not a Web Animation, so there is nothing to wait on.
    await page.waitForTimeout(400);
    await page.screenshot({ path: parityShot(`${DIR}/tallyui-coupon-empty-${colorScheme}.jpg`), type: 'jpeg', quality: 70 });
  }
});

// v2 coupon.jpg: the left sheet is 16 px in. Insets are read from the sheet's inner edges (its 1 px border-r is outside them).
test('(E16) the title and the Quick discount segment sit 16 px from the left, each footer submit 16 px from the right', async ({ page }) => {
  await page.getByTestId('open-add-discount').click();
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(page.getByTestId('add-discount-submit')).toBeVisible();
  const measure = (submit: string) => dialog.evaluate((panel, id) => {
    const left = panel.getBoundingClientRect().left + panel.clientLeft;
    const right = left + panel.clientWidth;
    const title = [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === 'Add Discount'
      && !node.closest('[data-testid="add-discount-submit"]'))!;
    return {
      title: Math.round(title.getBoundingClientRect().left - left),
      // The segmented control's outer edge: the Quick segment itself sits inside the group's 1 px border.
      quick: Math.round(panel.querySelector('[data-testid="add-discount-kind-quick"]')!.parentElement!.getBoundingClientRect().left - left),
      submit: Math.round(right - panel.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().right),
    };
  }, submit);
  await expect.poll(() => measure('add-discount-submit'), { message: 'Quick discount insets' }).toEqual({ title: 16, quick: 16, submit: 16 });
  await page.getByTestId('add-discount-kind-coupon').click();
  await expect(page.getByTestId('add-coupon-submit')).toBeVisible();
  await expect.poll(() => measure('add-coupon-submit'), { message: 'Coupon insets' }).toEqual({ title: 16, quick: 16, submit: 16 });
});

// Review shots: always in the test's output folder; copied to the directory CHARGE_SHEET_SHOTS names, when set, so CI never writes there.
async function sheetShot(page: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  const dir = process.env.CHARGE_SHEET_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  copyFileSync(path, `${dir}/tallyui-${name}.png`);
}

async function openQuick(page: Page) {
  await page.getByTestId('open-add-discount').click();
  const dialog = page.getByTestId('add-discount-dialog');
  await expect(page.getByTestId('add-discount-submit')).toBeVisible();
  await expect.poll(async () => Math.abs((await dialog.boundingBox())!.x), { message: 'sheet settled at the left edge' }).toBeLessThanOrEqual(1);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

test('(E17) shot: the open sheet at 1280x800', async ({ page }) => {
  await openQuick(page);
  await sheetShot(page, 'add-discount-1280x800');
});

test.describe('360x740 shot', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test('(E17) shot: the open sheet at 360x740', async ({ page }) => {
    await openQuick(page);
    await sheetShot(page, 'add-discount-360x740');
  });
});
