import { copyFileSync, mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { parityShot } from './parity-shot';

const DIR = 'docs/v2-parity/screens/tallyui/add-fee';
let errors: string[] = [];

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/add-fee');
  await expect(page.getByTestId('add-fee-applied')).toHaveText('No fee added');
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

/**
 * In ui/dialog/index.tsx, the side === 'left' branch slides the sheet in from off-screen
 * with translateX from -width to 0. Measure boxes once it settles at the left edge.
 */
async function openSheet(page: Page) {
  await page.getByTestId('open-add-fee').click();
  const dialog = page.getByTestId('add-fee-dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(async () => Math.abs((await dialog.boundingBox())!.x), { message: 'sheet settled at the left edge' }).toBeLessThanOrEqual(1);
  return dialog;
}

test('(F1) the full-height sheet opens on the left', async ({ page }) => {
  const dialog = await openSheet(page);
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
  expect(box.height).toBeGreaterThanOrEqual(790);
});

test('(F2) the fields start 12 px after their 128 px keys', async ({ page }) => {
  const dialog = await openSheet(page);
  for (const name of ['Fee Name', 'Amount']) {
    const measure = async () => {
      const key = await dialog.evaluate((panel, label) => {
        const leaf = [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === label)!;
        const { width, right } = leaf.getBoundingClientRect();
        return { width, right };
      }, name);
      // The Amount box is the bordered wrapper round the textbox (beside the $ / % toggle it holds no symbol of its own).
      const left = await dialog.getByRole('textbox', { name }).evaluate((input, label) =>
        (label === 'Amount' ? input.parentElement! : input).getBoundingClientRect().left, name);
      return { width: Math.round(key.width), gap: Math.round(left - key.right) };
    };
    // A cold bundle can still be laying the row out after the scale-in; poll until it settles.
    await expect.poll(measure, { message: `${name} key column and gap` }).toEqual({ width: 128, gap: 12 });
  }
});

test('(F-fill) the Fee Name and Amount boxes are the sheet\'s white, as v2', async ({ page }) => {
  const dialog = await openSheet(page);
  const fill = await dialog.evaluate(el => getComputedStyle(el).backgroundColor);
  const name = dialog.getByRole('textbox', { name: 'Fee Name' });
  const amount = dialog.getByRole('textbox', { name: 'Amount' }).locator('xpath=..');
  expect(await name.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(fill);
  expect(await amount.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(fill);
});

test('(F3) the bordered footer sits at the bottom with Cancel then Add to Cart on the right', async ({ page }) => {
  await openSheet(page);
  const { rule, gap, cancelRight, submitLeft, inset } = await page.getByTestId('add-fee-dialog').evaluate(dialog => {
    const panel = dialog.getBoundingClientRect();
    const submit = dialog.querySelector('[data-testid="charge-form-submit"]')!;
    const footer = submit.parentElement!;
    const cancel = dialog.querySelector('[data-testid="charge-form-cancel"]')!.getBoundingClientRect();
    const button = submit.getBoundingClientRect();
    return {
      rule: getComputedStyle(footer).borderTopWidth, gap: panel.bottom - footer.getBoundingClientRect().bottom,
      cancelRight: cancel.right, submitLeft: button.left, inset: panel.right - button.right,
    };
  });
  expect(rule).toBe('1px');
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(24);
  expect(cancelRight).toBeLessThanOrEqual(submitLeft);
  expect(Math.abs(inset)).toBeLessThanOrEqual(32);
});

test('(F4) adding a fee closes the sheet and displays the applied amount', async ({ page }) => {
  await page.getByTestId('open-add-fee').click();
  const dialog = page.getByTestId('add-fee-dialog');
  await dialog.getByRole('textbox', { name: 'Fee Name' }).fill('Service');
  await dialog.getByRole('textbox', { name: 'Amount' }).fill('2.50');
  await dialog.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('add-fee-applied')).toHaveText('Fee Service €2.50');
});

test('(F5) Cancel closes the sheet without adding a fee', async ({ page }) => {
  await page.getByTestId('open-add-fee').click();
  await page.getByTestId('charge-form-cancel').click();
  await expect(page.getByTestId('add-fee-dialog')).toHaveCount(0);
  await expect(page.getByTestId('add-fee-applied')).toHaveText('No fee added');
});

// v2 fee.jpg: the Fee Name input and the Amount box are min-h-11 (44 px), level with the $/% buttons.
async function inputHeights(page: Page) {
  const dialog = await openSheet(page);
  const measure = () => dialog.evaluate(panel => {
    const height = (element: Element) => element.getBoundingClientRect().height;
    const field = (label: string) => panel.querySelector(`input[aria-label="${label}"]`)!;
    return {
      name: height(field('Fee Name')), amount: height(field('Amount').parentElement!),
      unit: height(panel.querySelector('[data-testid="charge-form-unit"]')!),
    };
  });
  await expect.poll(async () => Math.round((await measure()).name), { message: 'Fee Name laid out' }).toBe(44);
  const { name, amount, unit } = await measure();
  expect(Math.abs(name - 44)).toBeLessThanOrEqual(1);
  expect(Math.abs(amount - 44)).toBeLessThanOrEqual(1);
  expect(Math.abs(unit - amount)).toBeLessThanOrEqual(1);
}

test('(F6) Name and Amount are 44 px, level with the unit buttons', async ({ page }) => {
  await inputHeights(page);
});

test.describe('360×740', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test('(F6) Name and Amount are 44 px, level with the unit buttons', async ({ page }) => {
    await inputHeights(page);
  });
});

test('(shots) the Add Fee sheet, light and dark', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/pos/add-fee');
    await openSheet(page);
    await page.waitForTimeout(400);
    await page.screenshot({ path: parityShot(`${DIR}/tallyui-fee-${colorScheme}.jpg`), type: 'jpeg', quality: 70 });
  }
});

// v2 fee.jpg: the left sheet is 16 px in. Insets are read from the sheet's inner edges (its 1 px border-r is outside them).
test('(F7) the title, the Fee Name key and Add to Cart sit 16 px from the sheet edges', async ({ page }) => {
  const dialog = await openSheet(page);
  const measure = () => dialog.evaluate(panel => {
    const left = panel.getBoundingClientRect().left + panel.clientLeft;
    const right = left + panel.clientWidth;
    const leaf = (text: string) => [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === text)!;
    const submit = panel.querySelector('[data-testid="charge-form-submit"]')!.getBoundingClientRect();
    return {
      title: Math.round(leaf('Add Fee').getBoundingClientRect().left - left),
      key: Math.round(leaf('Fee Name').getBoundingClientRect().left - left),
      submit: Math.round(right - submit.right),
    };
  });
  await expect.poll(measure, { message: 'insets from the sheet edges' }).toEqual({ title: 16, key: 16, submit: 16 });
});

// v2 fee.jpg: beside the $ / % toggle the Amount box shows a muted 0.00, right-aligned digits and no symbol of its own.
test('(F8) the Amount box has no symbol, a 0.00 placeholder and right-aligned digits, and adds the typed fee', async ({ page }) => {
  const dialog = await openSheet(page);
  await expect(dialog.getByTestId('charge-form-currency')).toHaveCount(0);
  const amount = dialog.getByRole('textbox', { name: 'Amount' });
  await expect(amount).toHaveAttribute('placeholder', '0.00');
  await expect(amount).toHaveCSS('text-align', 'right');
  await amount.fill('12.50');
  await dialog.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('add-fee-applied')).toHaveText('Fee Fee €12.50');
});

// v2 fee.jpg: the $ / % toggle is one joined 112 x 44 box, the halves split by a hairline, the selected half tinted.
test('(F10) the unit toggle is one joined box with a hairline and a tinted selected half', async ({ page }) => {
  const dialog = await openSheet(page);
  const measure = () => dialog.evaluate(panel => {
    const group = panel.querySelector('[data-testid="charge-form-unit"]')!;
    const halves = ['amount', 'percent'].map(which => panel.querySelector(`[data-testid="charge-form-unit-${which}"]`)!);
    const box = group.getBoundingClientRect();
    const [amount, percent] = halves.map(half => ({ width: half.getBoundingClientRect().width, style: getComputedStyle(half) }));
    return {
      width: box.width, height: box.height, inner: group.clientWidth, halves: amount.width + percent.width,
      hairline: percent.style.borderLeftWidth, amountBg: amount.style.backgroundColor, percentBg: percent.style.backgroundColor,
    };
  });
  await expect.poll(async () => Math.round((await measure()).width), { message: 'unit box laid out' }).toBe(112);
  const { width, height, inner, halves, hairline, amountBg, percentBg } = await measure();
  expect(Math.abs(width - 112)).toBeLessThanOrEqual(1);
  expect(Math.abs(height - 44)).toBeLessThanOrEqual(1);
  expect(Math.abs(halves - inner)).toBeLessThanOrEqual(2);
  expect(hairline).toBe('1px');
  expect(amountBg).not.toBe('rgba(0, 0, 0, 0)');
  expect(amountBg).not.toBe(percentBg);
});

// v2 fee.jpg: Amount Includes Tax is a key row: its key under Fee Name's, its switch at the field column's right edge.
test('(F11) Amount Includes Tax is a key row with its switch at the right edge, and the fee still applies', async ({ page }) => {
  const dialog = await openSheet(page);
  const toggle = dialog.getByRole('switch', { name: 'Amount Includes Tax' });
  const measure = () => dialog.evaluate(panel => {
    const leaf = (text: string) => [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === text)!;
    const name = panel.querySelector('input[aria-label="Fee Name"]')!.getBoundingClientRect();
    const toggle = panel.querySelector('[data-testid="charge-form-includes-tax"]')!.getBoundingClientRect();
    return {
      keyLeft: leaf('Amount Includes Tax').getBoundingClientRect().left - leaf('Fee Name').getBoundingClientRect().left,
      rightEdge: toggle.right - name.right, height: toggle.height,
    };
  });
  await expect.poll(async () => Math.round((await measure()).rightEdge), { message: 'switch at the field column edge' }).toBe(0);
  const { keyLeft, rightEdge, height } = await measure();
  expect(Math.abs(keyLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(rightEdge)).toBeLessThanOrEqual(1);
  expect(height).toBeLessThanOrEqual(30);
  const before = await toggle.getAttribute('aria-checked');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
  await dialog.getByRole('textbox', { name: 'Amount' }).fill('2.50');
  await dialog.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('add-fee-applied')).toHaveText('Fee Fee €2.50');
});

// v2 fee.jpg: Tax is a key row whose field is a dropdown (v2 tax-select.tsx), not chips.
test('(F12) Tax is a key row with a select that preselects No class and picks a class', async ({ page }) => {
  const dialog = await openSheet(page);
  await expect(dialog.getByRole('button', { name: 'No class' })).toHaveCount(0);
  const trigger = dialog.getByTestId('charge-form-tax');
  await expect(trigger).toHaveText('No class');
  const measure = async () => {
    const key = await dialog.evaluate(panel => {
      const leaf = [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === 'Tax')!;
      const { width, right } = leaf.getBoundingClientRect();
      return { width, right };
    });
    const left = await trigger.evaluate(field => field.getBoundingClientRect().left);
    return { width: Math.round(key.width), gap: Math.round(left - key.right) };
  };
  await expect.poll(measure, { message: 'Tax key column and gap' }).toEqual({ width: 128, gap: 12 });
  await trigger.click();
  await page.getByTestId('charge-form-tax-class-zero-rate').click();
  await expect(trigger).toHaveText('Zero rate');
  await dialog.getByRole('textbox', { name: 'Amount' }).fill('2');
  await dialog.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(page.getByTestId('add-fee-applied')).toHaveText('Fee Fee €2.00');
});

test("(F13) Amount Includes Tax is one line in v2's key type", async ({ page }) => {
  const dialog = await openSheet(page);
  const measure = () => dialog.evaluate(panel => ['Fee Name', 'Amount Includes Tax'].map(label => {
    const leaf = [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === label)!;
    const { fontWeight, fontSize, color } = getComputedStyle(leaf);
    return { height: leaf.getBoundingClientRect().height, fontWeight, fontSize, color };
  }));
  await expect.poll(async () => {
    const [name, includesTax] = await measure();
    return Math.abs(includesTax.height - name.height);
  }).toBeLessThanOrEqual(2);
  const [name, includesTax] = await measure();
  expect(name.fontWeight).toBe('400');
  expect(includesTax.fontWeight).toBe('400');
  expect(includesTax.fontSize).toBe(name.fontSize);
  expect(includesTax.color).toBe(name.color);
});

test.describe('360x740 amount', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test('(F14) a four-digit Amount shows whole beside the unit toggle', async ({ page }) => {
    const dialog = await openSheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Amount' });
    await amount.fill('1250.00');
    await expect.poll(() => amount.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const keyBottom = await dialog.evaluate(panel => {
      const leaf = [...panel.querySelectorAll('*')].find(node => node.childElementCount === 0 && node.textContent === 'Fee Name')!;
      return leaf.getBoundingClientRect().bottom;
    });
    const nameTop = await dialog.getByRole('textbox', { name: 'Fee Name' }).evaluate(el => el.getBoundingClientRect().top);
    expect(keyBottom).toBeLessThanOrEqual(nameTop);
    const amountTop = await amount.evaluate(el => el.parentElement!.getBoundingClientRect().top);
    const unitTop = await dialog.getByTestId('charge-form-unit').evaluate(el => el.getBoundingClientRect().top);
    expect(Math.abs(unitTop - amountTop)).toBeLessThanOrEqual(1);
  });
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

test('(F9) shot: the open sheet at 1280x800', async ({ page }) => {
  await openSheet(page);
  await page.waitForTimeout(400);
  await sheetShot(page, 'add-fee-1280x800');
});

test.describe('360x740 shot', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test('(F9) shot: the open sheet at 360x740', async ({ page }) => {
    await openSheet(page);
    await page.waitForTimeout(400);
    await sheetShot(page, 'add-fee-360x740');
  });
});

test.describe('390x844 shot', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('(F9) shot: the open sheet at 390x844', async ({ page }) => {
    await openSheet(page);
    await page.waitForTimeout(400);
    await sheetShot(page, 'add-fee-390x844');
  });
});
